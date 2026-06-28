import http from 'node:http';
import { MemoryAssessor } from '../app/vault/MemoryAssessor.js';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { ConversationTurn } from '../m5/types/index.js';

type ConversationHistoryItem = ConversationTurn & {
  timestamp?: string;
};

type MaintenanceLike = {
  getHealth(): {
    lastMaintenance: {
      compaction: string | null;
    };
  };
};

type DreamProcessorLike = {
  processDreamAnalysis?(): Promise<void>;
};

type HallucinationLogRow = Record<string, unknown>;
type AqcRecordRow = Record<string, unknown>;
type DiamondExportFormat = 'json' | 'csv';

type OpsRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  storage: FusionStorageAdapter;
  maintenance: MaintenanceLike;
  conversationHistory: ConversationHistoryItem[];
  m7?: DreamProcessorLike;
};

export async function handleOpsRoutes({
  req,
  res,
  url,
  storage,
  maintenance,
  conversationHistory,
  m7,
}: OpsRouteDeps): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/api/vault/report') {
    const { generateVaultReport } = await import('../app/vault/VaultManager.js');
    const report = generateVaultReport(
      storage.getSQLite(),
      conversationHistory,
      200,
      maintenance.getHealth().lastMaintenance.compaction,
    );
    res.writeHead(200);
    res.end(JSON.stringify(report));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault/alluvial') {
    const turns = conversationHistory.slice(-100).map((turn) => ({
      content: (turn.content || '').substring(0, 100),
      role: turn.role,
      timestamp: turn.timestamp,
    }));
    res.writeHead(200);
    res.end(JSON.stringify({ total: conversationHistory.length, turns }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault/gold') {
    const { listGoldRecent, getGoldSummary } = await import('../app/vault/VaultManager.js');
    const sqlite = storage.getSQLite();
    const summary = getGoldSummary(sqlite);
    const items = listGoldRecent(sqlite, 20);
    res.writeHead(200);
    res.end(JSON.stringify({ ...summary, items }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault/diamond') {
    const { listBlackDiamonds, searchBlackDiamonds } = await import('../app/vault/VaultManager.js');
    const sqlite = storage.getSQLite();
    const search = url.searchParams.get('search') || '';
    const items = search
      ? searchBlackDiamonds(sqlite, search, 20)
      : listBlackDiamonds(sqlite, 20, 0);
    res.writeHead(200);
    res.end(JSON.stringify({ total: items.length, items }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault/diamond/export') {
    const { exportDiamonds } = await import('../app/vault/VaultManager.js');
    const format = url.searchParams.get('format') || 'json';
    const exportFormat: DiamondExportFormat = format === 'csv' ? 'csv' : 'json';
    const data = exportDiamonds(storage.getSQLite(), exportFormat);
    res.writeHead(200, { 'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8' });
    res.end(data);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/vault/alluvial/compact') {
    try {
      const { compactAlluvial } = await import('../app/vault/VaultManager.js');
      const days = parseInt(url.searchParams.get('days') || '30', 10);
      const count = compactAlluvial(storage.getSQLite(), days);
      res.writeHead(200);
      res.end(JSON.stringify({ compacted: count }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'compact failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/vault/log') {
    const { getVaultLog } = await import('../app/vault/VaultManager.js');
    const log = getVaultLog(storage.getSQLite(), parseInt(url.searchParams.get('limit') || '20', 10));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ count: log.length, log }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/hallucination/log') {
    try {
      const rows = storage.getSQLite().queryAll<HallucinationLogRow>('SELECT * FROM hallucination_log ORDER BY created_at DESC LIMIT 50');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ count: rows.length, logs: rows }));
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ count: 0, logs: [] }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/assessor/run') {
    try {
      const action = url.searchParams.get('action') || 'sand';
      const assessor = new MemoryAssessor(storage);
      let resultCount = 0;
      if (action === 'sand') resultCount = await assessor.triggerSandToGold();
      else if (action === 'diamond') resultCount = await assessor.triggerGoldToDiamond();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', action, count: resultCount }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'assessor failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/vault/auto-promote') {
    const { autoPromoteCandidates } = await import('../app/vault/VaultManager.js');
    const entries = autoPromoteCandidates(storage.getSQLite(), 5);
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'ok', count: entries.length, entries }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/aqc/report') {
    const { getAQCReport } = await import('../app/aqc/AQCEngine.js');
    res.writeHead(200);
    res.end(JSON.stringify(getAQCReport(storage.getSQLite())));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/aqc/run') {
    const { runSandQC, runGoldQC } = await import('../app/aqc/AQCEngine.js');
    const sand = runSandQC(storage.getSQLite(), conversationHistory);
    const gold = runGoldQC(storage.getSQLite());
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'ok', sand, gold }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/aqc/records') {
    const rows = storage.getSQLite().queryAll<AqcRecordRow>('SELECT * FROM aqc_records ORDER BY created_at DESC LIMIT 20');
    res.writeHead(200);
    res.end(JSON.stringify({ total: rows.length, records: rows }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/dream/analyze') {
    try {
      if (m7 && typeof m7.processDreamAnalysis === 'function') {
        await m7.processDreamAnalysis();
        res.writeHead(200);
        res.end(JSON.stringify({ status: 'ok', message: '梦境分析完成' }));
      } else {
        res.writeHead(200);
        res.end(JSON.stringify({ status: 'skip', message: 'M7未就绪' }));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '梦境分析失败';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  return false;
}
