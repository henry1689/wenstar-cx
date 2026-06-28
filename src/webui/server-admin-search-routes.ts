import http from 'node:http';
import { computeCalcium } from '../m2/math.js';
import { getHitReport } from '../m3/PerceptionAnalyzer.js';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { MaintenanceService } from './maintenance.js';
import type { InductionScheduler } from '../m7/InductionScheduler.js';
import type { M3LogicOrchestrator } from '../m3/M3LogicOrchestrator.js';
import type { M6Orchestrator } from '../m6/M6Orchestrator.js';
import type { SimilarityMode } from '../m2/types/index.js';
import type { DNA } from '../m1/types/dna.js';
import type { ConversationTurn } from '../m5/types/index.js';

type ConversationHistoryEntry = ConversationTurn & {
  id?: string;
  isTest?: boolean;
};

type SearchBody = {
  query?: string;
};

type EmotionSearchBody = {
  query?: string;
  message?: string;
  mode?: SimilarityMode;
  limit?: number;
  locus_path?: string;
  entities?: string[];
};

type AdminSearchRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  storage: FusionStorageAdapter;
  maintenance: MaintenanceService;
  inductionScheduler?: InductionScheduler;
  conversationHistory: ConversationHistoryEntry[];
  m3: M3LogicOrchestrator;
  m6?: M6Orchestrator;
  readBody(req: http.IncomingMessage): Promise<string>;
  resetVadStatus(): void;
  clearConversationHistory(): void;
};

export async function handleAdminSearchRoutes({
  req,
  res,
  url,
  storage,
  maintenance,
  inductionScheduler,
  conversationHistory,
  m3,
  m6,
  readBody,
  resetVadStatus,
  clearConversationHistory,
}: AdminSearchRouteDeps): Promise<boolean> {
  if (req.method === 'POST' && url.pathname === '/api/maintenance/compact') {
    const result = await maintenance.triggerCompaction();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok', ...result }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/chat/clear') {
    clearConversationHistory();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok' }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/reset-vad') {
    resetVadStatus();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok', message: 'VAD 状态已重置，下次对话将重新检测' }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/query') {
    try {
      const sql = url.searchParams.get('sql') || '';
      if (!sql) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'sql required' }));
        return true;
      }
      if (!/^\s*SELECT\s/i.test(sql)) {
        res.writeHead(403);
        res.end(JSON.stringify({ error: 'only SELECT allowed' }));
        return true;
      }
      const rows = storage.getSQLite().queryAll(sql);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ rows }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'admin query failed';
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/search') {
    const body = JSON.parse(await readBody(req)) as SearchBody;
    const query = (body.query || '').trim().toLowerCase();
    if (!query) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'query required' }));
      return true;
    }
    const results = conversationHistory
      .map((turn, index) => ({ index, ...turn }))
      .filter((turn) => turn.content.toLowerCase().includes(query))
      .slice(-20);
    res.writeHead(200);
    res.end(JSON.stringify({ query, total: results.length, results }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/emotion-search') {
    const body = JSON.parse(await readBody(req)) as EmotionSearchBody;
    const text = (body.query || body.message || '').trim();
    const mode: SimilarityMode = body.mode || 'balanced';
    const limit = body.limit || 10;
    if (!text) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'query required' }));
      return true;
    }

    const mockDna: DNA = {
      branch_id: 'search',
      seq_pos: 0,
      locus_path: 'user.misc.default',
      taxonomy_version: '1.0',
      leaf_zone: 'language_semantic_zone',
      ref: 'tmp',
      entity_genes: [],
      raw_input: text,
      created_at: new Date().toISOString(),
    };
    const decision = m3.decide(mockDna);
    const query = {
      current_perception: decision.enhanced.perception,
      locus_path: body.locus_path,
      entities: body.entities || [],
      similarity_mode: mode,
      limit,
    };
    const results = storage.findByEmotionalSimilarity(query);

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      query: { text, mode, calcium: computeCalcium(decision.enhanced.perception) },
      results: results.map((result) => ({
        id: result.record.id,
        snippet: result.record.raw_input.substring(0, 80),
        created_at: result.record.created_at,
        calcium: result.record.calcium_score,
        strength: Math.round(result.record.effective_strength * 100) / 100,
        scores: {
          composite: Math.round(result.composite * 100) / 100,
          emotional: Math.round(result.scores.emotional * 100) / 100,
          topic: Math.round(result.scores.topic * 100) / 100,
          entity: Math.round(result.scores.entity * 100) / 100,
          calcium_score: Math.round(result.scores.calcium * 100) / 100,
        },
      })),
      total: results.length,
    }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/maintenance/decay') {
    const result = storage.runDecayMaintenance();
    m6?.maintenance();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok', ...result }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/maintenance/relations') {
    inductionScheduler?.triggerEntityRelations();
    const relations = storage.getEntityRelationSummary();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok', count: relations.length, relations }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/m3/hits') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ hits: getHitReport() }));
    return true;
  }

  return false;
}
