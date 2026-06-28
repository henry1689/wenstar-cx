import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { listKeys, setKey, deleteKey } from '../app/shared/ApiKeyStorage.js';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { M6Orchestrator } from '../m6/M6Orchestrator.js';
import type { ConversationTurn } from '../m5/types/index.js';

type ConversationHistoryEntry = ConversationTurn & {
  id?: string;
  isTest?: boolean;
  timestamp?: string;
};

type ChatLikeResponse = {
  reply?: string;
  turn_count?: number;
  emotionalFlash?: unknown;
  triggeredMemoryId?: string | null;
};

type ProcessChatFn = (message: string) => Promise<ChatLikeResponse>;

type KeysBody = {
  name?: string;
  value?: string;
  label?: string;
};

type PreferCandidateBody = {
  tags?: string[];
};

type ChatUtilityRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  dataDir: string;
  ttsUrl: string;
  storage: FusionStorageAdapter;
  m6?: M6Orchestrator;
  readBody(req: http.IncomingMessage): Promise<string>;
  processChat: ProcessChatFn;
  replaceConversationHistory(entries: ConversationHistoryEntry[]): void;
  resetServer(): Promise<void>;
};

export async function handleChatUtilityRoutes({
  req,
  res,
  url,
  dataDir,
  ttsUrl,
  storage,
  m6,
  readBody,
  processChat,
  replaceConversationHistory,
  resetServer,
}: ChatUtilityRouteDeps): Promise<boolean> {
  if (req.method === 'POST' && url.pathname === '/api/chat/purge-test') {
    try {
      const sqlite = storage.getSQLite();
      sqlite.writeRaw('BEGIN');
      sqlite.writeRaw('DELETE FROM conversations WHERE is_test=1');
      const result = sqlite.queryAll<{ cnt?: number }>('SELECT changes() as cnt');
      const count = result[0]?.cnt || 0;
      try {
        const rows = sqlite.queryAll<{ role: 'user' | 'assistant'; content: string; timestamp: string }>(
          'SELECT role, content, timestamp FROM conversations WHERE is_test = 0 OR is_test IS NULL ORDER BY rowid DESC LIMIT 100',
        );
        sqlite.writeRaw('COMMIT');
        if (rows.length > 0) {
          replaceConversationHistory(rows.reverse().map((row) => ({
            role: row.role,
            content: row.content,
            timestamp: row.timestamp,
          })));
        } else {
          replaceConversationHistory([]);
        }
      } catch (err) {
        sqlite.writeRaw('ROLLBACK');
        throw err;
      }
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, deleted: count }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500);
      res.end(JSON.stringify({ error: message, ok: false }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/prefer-candidate') {
    try {
      const body = JSON.parse(await readBody(req)) as PreferCandidateBody;
      const tags = body.tags;
      if (m6 && tags && Array.isArray(tags)) {
        for (const tag of tags) {
          m6.prefs.recordMention(tag, 0.8);
        }
        console.log('[Preference] 候选偏好已记录:', tags.join(', '));
      }
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      console.error('[Preference] 记录失败:', err);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: false }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/chat/stream') {
    const rawMessage = url.searchParams.get('message') || '';
    if (!rawMessage) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'message required' }));
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': keepalive\n\n');
    res.flushHeaders?.();

    const result = await processChat(rawMessage.trim());
    const reply = result.reply || '';

    res.write(`data: ${JSON.stringify({
      type: 'meta',
      turn_count: result.turn_count,
      emotionalFlash: result.emotionalFlash,
      triggeredMemoryId: result.triggeredMemoryId,
    })}\n\n`);

    const chunks = reply.split(/(?<=[。！？\n，])|(?<=[，])/g).filter(Boolean);
    for (const chunk of chunks) {
      res.write(`data: ${JSON.stringify({ type: 'text', content: chunk })}\n\n`);
      const delay = chunk.length <= 3 ? 15 : chunk.length <= 10 ? 30 : 50;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    res.end();
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/reset') {
    await resetServer();
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'ok', message: '已重置' }));
    return true;
  }

  if (url.pathname === '/api/keys') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ keys: listKeys() }));
      return true;
    }
    if (req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as KeysBody;
      if (!body.name || !body.value) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'name and value required' }));
        return true;
      }
      const key = setKey(body.name, body.value, body.label);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, key }));
      return true;
    }
    if (req.method === 'DELETE') {
      const body = JSON.parse(await readBody(req)) as KeysBody;
      if (!body.name) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'name required' }));
        return true;
      }
      const ok = deleteKey(body.name);
      res.writeHead(ok ? 200 : 404);
      res.end(JSON.stringify({ ok }));
      return true;
    }
  }

  if (req.method === 'GET' && url.pathname.startsWith('/audio/')) {
    const fileName = path.basename(url.pathname);
    const audioRoot = path.join(dataDir, 'audio');
    const audioPath = path.join(audioRoot, fileName);
    if (!audioPath.startsWith(audioRoot)) {
      res.writeHead(403);
      res.end('403');
      return true;
    }
    if (fs.existsSync(audioPath)) {
      const ext = path.extname(fileName).toLowerCase();
      const mime: Record<string, string> = {
        '.wav': 'audio/wav',
        '.mp3': 'audio/mpeg',
        '.flac': 'audio/flac',
        '.ogg': 'audio/ogg',
      };
      res.writeHead(200, {
        'Content-Type': mime[ext] || 'application/octet-stream',
        'Cache-Control': 'max-age=3600',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(fs.readFileSync(audioPath));
      return true;
    }
    res.writeHead(404);
    res.end('404');
    return true;
  }

  return false;
}
