import { describe, expect, it } from 'vitest';
import type { DNA } from '../../../m1/types/dna.js';
import type { M3Decision, Perception24D } from '../../../m3/types/perception.js';
import { buildGuards, classifyRole, getCurrentRole, setRole } from '../guard-builder.js';

function createPerception(): Perception24D {
  return {
    pleasure: 0,
    arousal: 0.1,
    dominance: 0,
    aggression: 0,
    sincerity: 0.5,
    humor: 0,
    factual: 0.3,
    logical: 0.3,
    certainty: 0.4,
    abstract: 0.2,
    temporal_focus: 0.2,
    self_ref: 0.1,
    intimacy: 0.1,
    power_diff: 0,
    dependency: 0,
    moral_judgment: 0,
    etiquette: 0.5,
    belonging: 0.3,
    sexual_attraction: 0,
    sensory_craving: 0,
    energy_merge: 0,
    possessiveness: 0,
    ecstasy: 0,
    safety: 0.8,
  };
}

function createDNA(rawInput: string): DNA {
  return {
    branch_id: 'b1',
    locus_path: 'memory.people',
    taxonomy_version: 'test',
    seq_pos: 1,
    leaf_zone: 'language_semantic_zone',
    ref: 'seq_000001',
    entity_genes: [{ name: '小雅', type: 'person', allele: '小雅', phenotype: 'neutral', knowledge_type: 'private' }],
    raw_input: rawInput,
    created_at: new Date().toISOString(),
    scene_tags: [],
    ambiguity_score: 0,
    emotion_color: '#FFFFFF',
  };
}

function createDecision(rawInput: string): M3Decision {
  return {
    enhanced: {
      branch_id: 'b1',
      locus_path: 'memory.people',
      raw_input: rawInput,
      entity_genes: [{ name: '小雅', type: 'person', allele: '小雅', phenotype: 'neutral', knowledge_type: 'private' }],
      perception: createPerception(),
      calcium_score: 0.4,
      calcium_level: 1,
    },
    actions: ['memorize'],
    reason: 'test',
    timestamp: new Date().toISOString(),
  };
}

describe('[Chat行为] guard-builder', () => {
  it('classifyRole 会把业务分析类话题路由到 strategist', () => {
    setRole('secretary');
    const role = classifyRole(
      '这个项目方案和客户会议怎么安排',
      { ...createPerception(), factual: 0.8, logical: 0.7, certainty: 0.6 },
      [],
    );

    expect(role).toBe('strategist');
    expect(getCurrentRole()).toBe('strategist');
  });

  it('buildGuards 会返回基础 memory gate 结构', async () => {
    const result = await buildGuards({
      message: '你还记得小雅吗',
      dna: createDNA('你还记得小雅吗'),
      decision: createDecision('你还记得小雅吗'),
      conversationHistory: [{ role: 'user', content: '小雅昨天来过' }],
      isFollowUp: false,
      hasNewEntity: true,
      hasContinuationMarkers: false,
    });

    expect(result.role).toBeDefined();
    expect(result.memoryGate.mode).toBeDefined();
    expect(typeof result.memoryGate.needsMemorySearch).toBe('boolean');
  });
});
