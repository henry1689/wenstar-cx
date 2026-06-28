import type { CandidateSet } from '../../m5/CandidateSelector.js';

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
  vad_spectrum?: unknown | null;
  m1: ChatM1Data;
  m3: ChatM3Data;
  m4: ChatM4Data;
  m5: ChatM5Data;
  emotionalFlash: boolean;
  triggeredMemoryId: string | null;
  candidates?: CandidateSet | null;
  emotionMatchScore?: number;
  sceneFitScore?: number;
  riskFlag?: string;
}

export interface BuildChatResponseInput {
  reply: string;
  turnCount: number;
  vadSpectrum: unknown;
  m1: ChatM1Data;
  m3: ChatM3Data;
  m4: ChatM4Data;
  m5: ChatM5Data;
  emotionalFlash: boolean;
  triggeredMemoryId: string | null;
  candidates: CandidateSet | null;
  emotionMatchScore?: number;
  sceneFitScore?: number;
  riskFlag?: string;
}

export interface BuildFallbackChatResponseInput {
  reply: string;
  turnCount: number;
  m1: ChatM1Data;
  m3: ChatM3Data;
  m4: ChatM4Data;
  m5: ChatM5Data;
}

export function buildChatResponse(input: BuildChatResponseInput): ChatResponse {
  return {
    reply: input.reply,
    turn_count: input.turnCount,
    vad_spectrum: input.vadSpectrum,
    m1: input.m1,
    m3: input.m3,
    m4: input.m4,
    m5: input.m5,
    emotionalFlash: input.emotionalFlash,
    triggeredMemoryId: input.triggeredMemoryId,
    candidates: input.candidates,
    emotionMatchScore: input.emotionMatchScore,
    sceneFitScore: input.sceneFitScore,
    riskFlag: input.riskFlag,
  };
}

export function buildFallbackChatResponse(input: BuildFallbackChatResponseInput): ChatResponse {
  return {
    reply: input.reply,
    turn_count: input.turnCount,
    m1: input.m1,
    m3: input.m3,
    m4: input.m4,
    m5: input.m5,
    emotionalFlash: false,
    triggeredMemoryId: null,
    vad_spectrum: null,
    candidates: null,
  };
}
