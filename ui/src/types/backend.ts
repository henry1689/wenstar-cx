export interface MutationAuditEntry {
  timestamp?: string;
  [key: string]: unknown;
}

export interface QuarantinedPreferenceEntry {
  [key: string]: unknown;
}

export interface NarrativeLayerEntry {
  [key: string]: unknown;
}

export interface M6ModuleData {
  traits: Record<string, number>;
  preferences?: unknown[];
  boundaries?: unknown[];
  narrative_layers?: NarrativeLayerEntry[];
  mutation_audit?: MutationAuditEntry[];
  quarantined_preferences?: QuarantinedPreferenceEntry[];
  rollback_snapshot_count?: number;
  version?: string;
}

export interface PendingDreamEntry {
  id: string;
  source: string;
  content: string;
  affected_traits: string[];
  related_memory_id?: string;
  related_year_ring_id?: string;
  created_at: string;
  status: 'pending' | 'probing' | 'confirmed' | 'rejected' | 'conflict';
}

export interface InteractionLogEntry {
  user_clue: string;
  original_query: string;
  rewritten_query: string;
  clue_type: string;
  composite_score: number;
  success: boolean;
  timestamp: string;
}

export interface DreamAnalysisEntry {
  id: string;
  summary: string;
  emotion: string;
}

export interface M7ModuleData {
  pending_dreams: PendingDreamEntry[];
  total_pending: number;
  total_confirmed: number;
  interaction_logs: InteractionLogEntry[];
  total_logs: number;
  research_stats: {
    tracked: number;
    pendingResearch: number;
    researched: number;
  };
  dream_analysis: {
    total_dream_entries: number;
    recent_entries: DreamAnalysisEntry[];
  };
}

export interface M8RecentEntry {
  id: string;
  sensory_anchor: string;
  created_at: string;
  narrative_tag: string;
  calcium: number;
}

export interface M8ModuleData {
  total_entries: number;
  total_scars: number;
  healed_scars: number;
  unhealed_scars: number;
  recent_entries: M8RecentEntry[];
}

export interface ModulesApiResponse {
  m6?: M6ModuleData;
  m7?: M7ModuleData;
  m8?: M8ModuleData;
}

export interface BackendHealthResponse {
  status?: 'ok' | 'running' | 'degraded' | 'error';
  connected?: boolean;
  lastCheck?: number;
  uptime?: number;
  conversations?: number | { total?: number; oldestAgeHours?: number };
  storageRecords?: number;
  storage?: { totalRecords?: number };
  memory?: {
    heapUsedMB?: number;
    heapTotalMB?: number;
    rssMB?: number;
    decay?: {
      avgStrength?: number;
      strongCount?: number;
      weakCount?: number;
    };
    landmarks?: number;
    entities?: number;
  };
  dependencies?: Record<string, { status?: string; detail?: string }>;
  self_model?: {
    status?: string;
    preferenceCount?: number;
    mutationAuditCount?: number;
    quarantinedPreferenceCount?: number;
    rollbackSnapshotCount?: number;
    latestMutation?: string | null;
  };
  lastMaintenance?: { compaction: string | null; gc: string | null };
  maintenance: { compaction: string | null; gc: string | null };
}

export interface InductionEntry {
  reflection: string | null;
  created_at: string;
  avg_calcium: number;
}

export interface InductionsApiResponse {
  inductions: InductionEntry[];
}

export interface RelationSummaryEntry {
  entityA: string;
  entityB: string;
  relation?: string;
  strength?: number;
}

export interface RelationsApiResponse {
  count: number;
  relations: RelationSummaryEntry[];
}
