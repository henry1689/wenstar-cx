import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatContext } from '../../chat.js';
import { resetRoleplaySessionState } from '../../../app/roleplay/RoleplaySessionState.js';
import { executeChatTurnOrchestrator } from '../chat-turn-orchestrator.js';

const persistenceMocks = vi.hoisted(() => ({
  persistConversationStage: vi.fn(),
}));

const relationshipStageMocks = vi.hoisted(() => ({
  runRelationshipStage: vi.fn(),
}));

const postResponseStageMocks = vi.hoisted(() => ({
  runPostResponseStage: vi.fn(),
}));

const promptStageMocks = vi.hoisted(() => ({
  assemblePromptStage: vi.fn(),
}));

vi.mock('../persistence-stage.js', async () => {
  const actual = await vi.importActual<typeof import('../persistence-stage.js')>('../persistence-stage.js');
  return {
    ...actual,
    persistConversationStage: persistenceMocks.persistConversationStage,
  };
});

vi.mock('../relationship-stage.js', () => ({
  runRelationshipStage: relationshipStageMocks.runRelationshipStage,
}));

vi.mock('../post-response-stage.js', () => ({
  runPostResponseStage: postResponseStageMocks.runPostResponseStage,
}));

vi.mock('../prompt-stage.js', () => ({
  assemblePromptStage: promptStageMocks.assemblePromptStage,
}));

describe('[Chat行为] chat-turn-orchestrator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRoleplaySessionState();
    persistenceMocks.persistConversationStage.mockReturnValue({
      dialogGroup: null,
      topic: '工作',
      timestamp: '2026-07-02T00:00:00.000Z',
    });
    relationshipStageMocks.runRelationshipStage.mockResolvedValue({
      knowledgeBaseText: '关系阶段后的知识',
    });
    postResponseStageMocks.runPostResponseStage.mockResolvedValue({
      vadSpectrum: null,
      emotionMatchScore: 88,
      sceneFitScore: 100,
      riskFlag: undefined,
    });
    promptStageMocks.assemblePromptStage.mockResolvedValue({
      allGuardMsgs: '',
      enrichedWithGuard: [],
      finalKnowledgeText: '最终知识',
      knowledgeBaseText: '最终知识',
      llmUserMessage: '我们继续聊项目',
      directReply: null,
      timeMatch: false,
    });
  });

  it('通过统一 memory orchestrator 完成检索、后处理和写回', async () => {
    const retrieve = vi.fn().mockResolvedValue({
      memoryFragments: ['【用户状态】今天有点疲惫'],
      enrichedHistory: [],
      emotionalMemories: [],
      knowledgeBaseText: '原始知识',
      memoryGate: {
        mode: 'casual',
        needsMemorySearch: false,
        needsKnowledgeSearch: false,
        fillerPhrase: '',
        hallucinationGuard: '',
        strictMode: false,
      },
      memoryGateFillerUsed: false,
      hasPersonEntity: false,
      hasContinuationMarkers: false,
      isTopicShift: true,
      isCasualChat: false,
      clueReply: '你想继续回忆哪一段？',
      bionicMemories: [],
      source: 'memory-retrieval-service' as const,
    });
    const applyPostRetrievalPolicy = vi.fn().mockResolvedValue({
      knowledgeBaseText: '后处理知识',
      decisions: ['fusion:test'],
    });
    const write = vi.fn().mockResolvedValue(undefined);

    const ctx = {
      encoder: {},
      storage: {
        reserveNextSeq: vi.fn().mockReturnValue(12),
        getSQLite: vi.fn().mockReturnValue({}),
      },
      m3: {},
      m4: {
        orchestrate: vi.fn().mockResolvedValue({
          memory_summary: {
            timeline: [],
            frequentEntities: [],
            timeSpan: { earliest: '', latest: '' },
          },
          family_context: [],
          social_context: [],
        }),
        getFamilyGraph: vi.fn().mockReturnValue({
          getPersonProfile: vi.fn().mockReturnValue(null),
          integrateSocialRelation: vi.fn().mockResolvedValue(undefined),
          getAllPersonNames: vi.fn().mockReturnValue([]),
        }),
      },
      m5: {},
      workingMemory: {
        push: vi.fn(),
      },
      knowledgeBase: {},
      clueAssistant: {},
      llmProvider: {},
      topicTracker: {
        record: vi.fn(),
        getTopicsNeedingResearch: vi.fn().mockReturnValue([]),
      },
      consolidationQueue: {
        recordActivity: vi.fn(),
      },
      conversationHistory: [],
      m8: {},
      saveConversationHistory: vi.fn(),
      getSelfModel: vi.fn().mockReturnValue({
        identity: { name: '玉瑶', persona: '测试人格', birth_date: '2026-06-02T00:00:00.000Z' },
        traits: {
          openness: 0.7,
          conscientiousness: 0.8,
          extraversion: 0.4,
          agreeableness: 0.8,
          neuroticism: 0.2,
        },
        boundaries: [],
        preferences: { likes: [], dislikes: [] },
        narrative_identity: '我是玉瑶',
      }),
      selfStateManager: {
        createSnapshot: vi.fn().mockReturnValue({
          identityVersion: 'v1',
          personaMode: 'secretary',
          coreTraits: [],
          activeValues: [],
          safetyPolicy: [],
          relationshipPolicy: {
            intimacyBias: 0,
            trustBias: 0,
            conflictTolerance: 0,
          },
          memoryPolicy: {
            writeThreshold: 0.5,
            promoteThreshold: 0.7,
            decayBaseline: 0.1,
          },
          activeGoals: [],
          currentState: {
            energy: 0.6,
            focus: 0.7,
            emotionalTone: 'neutral',
            riskLevel: 'low',
          },
        }),
        getLastSnapshot: vi.fn().mockReturnValue(null),
      },
      memoryOrchestrator: {
        retrieve,
        applyPostRetrievalPolicy,
        write,
        getLatestWriteSnapshot: vi.fn().mockReturnValue({
          lastTraceId: 'mw_prev_001',
          timestamp: '2026-07-01T23:59:00.000Z',
          seqPos: 11,
          role: 'secretary',
          knowledgeUsed: true,
          clueReplyUsed: false,
          signalScore: 0.92,
          promotionLevel: 'strong',
        }),
      },
    } as unknown as ChatContext;

    const result = await executeChatTurnOrchestrator({
      message: '我们继续聊项目',
      ctx,
      dna: {
        taxonomy_version: 'v1',
        branch_id: 'dna_1',
        seq_pos: 12,
        ref: 'seq_000012',
        raw_input: '我们继续聊项目',
        locus_path: 'language_semantic_zone',
        leaf_zone: 'language_semantic_zone',
        entity_genes: [],
        scene_tags: ['project'],
        ambiguity_score: 0,
        created_at: '2026-07-02T00:00:00.000Z',
      },
      decision: {
        actions: ['memorize'],
        reason: 'test',
        primary_emotion: '平静',
        secondary_emotions: [],
        confidence: 0.9,
        enhanced: {
          perception: {
            pleasure: 0.1,
            arousal: 0.2,
            dominance: 0,
            aggression: 0,
            sincerity: 0.5,
            humor: 0,
            factual: 0.7,
            logical: 0.7,
            certainty: 0.6,
            abstract: 0.2,
            temporal_focus: 0.1,
            self_ref: 0.1,
            intimacy: 0.1,
            power_diff: 0,
            dependency: 0,
            moral_judgment: 0,
            etiquette: 0.5,
            belonging: 0.2,
            sexual_attraction: 0,
            sensory_craving: 0,
            energy_merge: 0,
            possessiveness: 0,
            ecstasy: 0,
            safety: 0.8,
          },
          calcium_score: 1.2,
          calcium_level: 1,
        },
      } as never,
      role: 'secretary',
      dialogGroup: null,
      taskQueue: null,
      fallbackReplies: ['fallback'],
      levelNames: ['粉末', '液体', '固体', '晶体'],
      percLabels: {
        pleasure: { q: 1, label: 'E1愉悦度' },
        arousal: { q: 1, label: 'E2唤醒度' },
      },
      getTopicRepeatCount: () => 0,
      isDirectedEmotion: () => false,
      deriveM5Strategy: () => ({
        strategy_id: 'test-strategy',
        tone: 'steady',
        depth: 'brief',
        max_length: 120,
        description: 'test',
      }),
      flushDialogGroup: vi.fn().mockResolvedValue(undefined),
    });

    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve).toHaveBeenCalledWith(expect.objectContaining({
      message: '我们继续聊项目',
      conversationTurnCount: 0,
      role: 'secretary',
    }));

    expect(applyPostRetrievalPolicy).toHaveBeenCalledTimes(1);
    expect(applyPostRetrievalPolicy).toHaveBeenCalledWith(expect.objectContaining({
      message: '我们继续聊项目',
      memoryFragments: ['【用户状态】今天有点疲惫'],
      knowledgeBaseText: '原始知识',
      isTopicShift: true,
      isCasualChat: false,
    }));

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      userMessage: '我们继续聊项目',
      assistantReply: '你想继续回忆哪一段？',
      readSummary: expect.objectContaining({
        fragmentCount: 1,
        knowledgeUsed: true,
        topicShift: true,
        casualChat: false,
      }),
    }));

    expect(result.response.reply).toBe('你想继续回忆哪一段？');
    expect(result.response.m5.strategy_id).toBe('test-strategy');
  });

  it('会把 memory decision context 显式传给 M5', async () => {
    promptStageMocks.assemblePromptStage.mockResolvedValueOnce({
      allGuardMsgs: '',
      enrichedWithGuard: [],
      finalKnowledgeText: '最终知识',
      knowledgeBaseText: '最终知识',
      llmUserMessage: '我们继续聊项目',
      directReply: null,
      timeMatch: true,
    });
    const retrieve = vi.fn().mockResolvedValue({
      memoryFragments: ['【用户状态】今天有点疲惫', '【用户曾提到】项目延期'],
      enrichedHistory: [],
      emotionalMemories: [
        {
          record: { id: 'mem_1' },
          scores: { emotional: 0.8, topic: 0.4, entity: 0.2, calcium: 0.6 },
          composite: 0.7,
        },
      ],
      knowledgeBaseText: '原始知识',
      memoryGate: {
        mode: 'casual',
        needsMemorySearch: false,
        needsKnowledgeSearch: false,
        fillerPhrase: '',
        hallucinationGuard: '',
        strictMode: false,
      },
      memoryGateFillerUsed: false,
      hasPersonEntity: false,
      hasContinuationMarkers: false,
      isTopicShift: true,
      isCasualChat: false,
      clueReply: null,
      bionicMemories: [],
      source: 'memory-retrieval-service' as const,
    });
    const applyPostRetrievalPolicy = vi.fn().mockResolvedValue({
      knowledgeBaseText: '后处理知识',
      decisions: [],
    });
    const write = vi.fn().mockResolvedValue(undefined);
    const m5Orchestrate = vi.fn().mockResolvedValue('我会继续跟进这个项目。');

    const ctx = {
      encoder: {},
      storage: {
        reserveNextSeq: vi.fn().mockReturnValue(12),
        getSQLite: vi.fn().mockReturnValue({}),
      },
      m3: {},
      m4: {
        orchestrate: vi.fn().mockResolvedValue({
          memory_summary: {
            timeline: [],
            frequentEntities: [],
            timeSpan: { earliest: '', latest: '' },
          },
          family_context: [],
          social_context: [],
        }),
        getFamilyGraph: vi.fn().mockReturnValue({
          getPersonProfile: vi.fn().mockReturnValue(null),
          integrateSocialRelation: vi.fn().mockResolvedValue(undefined),
          getAllPersonNames: vi.fn().mockReturnValue([]),
        }),
      },
      m5: {
        orchestrate: m5Orchestrate,
      },
      workingMemory: {
        push: vi.fn(),
      },
      knowledgeBase: {},
      clueAssistant: {},
      llmProvider: {},
      topicTracker: {
        record: vi.fn(),
        getTopicsNeedingResearch: vi.fn().mockReturnValue([]),
      },
      consolidationQueue: {
        recordActivity: vi.fn(),
      },
      conversationHistory: [],
      m8: {},
      saveConversationHistory: vi.fn(),
      getSelfModel: vi.fn().mockReturnValue({
        identity: { name: '玉瑶', persona: '测试人格', birth_date: '2026-06-02T00:00:00.000Z' },
        traits: {
          openness: 0.7,
          conscientiousness: 0.8,
          extraversion: 0.4,
          agreeableness: 0.8,
          neuroticism: 0.2,
        },
        boundaries: [],
        preferences: { likes: [], dislikes: [] },
        narrative_identity: '我是玉瑶',
      }),
      selfStateManager: {
        createSnapshot: vi.fn().mockReturnValue({
          identityVersion: 'v1',
          personaMode: 'secretary',
          coreTraits: [],
          activeValues: [],
          safetyPolicy: [],
          relationshipPolicy: {
            intimacyBias: 0,
            trustBias: 0,
            conflictTolerance: 0,
          },
          memoryPolicy: {
            writeThreshold: 0.5,
            promoteThreshold: 0.7,
            decayBaseline: 0.1,
          },
          activeGoals: [],
          currentState: {
            energy: 0.6,
            focus: 0.7,
            emotionalTone: 'neutral',
            riskLevel: 'low',
          },
        }),
        getLastSnapshot: vi.fn().mockReturnValue(null),
      },
      memoryOrchestrator: {
        retrieve,
        applyPostRetrievalPolicy,
        write,
        getLatestWriteSnapshot: vi.fn().mockReturnValue({
          lastTraceId: 'mw_prev_002',
          timestamp: '2026-07-01T23:58:00.000Z',
          seqPos: 11,
          role: 'secretary',
          knowledgeUsed: true,
          clueReplyUsed: false,
          signalScore: 0.88,
          promotionLevel: 'strong',
        }),
      },
    } as unknown as ChatContext;

    const result = await executeChatTurnOrchestrator({
      message: '我们继续聊项目',
      ctx,
      dna: {
        taxonomy_version: 'v1',
        branch_id: 'dna_2',
        seq_pos: 12,
        ref: 'seq_000012',
        raw_input: '我们继续聊项目',
        locus_path: 'language_semantic_zone',
        leaf_zone: 'language_semantic_zone',
        entity_genes: [],
        scene_tags: ['project'],
        ambiguity_score: 0,
        created_at: '2026-07-02T00:00:00.000Z',
      },
      decision: {
        actions: ['memorize'],
        reason: 'test',
        primary_emotion: '平静',
        secondary_emotions: [],
        confidence: 0.9,
        enhanced: {
          perception: {
            pleasure: 0.1,
            arousal: 0.2,
            dominance: 0,
            aggression: 0,
            sincerity: 0.5,
            humor: 0,
            factual: 0.7,
            logical: 0.7,
            certainty: 0.6,
            abstract: 0.2,
            temporal_focus: 0.1,
            self_ref: 0.1,
            intimacy: 0.1,
            power_diff: 0,
            dependency: 0,
            moral_judgment: 0,
            etiquette: 0.5,
            belonging: 0.2,
            sexual_attraction: 0,
            sensory_craving: 0,
            energy_merge: 0,
            possessiveness: 0,
            ecstasy: 0,
            safety: 0.8,
          },
          calcium_score: 1.2,
          calcium_level: 1,
        },
      } as never,
      role: 'secretary',
      dialogGroup: null,
      taskQueue: null,
      fallbackReplies: ['fallback'],
      levelNames: ['粉末', '液体', '固体', '晶体'],
      percLabels: {
        pleasure: { q: 1, label: 'E1愉悦度' },
        arousal: { q: 1, label: 'E2唤醒度' },
      },
      getTopicRepeatCount: () => 0,
      isDirectedEmotion: () => false,
      deriveM5Strategy: () => ({
        strategy_id: 'test-strategy',
        tone: 'steady',
        depth: 'brief',
        max_length: 120,
        description: 'test',
      }),
      flushDialogGroup: vi.fn().mockResolvedValue(undefined),
    });

    expect(m5Orchestrate).toHaveBeenCalledOnce();
    expect(m5Orchestrate).toHaveBeenCalledWith(
      expect.anything(),
      [],
      '最终知识',
      '我们继续聊项目',
      expect.anything(),
      expect.objectContaining({
        currentRead: expect.objectContaining({
          emotionalMemoryCount: 1,
          fragmentCount: 2,
          knowledgeUsed: true,
          clueReplyUsed: false,
          topicShift: true,
          casualChat: false,
        }),
        latestWrite: expect.objectContaining({
          lastTraceId: 'mw_prev_002',
          role: 'secretary',
        }),
      }),
    );
    expect(result.response.reply).toBe('我会继续跟进这个项目。');
  });

  it('角色扮演会跨轮次保持，并优先用关系卡回答亲属问题', async () => {
    const retrieve = vi.fn().mockResolvedValue({
      memoryFragments: [],
      enrichedHistory: [],
      emotionalMemories: [],
      knowledgeBaseText: '',
      memoryGate: {
        mode: 'casual',
        needsMemorySearch: false,
        needsKnowledgeSearch: false,
        fillerPhrase: '',
        hallucinationGuard: '',
        strictMode: false,
      },
      memoryGateFillerUsed: false,
      hasPersonEntity: false,
      hasContinuationMarkers: false,
      isTopicShift: false,
      isCasualChat: false,
      clueReply: null,
      bionicMemories: [],
      source: 'memory-retrieval-service' as const,
    });
    const applyPostRetrievalPolicy = vi.fn().mockResolvedValue({
      knowledgeBaseText: '',
      decisions: [],
    });
    const write = vi.fn().mockResolvedValue(undefined);
    const m5Orchestrate = vi.fn().mockResolvedValue('进入角色。');
    const familyGraph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '徐诗韵') return { name: '徐诗韵', relation_to_user: '徐诗雨的妹妹' };
        if (name === '阿苏') return { name: '阿苏', relation_to_user: '徐诗韵的妈妈' };
        return null;
      }),
      integrateSocialRelation: vi.fn().mockResolvedValue(undefined),
      getAllPersonNames: vi.fn().mockReturnValue(['徐诗韵', '阿苏']),
      getRelatedPersons: vi.fn((name: string) => name === '徐诗韵'
        ? [{ name: '阿苏', relation: 'mother_of', strength: 1 }]
        : []),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
    };

    const ctx = {
      encoder: {},
      storage: {
        reserveNextSeq: vi.fn()
          .mockReturnValueOnce(1)
          .mockReturnValueOnce(2),
        getSQLite: vi.fn().mockReturnValue({
          queryAll: vi.fn().mockReturnValue([]),
          writeRaw: vi.fn(),
        }),
      },
      m3: {},
      m4: {
        orchestrate: vi.fn().mockResolvedValue({
          memory_summary: {
            timeline: [],
            frequentEntities: [],
            timeSpan: { earliest: '', latest: '' },
          },
          family_context: [],
          social_context: [],
        }),
        getFamilyGraph: vi.fn().mockReturnValue(familyGraph),
      },
      m5: {
        orchestrate: m5Orchestrate,
      },
      workingMemory: {
        push: vi.fn(),
      },
      knowledgeBase: {},
      clueAssistant: {},
      llmProvider: {},
      topicTracker: {
        record: vi.fn(),
        getTopicsNeedingResearch: vi.fn().mockReturnValue([]),
      },
      consolidationQueue: {
        recordActivity: vi.fn(),
      },
      conversationHistory: [],
      m8: {},
      saveConversationHistory: vi.fn(),
      getSelfModel: vi.fn().mockReturnValue({
        identity: { name: '玉瑶', persona: '测试人格', birth_date: '2026-06-02T00:00:00.000Z' },
        traits: {
          openness: 0.7,
          conscientiousness: 0.8,
          extraversion: 0.4,
          agreeableness: 0.8,
          neuroticism: 0.2,
        },
        boundaries: [],
        preferences: { likes: [], dislikes: [] },
        narrative_identity: '我是玉瑶',
      }),
      selfStateManager: {
        createSnapshot: vi.fn().mockReturnValue({
          identityVersion: 'v1',
          personaMode: 'secretary',
          coreTraits: [],
          activeValues: [],
          safetyPolicy: [],
          relationshipPolicy: {
            intimacyBias: 0,
            trustBias: 0,
            conflictTolerance: 0,
          },
          memoryPolicy: {
            writeThreshold: 0.5,
            promoteThreshold: 0.7,
            decayBaseline: 0.1,
          },
          activeGoals: [],
          currentState: {
            energy: 0.6,
            focus: 0.7,
            emotionalTone: 'neutral',
            riskLevel: 'low',
          },
        }),
        getLastSnapshot: vi.fn().mockReturnValue(null),
      },
      memoryOrchestrator: {
        retrieve,
        applyPostRetrievalPolicy,
        write,
        getLatestWriteSnapshot: vi.fn().mockReturnValue({
          lastTraceId: 'mw_prev_003',
          timestamp: '2026-07-01T23:58:00.000Z',
          seqPos: 0,
          role: 'secretary',
          knowledgeUsed: false,
          clueReplyUsed: false,
          signalScore: 0.5,
          promotionLevel: 'normal',
        }),
      },
    } as unknown as ChatContext;

    await executeChatTurnOrchestrator({
      message: '扮演徐诗韵',
      ctx,
      dna: {
        taxonomy_version: 'v1',
        branch_id: 'dna_role_1',
        seq_pos: 1,
        ref: 'seq_000001',
        raw_input: '扮演徐诗韵',
        locus_path: 'language_semantic_zone',
        leaf_zone: 'language_semantic_zone',
        entity_genes: [],
        scene_tags: [],
        ambiguity_score: 0,
        created_at: '2026-07-02T00:00:00.000Z',
      },
      decision: {
        actions: ['memorize'],
        reason: 'test',
        primary_emotion: '平静',
        secondary_emotions: [],
        confidence: 0.9,
        enhanced: {
          perception: {
            pleasure: 0.1,
            arousal: 0.2,
            dominance: 0,
            aggression: 0,
            sincerity: 0.5,
            humor: 0,
            factual: 0.7,
            logical: 0.7,
            certainty: 0.6,
            abstract: 0.2,
            temporal_focus: 0.1,
            self_ref: 0.1,
            intimacy: 0.1,
            power_diff: 0,
            dependency: 0,
            moral_judgment: 0,
            etiquette: 0.5,
            belonging: 0.2,
            sexual_attraction: 0,
            sensory_craving: 0,
            energy_merge: 0,
            possessiveness: 0,
            ecstasy: 0,
            safety: 0.8,
          },
          calcium_score: 1.2,
          calcium_level: 1,
        },
      } as never,
      role: 'secretary',
      dialogGroup: null,
      taskQueue: null,
      fallbackReplies: ['fallback'],
      levelNames: ['粉末', '液体', '固体', '晶体'],
      percLabels: {
        pleasure: { q: 1, label: 'E1愉悦度' },
        arousal: { q: 1, label: 'E2唤醒度' },
      },
      getTopicRepeatCount: () => 0,
      isDirectedEmotion: () => false,
      deriveM5Strategy: () => ({
        strategy_id: 'test-strategy',
        tone: 'steady',
        depth: 'brief',
        max_length: 120,
        description: 'test',
      }),
      flushDialogGroup: vi.fn().mockResolvedValue(undefined),
    });

    const result = await executeChatTurnOrchestrator({
      message: '我妈妈是谁？',
      ctx,
      dna: {
        taxonomy_version: 'v1',
        branch_id: 'dna_role_2',
        seq_pos: 2,
        ref: 'seq_000002',
        raw_input: '我妈妈是谁？',
        locus_path: 'language_semantic_zone',
        leaf_zone: 'language_semantic_zone',
        entity_genes: [],
        scene_tags: [],
        ambiguity_score: 0,
        created_at: '2026-07-02T00:00:10.000Z',
      },
      decision: {
        actions: ['memorize'],
        reason: 'test',
        primary_emotion: '平静',
        secondary_emotions: [],
        confidence: 0.9,
        enhanced: {
          perception: {
            pleasure: 0.1,
            arousal: 0.2,
            dominance: 0,
            aggression: 0,
            sincerity: 0.5,
            humor: 0,
            factual: 0.7,
            logical: 0.7,
            certainty: 0.6,
            abstract: 0.2,
            temporal_focus: 0.1,
            self_ref: 0.1,
            intimacy: 0.1,
            power_diff: 0,
            dependency: 0,
            moral_judgment: 0,
            etiquette: 0.5,
            belonging: 0.2,
            sexual_attraction: 0,
            sensory_craving: 0,
            energy_merge: 0,
            possessiveness: 0,
            ecstasy: 0,
            safety: 0.8,
          },
          calcium_score: 1.2,
          calcium_level: 1,
        },
      } as never,
      role: 'secretary',
      dialogGroup: null,
      taskQueue: null,
      fallbackReplies: ['fallback'],
      levelNames: ['粉末', '液体', '固体', '晶体'],
      percLabels: {
        pleasure: { q: 1, label: 'E1愉悦度' },
        arousal: { q: 1, label: 'E2唤醒度' },
      },
      getTopicRepeatCount: () => 0,
      isDirectedEmotion: () => false,
      deriveM5Strategy: () => ({
        strategy_id: 'test-strategy',
        tone: 'steady',
        depth: 'brief',
        max_length: 120,
        description: 'test',
      }),
      flushDialogGroup: vi.fn().mockResolvedValue(undefined),
    });

    expect(result.response.reply).toBe('我的妈妈是阿苏。');
    expect(m5Orchestrate).toHaveBeenCalledTimes(1);
  });
});
