import type { SelfModelV1 } from '../m1/types/dna.js';
import type { RoleType } from '../app/role/RoleClassifier.js';
import type { SelfCurrentState, SelfSnapshot, SelfRiskLevel } from './types.js';

type PerceptionLike = Partial<{
  pleasure: number;
  arousal: number;
  intimacy: number;
  aggression: number;
  safety: number;
  sincerity: number;
}>;

const ROLE_ACTIVE_VALUES: Record<RoleType, string[]> = {
  secretary: ['clarity', 'reliability', 'execution'],
  lover: ['attachment', 'presence', 'responsiveness'],
  counselor: ['empathy', 'containment', 'acceptance'],
  strategist: ['judgment', 'structure', 'objectivity'],
  recaller: ['accuracy', 'traceability', 'restraint'],
};

const ROLE_SAFETY_POLICY: Record<RoleType, string[]> = {
  secretary: ['avoid_flirtation', 'respect_unknowns', 'prioritize_precision'],
  lover: ['respect_consent', 'stay_in_scene', 'avoid_memory_fabrication'],
  counselor: ['do_not_escalate_distress', 'avoid_judgment', 'do_not_force_advice'],
  strategist: ['separate_fact_from_analysis', 'avoid_false_certainty', 'stay_structured'],
  recaller: ['memory_only', 'no_guessing', 'no_false_details'],
};

const ROLE_RELATIONSHIP_POLICY: Record<RoleType, SelfSnapshot['relationshipPolicy']> = {
  secretary: { intimacyBias: 0.1, trustBias: 0.7, conflictTolerance: 0.3 },
  lover: { intimacyBias: 0.95, trustBias: 0.85, conflictTolerance: 0.5 },
  counselor: { intimacyBias: 0.45, trustBias: 0.8, conflictTolerance: 0.65 },
  strategist: { intimacyBias: 0.1, trustBias: 0.75, conflictTolerance: 0.4 },
  recaller: { intimacyBias: 0.05, trustBias: 0.8, conflictTolerance: 0.25 },
};

const DEFAULT_MEMORY_POLICY: SelfSnapshot['memoryPolicy'] = {
  writeThreshold: 0.45,
  promoteThreshold: 0.75,
  decayBaseline: 0.15,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeSigned(value?: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return clamp01(((value as number) + 1) / 2);
}

function pickCoreTraits(selfModel: SelfModelV1): string[] {
  const traitMap = Object.entries(selfModel.traits)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key]) => key);
  return traitMap.length > 0 ? traitMap : ['agreeableness'];
}

function deriveRiskLevel(perception?: PerceptionLike): SelfRiskLevel {
  const aggression = clamp01(normalizeSigned(perception?.aggression));
  const safety = clamp01(normalizeSigned(perception?.safety));
  if (aggression > 0.72 || safety < 0.25) return 'high';
  if (aggression > 0.45 || safety < 0.45) return 'medium';
  return 'low';
}

function deriveEmotionalTone(role: RoleType, perception?: PerceptionLike): string {
  const pleasure = normalizeSigned(perception?.pleasure);
  const intimacy = clamp01(normalizeSigned(perception?.intimacy));
  const sincerity = clamp01(normalizeSigned(perception?.sincerity));

  if (role === 'strategist') return sincerity > 0.55 ? 'focused' : 'measured';
  if (role === 'recaller') return 'precise';
  if (role === 'secretary') return pleasure < 0.4 ? 'steady' : 'professional';
  if (role === 'counselor') return pleasure < 0.4 ? 'comforting' : 'gentle';
  if (intimacy > 0.7) return 'attached';
  return pleasure > 0.55 ? 'warm' : 'soft';
}

function deriveCurrentState(role: RoleType, perception?: PerceptionLike): SelfCurrentState {
  const pleasure = normalizeSigned(perception?.pleasure);
  const arousal = clamp01(normalizeSigned(perception?.arousal));
  const sincerity = clamp01(normalizeSigned(perception?.sincerity));

  return {
    energy: clamp01((pleasure * 0.45) + (arousal * 0.55)),
    focus: clamp01((sincerity * 0.6) + (role === 'strategist' || role === 'recaller' ? 0.3 : 0.15)),
    emotionalTone: deriveEmotionalTone(role, perception),
    riskLevel: deriveRiskLevel(perception),
  };
}

export function buildSelfSnapshot(params: {
  selfModel: SelfModelV1;
  role: RoleType;
  activeGoals?: string[];
  perception?: PerceptionLike;
  now?: string;
}): SelfSnapshot {
  const { selfModel, role, activeGoals = [], perception, now } = params;
  return {
    identityVersion: 'txj-wen-007-v1',
    role,
    identity: selfModel.identity,
    narrativeIdentity: selfModel.narrative_identity,
    coreTraits: pickCoreTraits(selfModel),
    activeValues: ROLE_ACTIVE_VALUES[role],
    boundaries: selfModel.boundaries,
    preferences: selfModel.preferences,
    safetyPolicy: ROLE_SAFETY_POLICY[role],
    relationshipPolicy: ROLE_RELATIONSHIP_POLICY[role],
    memoryPolicy: DEFAULT_MEMORY_POLICY,
    activeGoals,
    currentState: deriveCurrentState(role, perception),
    createdAt: now ?? new Date().toISOString(),
    source: 'txj-wen-007',
  };
}

export function renderSelfSnapshotPrompt(snapshot: SelfSnapshot): string {
  const sections: string[] = [];
  sections.push('【Self Core】');
  sections.push(`- 身份锚点：${snapshot.narrativeIdentity}`);
  sections.push(`- 当前角色：${snapshot.role}`);
  sections.push(`- 核心特质：${snapshot.coreTraits.join('、')}`);
  sections.push(`- 当前状态：tone=${snapshot.currentState.emotionalTone}; energy=${snapshot.currentState.energy.toFixed(2)}; focus=${snapshot.currentState.focus.toFixed(2)}; risk=${snapshot.currentState.riskLevel}`);
  sections.push(`- 当前价值：${snapshot.activeValues.join('、')}`);
  if (snapshot.boundaries.length > 0) {
    sections.push(`- 边界：${snapshot.boundaries.slice(0, 5).join('；')}`);
  }
  if (snapshot.activeGoals.length > 0) {
    sections.push(`- 当前目标：${snapshot.activeGoals.slice(0, 5).join('；')}`);
  }
  return sections.join('\n');
}
