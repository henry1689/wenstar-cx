import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { FamilyGraph } from '../m4/FamilyGraph.js';
import type { KnowledgeBase } from '../m2/KnowledgeBase.js';
import { syncFamilyGraphToKnowledgeBase, verifyFamilyGraphSync } from '../app/knowledge/FamilyGraphSync.js';

type BackupStats = {
  lastBackupTime: string | null;
  backupCount: number;
  successCount: number;
  totalAttempts: number;
};

type FamilyRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  familyGraph: FamilyGraph;
  knowledgeBase: KnowledgeBase;
  projectRoot: string;
  backupStats: BackupStats;
  readBody(req: http.IncomingMessage): Promise<string>;
};

export async function handleFamilyRoutes({
  req,
  res,
  url,
  familyGraph,
  knowledgeBase,
  projectRoot,
  backupStats,
  readBody,
}: FamilyRouteDeps): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/api/family/self-check') {
    try {
      const stats = familyGraph.getStats();
      const backupDirPath = path.join(projectRoot, 'data', 'backups');
      let backupFiles: string[] = [];
      try {
        backupFiles = fs.readdirSync(backupDirPath).filter((file) => file.startsWith('family_graph'));
      } catch {}
      const successRate = backupStats.totalAttempts > 0
        ? `${(backupStats.successCount / backupStats.totalAttempts * 100).toFixed(1)}%`
        : 'N/A';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        status: 'ok',
        fg: stats || { personCount: 0, edgeCount: 0 },
        backup: {
          lastBackupTime: backupStats.lastBackupTime,
          backupSuccessRate: successRate,
          backupCount: backupFiles.length,
        },
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family self-check failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/family/backup') {
    try {
      const scriptPath = path.join(projectRoot, 'scripts', 'family-graph-backup.cjs');
      const report = execFileSync(process.execPath, [scriptPath], {
        encoding: 'utf8',
        timeout: 10000,
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', report }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/family/restore') {
    try {
      const { backupPath } = JSON.parse(await readBody(req)) as { backupPath?: string };
      if (!backupPath) {
        res.writeHead(400);
        res.end(JSON.stringify({ status: 'error', message: 'backupPath 必填' }));
        return true;
      }
      const result = await familyGraph.restoreFromBackup(backupPath);
      res.writeHead(result.success ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: result.success ? 'ok' : 'error', ...result }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family restore failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/family/sync-knowledge') {
    try {
      const result = await syncFamilyGraphToKnowledgeBase(familyGraph, knowledgeBase);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', ...result }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family knowledge sync failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/family/verify-sync') {
    try {
      const result = await verifyFamilyGraphSync(familyGraph, knowledgeBase);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', ...result }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family verify sync failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/family/migrate-dossier') {
    try {
      const result = await familyGraph.migrateProfilesToDossier();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', ...result }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family migrate dossier failed';
      res.writeHead(500);
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/family/full-profile/')) {
    try {
      const personName = decodeURIComponent(url.pathname.substring('/api/family/full-profile/'.length));
      const dossier = familyGraph.getFullProfile(personName);
      const profile = familyGraph.getPersonProfile(personName);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', name: personName, dossier, profile }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'family full profile failed';
      res.writeHead(500);
      res.end(JSON.stringify({ status: 'error', message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/family/') && url.pathname.length > '/api/family/'.length) {
    const personName = decodeURIComponent(url.pathname.substring('/api/family/'.length));
    const profile = familyGraph.getPersonProfile(personName);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(profile || { error: 'not found' }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/family') {
    const summary = await familyGraph.getFamilySummary().catch(() => ({ members: [], locations: [] }));
    res.writeHead(200);
    res.end(JSON.stringify(summary));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/social') {
    const summary = await familyGraph.getSocialSummary().catch(() => ({ connections: [] }));
    res.writeHead(200);
    res.end(JSON.stringify(summary));
    return true;
  }

  return false;
}
