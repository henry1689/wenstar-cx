import http from 'node:http';
import fs, { existsSync } from 'node:fs';
import path from 'node:path';
import busboy from 'busboy';
import { excelToJson, jsonToExcel, parseFile } from '../app/knowledge/FileUploadService.js';
import type { KnowledgeBase } from '../m2/KnowledgeBase.js';

type KnowledgeVectorDebugCarrier = {
  embedProvider: {
    isAvailable(): boolean;
    embed(text: string): Promise<number[]>;
  };
  vectorSearchDebug(queryVec: number[], topK?: number): unknown[];
};

type KnowledgeRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  knowledgeBase: KnowledgeBase;
  dataDir: string;
  readBody(req: http.IncomingMessage): Promise<string>;
};

function toBufferOrNull(value: unknown): Buffer | null {
  return Buffer.isBuffer(value) ? value : null;
}

function extractKnowledgeVectorDebugCarrier(value: unknown): KnowledgeVectorDebugCarrier | null {
  if (!value || typeof value !== 'object') return null;
  const maybeEngine = value as Record<string, unknown>;
  const engineLike = (
    maybeEngine.engine && typeof maybeEngine.engine === 'object'
      ? maybeEngine.engine
      : maybeEngine
  ) as Record<string, unknown>;
  const embedProvider = engineLike.embedProvider;
  const vectorSearchDebug = engineLike.vectorSearchDebug;
  if (!embedProvider || typeof embedProvider !== 'object') return null;
  if (typeof vectorSearchDebug !== 'function') return null;
  const provider = embedProvider as Record<string, unknown>;
  if (typeof provider.isAvailable !== 'function' || typeof provider.embed !== 'function') return null;
  return {
    embedProvider: provider as KnowledgeVectorDebugCarrier['embedProvider'],
    vectorSearchDebug: vectorSearchDebug as KnowledgeVectorDebugCarrier['vectorSearchDebug'],
  };
}

export async function handleKnowledgeRoutes({
  req,
  res,
  url,
  knowledgeBase,
  dataDir,
  readBody,
}: KnowledgeRouteDeps): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/api/knowledge/vector-search') {
    const q = url.searchParams.get('q') || '';
    if (!q) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'q required' }));
      return true;
    }
    const engine = extractKnowledgeVectorDebugCarrier(knowledgeBase);
    const provider = engine?.embedProvider;
    if (!provider?.isAvailable?.()) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ hits: [], note: '嵌入 API 不可用，请设置 DEEPSEEK_API_KEY' }));
      return true;
    }
    const queryVec = await provider.embed(q);
    if (queryVec.length === 0) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ hits: [], note: '嵌入返回空向量' }));
      return true;
    }
    const hits = engine?.vectorSearchDebug(queryVec, 10) ?? [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ query: q, hits }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/knowledge/upload') {
    let fileBuffer: Buffer | null = null;
    let fileName = '';
    let mimeType = '';

    try {
      await new Promise<void>((resolve, reject) => {
        const bb = busboy({ headers: req.headers, limits: { fileSize: 10 * 1024 * 1024 } });
        bb.on('file', (_fieldname: string, stream: NodeJS.ReadableStream, info: { filename: string; mimeType: string }) => {
          fileName = info.filename;
          mimeType = info.mimeType;
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer | string) =>
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
          );
          stream.on('end', () => { fileBuffer = Buffer.concat(chunks); });
        });
        bb.on('finish', () => resolve());
        bb.on('error', (err: Error) => reject(err));
        req.pipe(bb);
      });

      const uploadedFile = toBufferOrNull(fileBuffer);
      if (!uploadedFile || uploadedFile.length === 0) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'empty file' }));
        return true;
      }

      const entry = await knowledgeBase.upload(uploadedFile, fileName, mimeType);
      res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(entry));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'upload failed';
      res.writeHead(400);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/knowledge/excel-query') {
    const body = JSON.parse(await readBody(req));
    const { knId, sheet, row, col, value } = body;
    const entry = knowledgeBase.getById(knId);
    if (!entry || !['xlsx', 'xls', 'csv'].includes(entry.source_type)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'not found or not an excel file' }));
      return true;
    }
    try {
      const uploadDir = path.join(dataDir, 'uploads');
      let excelBuffer: Buffer | null = null;
      if (existsSync(uploadDir)) {
        const files = fs.readdirSync(uploadDir);
        const match = files.find((file) => file.includes(entry.title.replace(/[^a-zA-Z0-9._-]/g, '_')));
        if (match) {
          excelBuffer = fs.readFileSync(path.join(uploadDir, match));
        }
      }
      if (!excelBuffer) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: '原始Excel文件未找到，请重新上传' }));
        return true;
      }
      const { sheets } = excelToJson(excelBuffer);
      if (sheet !== undefined) {
        if (row !== undefined && col !== undefined && value !== undefined) {
          const ws = sheets[sheet];
          if (ws === undefined) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'sheet not found' }));
            return true;
          }
          while (ws.data.length <= row) ws.data.push([]);
          while (ws.data[row].length <= col) ws.data[row].push('');
          ws.data[row][col] = value;
          const newBuf = jsonToExcel(sheets);
          const uploadDir2 = path.join(dataDir, 'uploads');
          const files2 = fs.readdirSync(uploadDir2);
          const match2 = files2.find((file) => file.includes(entry.title.replace(/[^a-zA-Z0-9._-]/g, '_')));
          if (match2) fs.writeFileSync(path.join(uploadDir2, match2), newBuf);
          const textContent = await parseFile(
            newBuf,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            entry.source_name || 'data.xlsx',
          );
          await knowledgeBase.update(knId, { title: entry.title, content: textContent.content });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return true;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sheet: sheets[sheet] }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ sheets }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'excel query failed';
      res.writeHead(400);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (url.pathname === '/api/knowledge') {
    if (req.method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit') || '50', 10);
      const keyword = url.searchParams.get('search') || '';
      const interactionType = url.searchParams.get('interaction_type') || '';
      const list = interactionType
        ? knowledgeBase.searchByInteraction(interactionType, limit)
        : keyword
          ? await knowledgeBase.search(keyword, limit)
          : knowledgeBase.list(limit);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ total: list.length, items: list }));
      return true;
    }
    if (req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      if (!body.title || !body.content) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'title and content required' }));
        return true;
      }
      const entry = await knowledgeBase.add({
        title: body.title,
        content: body.content,
        source_type: body.source_type ?? 'text',
        source_name: body.source_name ?? null,
        file_size: body.file_size ?? 0,
        tags: body.tags ?? [],
        interaction_type: body.interaction_type,
        scene_tags: body.scene_tags,
        classification: body.classification,
      });
      res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(entry));
      return true;
    }
    if (req.method === 'DELETE') {
      const body = JSON.parse(await readBody(req));
      if (!body.id) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'id required' }));
        return true;
      }
      const ok = knowledgeBase.delete(body.id);
      res.writeHead(ok ? 200 : 404);
      res.end(JSON.stringify({ status: ok ? 'deleted' : 'not_found' }));
      return true;
    }
  }

  const knMatch = url.pathname.match(/^\/api\/knowledge\/(kn_[a-z0-9_]+)$/);
  if (knMatch && req.method === 'GET') {
    const entry = knowledgeBase.getById(knMatch[1]);
    if (!entry) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'not found' }));
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(entry));
    return true;
  }
  if (knMatch && req.method === 'PUT') {
    const body = JSON.parse(await readBody(req));
    const ok = await knowledgeBase.update(knMatch[1], {
      title: body.title,
      content: body.content,
      tags: body.tags,
      locked: body.locked,
    });
    res.writeHead(ok ? 200 : 404);
    res.end(JSON.stringify({ status: ok ? 'updated' : 'not_found_or_locked' }));
    return true;
  }

  return false;
}
