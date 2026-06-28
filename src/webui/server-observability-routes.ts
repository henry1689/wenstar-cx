import http from 'node:http';
import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import type { FamilyGraph } from '../m4/FamilyGraph.js';
import type { MaintenanceService } from './maintenance.js';
import type { InductionScheduler } from '../m7/InductionScheduler.js';
import type { M6Orchestrator } from '../m6/M6Orchestrator.js';
import type { M7Orchestrator } from '../m7/M7Orchestrator.js';
import type { M8FusionAdapter } from '../m8/M8FusionAdapter.js';
import type { MasterProfileService } from '../app/profile/MasterProfileService.js';
import type { TopicTracker } from '../app/knowledge/TopicTracker.js';
import type { ClueTracker } from '../m7/ClueTracker.js';
import type { EmotionalLandscape } from '../m2/types/index.js';
import type { SelfModelV1 } from '../m1/types/dna.js';
import type { ConversationTurn } from '../m5/types/index.js';

type CountRow = { c: number };
type ConversationRow = { role: 'user' | 'assistant'; content: string; timestamp: string };
type MirrorProfileRow = { category: string; content: string; confidence: number };
type MirrorAffairRow = { title: string; category: string; status: string };
type MirrorNetworkRow = { person_name: string; relation_type: string; organization: string };
type MirrorEventRow = { title: string; event_type: string; date: string };
type DreamDiamondCountRow = { c?: number };
type DreamTagRow = { id: string; summary?: string; emotion_tag?: string | null };

type ConversationHistoryEntry = ConversationTurn & {
  id?: string;
  isTest?: boolean;
};

type ObservabilityRouteDeps = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  storage: FusionStorageAdapter;
  familyGraph: FamilyGraph;
  maintenance: MaintenanceService;
  inductionScheduler?: InductionScheduler;
  conversationHistory: ConversationHistoryEntry[];
  m6?: M6Orchestrator;
  m7?: M7Orchestrator;
  m8: M8FusionAdapter;
  clueTracker?: ClueTracker;
  topicTracker?: TopicTracker;
  masterProfile: MasterProfileService;
  getFallbackTraits(): SelfModelV1['traits'];
  probeBionicHealth?(): Promise<boolean>;
};

type DependencyState = 'ok' | 'degraded' | 'error';

type DependencyProbe = {
  status: DependencyState;
  detail?: string;
};

type RuntimeStatus = 'running' | 'degraded' | 'error';

function toErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

async function probeStorage(storage: FusionStorageAdapter): Promise<{
  probe: DependencyProbe;
  storageStatus: Awaited<ReturnType<FusionStorageAdapter['getStatus']>> | null;
}> {
  try {
    const storageStatus = await storage.getStatus();
    return {
      probe: { status: 'ok' },
      storageStatus,
    };
  } catch (error) {
    return {
      probe: {
        status: 'error',
        detail: toErrorMessage(error, 'storage status unavailable'),
      },
      storageStatus: null,
    };
  }
}

async function probeFamilyGraph(familyGraph: FamilyGraph): Promise<{
  probe: DependencyProbe;
  familySummary: Awaited<ReturnType<FamilyGraph['getFamilySummary']>> | null;
}> {
  try {
    const familySummary = await familyGraph.getFamilySummary();
    return {
      probe: { status: 'ok' },
      familySummary,
    };
  } catch (error) {
    return {
      probe: {
        status: 'degraded',
        detail: toErrorMessage(error, 'family graph unavailable'),
      },
      familySummary: null,
    };
  }
}

async function probeBionic(
  probeBionicHealth?: () => Promise<boolean>,
): Promise<DependencyProbe> {
  try {
    const isHealthy = probeBionicHealth
      ? await probeBionicHealth()
      : await import('../adapter/bionic-adapter.js').then((mod) => mod.bionic.health());
    return isHealthy
      ? { status: 'ok' }
      : { status: 'degraded', detail: 'bionic adapter offline' };
  } catch (error) {
    return {
      status: 'degraded',
      detail: toErrorMessage(error, 'bionic adapter unavailable'),
    };
  }
}

function toRuntimeStatus(probes: DependencyProbe[]): RuntimeStatus {
  if (probes.some((probe) => probe.status === 'error')) return 'error';
  if (probes.some((probe) => probe.status === 'degraded')) return 'degraded';
  return 'running';
}

function mergeHealthStatus(
  baseStatus: 'ok' | 'degraded' | 'error',
  probes: DependencyProbe[],
): 'ok' | 'degraded' | 'error' {
  if (baseStatus === 'error' || probes.some((probe) => probe.status === 'error')) return 'error';
  if (baseStatus === 'degraded' || probes.some((probe) => probe.status === 'degraded')) return 'degraded';
  return 'ok';
}

export async function handleObservabilityRoutes({
  req,
  res,
  url,
  storage,
  familyGraph,
  maintenance,
  inductionScheduler,
  conversationHistory,
  m6,
  m7,
  m8,
  clueTracker,
  topicTracker,
  masterProfile,
  getFallbackTraits,
  probeBionicHealth,
}: ObservabilityRouteDeps): Promise<boolean> {
  if (req.method === 'GET' && url.pathname === '/api/status') {
    const { probe: storageProbe, storageStatus } = await probeStorage(storage);
    const { probe: familyProbe, familySummary } = await probeFamilyGraph(familyGraph);
    const bionicProbe = await probeBionic(probeBionicHealth);
    const m6Model = m6?.getModel();
    const m6Prefs = m6?.getPreferences() ?? [];
    const m6Audit = m6?.getMutationAudit?.() ?? [];
    const m6Quarantined = m6?.getQuarantinedPreferences?.() ?? [];
    const familyMembers = familySummary?.members ?? [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: toRuntimeStatus([storageProbe, familyProbe, bionicProbe]),
      version: '0.1.0',
      conversation_turns: Math.floor(conversationHistory.length / 2),
      dependencies: {
        storage: storageProbe,
        family_graph: familyProbe,
        bionic: bionicProbe,
      },
      storage: storageStatus ? {
        total_records: storageStatus.totalRecords,
        zone_counts: storageStatus.zoneCounts,
        seq_pos: storageStatus.currentSeqPos,
        path: storageStatus.storagePath,
      } : null,
      family: {
        members: familyMembers.map((member) => ({ name: member.name, relation: member.relation_to_user })),
        total: familyMembers.length,
      },
      m6: {
        version: m6Model?.version ?? '1.0',
        preference_count: m6Prefs.length,
        quarantined_preference_count: m6Quarantined.length,
        rollback_snapshot_count: m6Model?.rollback_snapshots?.length ?? 0,
        last_mutation_at: m6Audit[0]?.timestamp ?? null,
      },
    }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const health = maintenance.getHealth();
    const { probe: storageProbe, storageStatus } = await probeStorage(storage);
    const { probe: familyProbe } = await probeFamilyGraph(familyGraph);
    const bionicProbe = await probeBionic(probeBionicHealth);
    const m6Model = m6?.getModel();
    const m6Prefs = m6?.getPreferences() ?? [];
    const m6Audit = m6?.getMutationAudit?.() ?? [];
    const m6Quarantined = m6?.getQuarantinedPreferences?.() ?? [];
    if (storageStatus) {
      health.storage.totalRecords = storageStatus.totalRecords;
    }
    let decayStats = { avgStrength: 0, strongCount: 0, weakCount: 0 };
    let m8Status = { landmarks: 0, totalEntities: 0 };
    if (storageStatus) {
      try {
        decayStats = storage.getDecayStats();
        m8Status = storage.getSQLite().getStatus();
      } catch (error) {
        storageProbe.status = 'error';
        storageProbe.detail = toErrorMessage(error, 'storage detail probe failed');
      }
    }
    health.status = mergeHealthStatus(health.status, [storageProbe, familyProbe, bionicProbe]);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ...health,
      dependencies: {
        storage: storageProbe,
        family_graph: familyProbe,
        bionic: bionicProbe,
      },
      memory: {
        ...health.memory,
        decay: decayStats,
        landmarks: m8Status.landmarks,
        entities: m8Status.totalEntities,
      },
      self_model: {
        status: m6Quarantined.length > 0 ? 'attention' : 'ok',
        preferenceCount: m6Prefs.length,
        mutationAuditCount: m6Audit.length,
        quarantinedPreferenceCount: m6Quarantined.length,
        rollbackSnapshotCount: m6Model?.rollback_snapshots?.length ?? 0,
        latestMutation: m6Audit[0]?.timestamp ?? null,
      },
    }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/conversation') {
    try {
      const rows = storage.getSQLite().queryAll<ConversationRow>(
        'SELECT role, content, timestamp FROM conversations WHERE is_test = 0 OR is_test IS NULL ORDER BY rowid DESC LIMIT 200',
      );
      if (rows.length > 0) {
        const turns = rows.reverse().map((row) => ({ role: row.role, content: row.content, timestamp: row.timestamp }));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ turns }));
        return true;
      }
    } catch {}
    const turns = conversationHistory.filter((turn) => !turn.isTest).slice(-100);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ turns }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/dialog-group/stats') {
    try {
      const sqlite = storage.getSQLite();
      const totalGroups = sqlite.queryAll<CountRow>('SELECT COUNT(DISTINCT dialog_group_id) as c FROM memories WHERE dialog_group_id IS NOT NULL')[0]?.c || 0;
      const withAnchor = sqlite.queryAll<CountRow>('SELECT COUNT(*) as c FROM memories WHERE anchor_score IS NOT NULL')[0]?.c || 0;
      const totalRounds = sqlite.queryAll<CountRow>('SELECT SUM(round_count) as c FROM (SELECT DISTINCT dialog_group_id, round_count FROM memories WHERE dialog_group_id IS NOT NULL)')[0]?.c || 0;
      const sharedMemories = sqlite.queryAll<CountRow>("SELECT COUNT(*) as c FROM black_diamond WHERE emotion_tag = 'shared_memory'")[0]?.c || 0;
      const avgRounds = totalGroups > 0 ? (totalRounds / totalGroups).toFixed(1) : 0;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        totalGroups,
        withAnchor,
        sharedMemories,
        avgRounds: Number(avgRounds),
        anchorRatio: totalGroups > 0 ? Math.round(withAnchor / totalGroups * 100) : 0,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'dialog group stats failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/inductions') {
    const schedulerInductions = inductionScheduler?.getInductions() ?? [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ total: schedulerInductions.length, inductions: schedulerInductions }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/landscape') {
    const landscape = storage.getEmotionalLandscape();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(landscape));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/relations') {
    const relations = storage.getEntityRelationSummary();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ count: relations.length, relations }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/mirror') {
    const result: {
      profile?: MirrorProfileRow[];
      affairs?: MirrorAffairRow[];
      network?: MirrorNetworkRow[];
      events?: MirrorEventRow[];
      about_you?: ReturnType<MasterProfileService['retrieveAboutYou']>;
      error?: string;
    } = {};
    try {
      result.profile = storage.getSQLite().queryAll<MirrorProfileRow>('SELECT category, content, confidence FROM master_profile ORDER BY confidence DESC LIMIT 20');
      result.affairs = storage.getSQLite().queryAll<MirrorAffairRow>("SELECT title, category, status FROM master_affairs WHERE status != 'abandoned' ORDER BY updated_at DESC LIMIT 10");
      result.network = storage.getSQLite().queryAll<MirrorNetworkRow>('SELECT person_name, relation_type, organization FROM master_network ORDER BY importance DESC LIMIT 10');
      result.events = storage.getSQLite().queryAll<MirrorEventRow>('SELECT title, event_type, date FROM master_events ORDER BY created_at DESC LIMIT 10');
      result.about_you = masterProfile.retrieveAboutYou(10);
    } catch (err) {
      result.error = err instanceof Error ? err.message : 'mirror read failed';
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(result));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/rings') {
    const query = url.searchParams.get('query') || '';
    const limit = parseInt(url.searchParams.get('limit') || '5', 10);
    try {
      const result = await m8.matchByClue({
        original_query: query,
        user_clue: query,
        limit,
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ count: result.entries.length, latency_ms: result.latency_ms, entries: result.entries }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'rings lookup failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/scars') {
    try {
      const landscape = storage.getEmotionalLandscape();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        total: landscape.scars.length,
        unhealed: landscape.scars.filter((scar: EmotionalLandscape['scars'][number] & { healed?: boolean }) => !scar.healed).length,
        scars: landscape.scars,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'scars lookup failed';
      res.writeHead(500);
      res.end(JSON.stringify({ error: message }));
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/modules') {
    const m6Model = m6?.getModel();
    const m6Traits = m6?.getTraits() ?? getFallbackTraits();
    const m6Prefs = m6?.getPreferences() ?? [];
    const m6Bounds = m6?.getBoundaries() ?? [];
    const m6Layers = m6?.getNarrativeLayers() ?? [];
    const m6Audit = m6?.getMutationAudit?.() ?? [];
    const m6Quarantined = m6?.getQuarantinedPreferences?.() ?? [];
    const m7Pending = m7?.queue?.getPending() ?? [];
    const m7All = m7?.queue?.getByStatus?.('confirmed') ?? [];
    const m7Logs = clueTracker?.getLogs() ?? [];
    const dreamDiamondCount = storage.getSQLite().queryAll<DreamDiamondCountRow>(
      "SELECT COUNT(*) as c FROM black_diamond WHERE tags LIKE '%dream_%'",
    );
    const dreamTags = storage.getSQLite().queryAll<DreamTagRow>(
      "SELECT id, summary, emotion_tag FROM black_diamond WHERE tags LIKE '%dream_%' ORDER BY created_at DESC LIMIT 5",
    );
    const landscape = storage.getEmotionalLandscape();
    const m8Status = storage.getSQLite().getStatus();

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      m6: {
        traits: m6Traits,
        preferences: m6Prefs.slice(0, 10),
        boundaries: m6Bounds.slice(0, 10),
        narrative_layers: m6Layers.slice(0, 5),
        mutation_audit: m6Audit.slice(0, 10),
        quarantined_preferences: m6Quarantined.slice(0, 10),
        rollback_snapshot_count: m6Model?.rollback_snapshots?.length ?? 0,
        version: m6Model?.version ?? '1.0',
      },
      m7: {
        pending_dreams: m7Pending.slice(0, 10),
        total_pending: m7Pending.length,
        total_confirmed: m7All.length,
        interaction_logs: m7Logs.slice(-10),
        total_logs: m7Logs.length,
        research_stats: topicTracker?.getStats?.() ?? { tracked: 0, pendingResearch: 0, researched: 0 },
        dream_analysis: {
          total_dream_entries: dreamDiamondCount?.[0]?.c ?? 0,
          recent_entries: dreamTags.map((row) => ({
            id: row.id,
            summary: (row.summary || '').substring(0, 80),
            emotion: row.emotion_tag || '未分类',
          })),
        },
      },
      m8: {
        total_entries: m8Status.landmarks,
        total_scars: landscape.scars.length,
        healed_scars: 0,
        unhealed_scars: landscape.scars.length,
        recent_entries: landscape.peaks.slice(0, 5).map((peak) => ({
          id: peak.id,
          sensory_anchor: peak.snippet?.substring(0, 20) ?? '',
          created_at: peak.created_at,
          narrative_tag: peak.narrative_tag ?? '日常',
          calcium: peak.calcium,
        })),
      },
    }));
    return true;
  }

  return false;
}
