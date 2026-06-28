export interface ChatCandidateVariant {
  text: string;
  label: string;
  strategy: {
    tone: string;
    depth: string;
    max_length: number;
  };
}

export interface ChatCandidates {
  a: ChatCandidateVariant;
  b: ChatCandidateVariant;
}

export interface ChatM1Entity {
  name: string;
  type: string;
}

export interface ChatM1Data {
  branch_id: string;
  locus_path: string;
  seq_pos: number;
  leaf_zone: string;
  ref: string;
  entities: ChatM1Entity[];
  raw_input: string;
  entity_genes: unknown[];
  scene_tags?: string[];
  ambiguity_score?: number;
}

export interface ChatM3Dimension {
  label: string;
  key: string;
  value: number;
  q: number;
}

export interface ChatM3Data {
  quadrant1: ChatM3Dimension[];
  quadrant2: ChatM3Dimension[];
  quadrant3: ChatM3Dimension[];
  quadrant4: ChatM3Dimension[];
  calcium: {
    score: number;
    level: number;
    label: string;
    breakdown: {
      base_core?: number;
      emotional_boost?: number;
      threat_bonus?: number;
    };
  };
  actions: string[];
  reason: string;
  primary_emotion?: string;
  secondary_emotions?: string[];
  confidence?: number;
}

export interface ChatM4TimelineEntry {
  time: string;
  summary: string;
  calcium_level?: number;
}

export interface ChatM4Data {
  timeline: ChatM4TimelineEntry[];
  total: number;
  family: number;
}

export interface ChatM5Data {
  strategy_id: string;
  tone: string;
  depth: string;
  max_length: number;
  description: string;
}

export interface ChatResponse {
  reply: string;
  turn_count: number;
  m1: ChatM1Data;
  m3: ChatM3Data;
  m4: ChatM4Data;
  m5: ChatM5Data;
  emotionalFlash?: boolean;
  triggeredMemoryId?: string | null;
  audio_url?: string | null;
  candidates?: ChatCandidates | null;
  vad_spectrum?: unknown | null;
  emotionMatchScore?: number;
  sceneFitScore?: number;
  riskFlag?: string;
}
