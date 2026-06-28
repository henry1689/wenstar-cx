import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { KnowledgeBase } from '../m2/KnowledgeBase.js';
import type { KnowledgeHealthReport } from '../app/knowledge/KnowledgeMonitor.js';
import type { VectorStore } from '../app/knowledge/VectorStore.js';

type BackupStats = {
  lastBackupTime: string | null;
  backupCount: number;
  successCount: number;
  totalAttempts: number;
};

type BackupHealth = {
  lastBackupTime: string | null;
  backupSuccessRate: string;
  backupCount: number;
};

type KnowledgeHealthApiResponse = KnowledgeHealthReport & { backup: BackupHealth };
type KnowledgeEngineCarrier = { vectorStore: VectorStore };

type ShellRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  storage: FusionStorageAdapter;
  knowledgeBase: KnowledgeBase;
  backupStats: BackupStats;
  projectRoot: string;
  htmlPath: string;
  webuiDir: string;
  sseClients: Set<http.ServerResponse>;
};

function extractKnowledgeEngineCarrier(value: unknown): KnowledgeEngineCarrier | null {
  if (!value || typeof value !== 'object') return null;
  const carrier = value as Record<string, unknown>;
  const engine = carrier.engine;
  if (!engine || typeof engine !== 'object') return null;
  const vectorStore = (engine as Record<string, unknown>).vectorStore;
  return vectorStore && typeof vectorStore === 'object' && typeof (vectorStore as { size?: unknown }).size === 'function'
    ? { vectorStore: vectorStore as VectorStore }
    : null;
}

export async function handleShellRoutes({
  req,
  res,
  url,
  storage,
  knowledgeBase,
  backupStats,
  projectRoot,
  htmlPath,
  webuiDir,
  sseClients,
}: ShellRouteDeps): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('event: connected\ndata: {"status":"ok"}\n\n');
    sseClients.add(res);
    req.on('close', () => { sseClients.delete(res); });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/knowledge/health') {
    try {
      const { KnowledgeMonitor } = await import('../app/knowledge/KnowledgeMonitor.js');
      const engineCarrier = extractKnowledgeEngineCarrier(knowledgeBase);
      if (!engineCarrier) {
        throw new Error('knowledge engine carrier unavailable');
      }
      const monitor = new KnowledgeMonitor(storage.getSQLite(), engineCarrier.vectorStore);
      const report: KnowledgeHealthApiResponse = {
        ...monitor.selfCheck(),
        backup: {
          lastBackupTime: null,
          backupSuccessRate: 'N/A',
          backupCount: 0,
        },
      };
      const successRate = backupStats.totalAttempts > 0
        ? `${(backupStats.successCount / backupStats.totalAttempts * 100).toFixed(1)}%`
        : 'N/A';
      const backupDirPath = path.join(projectRoot, 'data', 'backups');
      let backupFiles: string[] = [];
      try {
        backupFiles = fs.readdirSync(backupDirPath).filter((file) => file.endsWith('.db'));
      } catch {}
      report.backup = {
        lastBackupTime: backupStats.lastBackupTime,
        backupSuccessRate: successRate,
        backupCount: backupFiles.length,
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(report));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'knowledge health failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(htmlPath, 'utf-8'));
    return true;
  }

  if (req.method === 'GET' && (url.pathname === '/knowledge' || url.pathname === '/knowledge.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(webuiDir, 'knowledge.html'), 'utf-8'));
    return true;
  }

  if (req.method === 'GET' && (url.pathname === '/dashboard' || url.pathname === '/dashboard.html')) {
    const dashboardPath = path.join(projectRoot, 'bionic-cognitive-engine', 'dashboard.html');
    if (fs.existsSync(dashboardPath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(dashboardPath, 'utf-8'));
    } else {
      res.writeHead(404);
      res.end('Dashboard not found');
    }
    return true;
  }

  return false;
}
