import { afterEach, describe, expect, it, vi } from 'vitest';
import { assemblePromptStage } from '../prompt-stage.js';
import { persistConversationStage } from '../persistence-stage.js';
import { runRelationshipStage } from '../relationship-stage.js';
import { runPostResponseStage } from '../post-response-stage.js';

type RelationshipStageContext = Parameters<typeof runRelationshipStage>[0]['ctx'];
type PromptStageContext = Parameters<typeof assemblePromptStage>[0]['ctx'];
type PostResponseStageContext = Parameters<typeof runPostResponseStage>[0]['ctx'];
type PersistenceStageContext = Parameters<typeof persistConversationStage>[0]['ctx'];

const relationshipMocks = vi.hoisted(() => ({
  extractRelations: vi.fn(),
  storeRelations: vi.fn(),
  guessRelationOptions: vi.fn(),
}));

vi.mock('../../../app/knowledge/RelationshipExtractor.js', () => ({
  extractRelations: relationshipMocks.extractRelations,
  storeRelations: relationshipMocks.storeRelations,
  FAMILY_MAP: {},
  guessRelationOptions: relationshipMocks.guessRelationOptions,
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe('[Chat行为] relationship-stage', () => {
  it('会同步社交关系并注入人物关系提示', async () => {
    relationshipMocks.extractRelations.mockReturnValue([
      { personName: '小雅', relation: '朋友', rawRelation: '朋友', context: '小雅是我朋友' },
    ]);
    relationshipMocks.storeRelations.mockReturnValue(1);

    const integrateSocialRelation = vi.fn().mockResolvedValue(undefined);
    const getPersonProfile = vi.fn().mockReturnValue({
      relation_to_user: '朋友',
      occupation: '设计师',
      traits: ['温柔'],
    });
    const ctx: RelationshipStageContext = {
      storage: { getSQLite: () => ({}) },
      m4: {
        getFamilyGraph: () => ({
          integrateSocialRelation,
          addPersonRelation: vi.fn().mockResolvedValue(undefined),
          promoteSocialToFamily: vi.fn().mockResolvedValue(undefined),
          getPersonProfile,
        }),
      },
      conversationHistory: [],
    };

    const result = await runRelationshipStage({
      message: '小雅是我朋友',
      reply: '我记住了。',
      ctx,
      dna: { entity_genes: [{ name: '小雅', type: 'person' }] },
      knowledgeBaseText: '原始知识',
    });

    expect(integrateSocialRelation).toHaveBeenCalledWith('小雅', 'friend_of', '小雅是我朋友');
    expect(result.knowledgeBaseText).toContain('【人物关系】');
    expect(result.knowledgeBaseText).toContain('小雅');
    expect(result.knowledgeBaseText).toContain('设计师');
  });

  it('会把第三方家庭关系同步到 FamilyGraph.addPersonRelation', async () => {
    relationshipMocks.extractRelations.mockReturnValue([
      { personName: '熊梓铭', relation: '儿子', rawRelation: '儿子', context: '熊梓铭是熊勇的儿子', relatedTo: '熊勇' },
    ]);
    relationshipMocks.storeRelations.mockReturnValue(1);

    const addPersonRelation = vi.fn().mockResolvedValue(undefined);
    const ctx: RelationshipStageContext = {
      storage: { getSQLite: () => ({}) },
      m4: {
        getFamilyGraph: () => ({
          integrateSocialRelation: vi.fn().mockResolvedValue(undefined),
          addPersonRelation,
          promoteSocialToFamily: vi.fn().mockResolvedValue(undefined),
          getPersonProfile: vi.fn().mockReturnValue(null),
        }),
      },
      conversationHistory: [],
    };

    await runRelationshipStage({
      message: '熊梓铭是熊勇的儿子',
      reply: '我记住了。',
      ctx,
      dna: { entity_genes: [] },
      knowledgeBaseText: '原始知识',
    });

    expect(addPersonRelation).toHaveBeenCalledWith('熊梓铭', 'child_of', '熊勇', '儿子');
  });

  it('会把细亲属词同步为 aunt/cousin 级关系', async () => {
    relationshipMocks.extractRelations.mockReturnValue([
      { personName: '徐敏', relation: '姑姑', rawRelation: '姑姑', context: '徐敏是林小雨的姑姑', relatedTo: '林小雨' },
      { personName: '徐薇', relation: '表姐', rawRelation: '表姐', context: '徐薇是林小雨的表姐', relatedTo: '林小雨' },
    ]);
    relationshipMocks.storeRelations.mockReturnValue(2);

    const addPersonRelation = vi.fn().mockResolvedValue(undefined);
    const ctx: RelationshipStageContext = {
      storage: { getSQLite: () => ({}) },
      m4: {
        getFamilyGraph: () => ({
          integrateSocialRelation: vi.fn().mockResolvedValue(undefined),
          addPersonRelation,
          promoteSocialToFamily: vi.fn().mockResolvedValue(undefined),
          getPersonProfile: vi.fn().mockReturnValue(null),
        }),
      },
      conversationHistory: [],
    };

    await runRelationshipStage({
      message: '徐敏是林小雨的姑姑，徐薇是林小雨的表姐',
      reply: '我记住了。',
      ctx,
      dna: { entity_genes: [] },
      knowledgeBaseText: '原始知识',
    });

    expect(addPersonRelation).toHaveBeenCalledWith('徐敏', 'aunt_of', '林小雨', '姑姑');
    expect(addPersonRelation).toHaveBeenCalledWith('徐薇', 'cousin_of', '林小雨', '表姐');
  });
});

describe('[Chat行为] prompt-stage', () => {
  it('时间问题会直接返回时间回答而不走 LLM', async () => {
    const result = await assemblePromptStage({
      message: '现在几点了',
      ctx: {
        knowledgeBase: {
          getUnclassified: vi.fn().mockReturnValue([]),
          search: vi.fn().mockResolvedValue([]),
        },
        conversationHistory: [],
      } satisfies PromptStageContext,
      perception: {
        pleasure: 0,
        intimacy: 0,
        sexual_attraction: 0,
        sensory_craving: 0,
      },
      enrichedHistory: [],
      memoryFragments: [],
      knowledgeBaseText: '',
      memoryGate: { mode: 'casual' },
      hallucinationGuard: '',
      repeatHint: '',
      feelingGuard: '',
      dailyGuard: '',
      intimacyFilter: '',
      familyConstraint: '',
      clueReply: null,
    });

    expect(result.timeMatch).toBe(true);
    expect(result.directReply).toContain('现在');
    expect(result.directReply).toContain('星期');
    expect(result.llmUserMessage).toBe('现在几点了');
  });

  it('后续追问会把上一句上下文注入 finalKnowledgeText', async () => {
    const result = await assemblePromptStage({
      message: '然后呢',
      ctx: {
        knowledgeBase: { getUnclassified: vi.fn().mockReturnValue([]), search: vi.fn().mockResolvedValue([]) },
        conversationHistory: [
          { role: 'user', content: '昨天我们聊了小雅的项目进度' },
          { role: 'assistant', content: '我记得这个话题。' },
        ],
      } satisfies PromptStageContext,
      perception: {
        pleasure: 0,
        intimacy: 0,
        sexual_attraction: 0,
        sensory_craving: 0,
      },
      enrichedHistory: [],
      memoryFragments: ['【用户曾提到】昨天聊过项目'],
      knowledgeBaseText: '原始知识',
      memoryGate: { mode: 'casual' },
      hallucinationGuard: '',
      repeatHint: '',
      feelingGuard: '',
      dailyGuard: '',
      intimacyFilter: '',
      familyConstraint: '【家庭铁律】',
      clueReply: null,
    });

    expect(result.timeMatch).toBe(false);
    expect(result.directReply).toBeNull();
    expect(result.finalKnowledgeText).toContain('【用户上一句】');
    expect(result.finalKnowledgeText).toContain('昨天我们聊了小雅的项目进度');
    expect(result.finalKnowledgeText).toContain('【家庭铁律】');
    expect(result.enrichedWithGuard).toHaveLength(1);
  });
});

describe('[Chat行为] post-response-stage', () => {
  it('在无副作用执行时仍返回稳定评分', async () => {
    const result = await runPostResponseStage({
      message: '我们继续聊方案',
      reply: '这个方案很好，我理解你的焦虑，我们慢慢来。',
      ctx: {
        storage: {
          getSQLite: () => ({ queryAll: () => [], writeRaw: vi.fn() }),
          updateVadSpectrum: vi.fn(),
        },
        knowledgeBase: { search: vi.fn().mockResolvedValue([]) },
      } satisfies PostResponseStageContext,
      dna: {
        branch_id: 'b1',
        scene_tags: ['方案'],
        entity_genes: [],
      },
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
        belonging: 0.3,
        sexual_attraction: 0,
        sensory_craving: 0,
        energy_merge: 0,
        possessiveness: 0,
        ecstasy: 0,
        safety: 0.8,
      },
      decision: {
        primary_emotion: '焦虑',
        enhanced: { calcium_level: 1, calcium_score: 1.2 },
      },
      taskQueue: {
        enqueue: vi.fn().mockResolvedValue(undefined),
      },
    });

    expect(result.vadSpectrum).toBeNull();
    expect(result.emotionMatchScore).toBeGreaterThan(50);
    expect(result.sceneFitScore).toBe(100);
    expect(result.riskFlag).toBeUndefined();
  });
});

describe('[Chat行为] persistence-stage', () => {
  it('会写入会话历史、调用 ConversationDB，并在话题切换时触发旧组 flush', () => {
    const flushDialogGroup = vi.fn().mockResolvedValue(undefined);
    const insertConversation = vi.fn();
    const saveConversationHistory = vi.fn();
    const somaticRecord = vi.fn();
    const existingGroup = {
      id: 'old',
      topic: 'old.topic',
      locusPath: 'mood.old',
      rounds: [{ q: '旧问题', a: '旧回答', seqPos: 1, time: Date.now() - 1000 }],
      perceptions: [],
      maxCalcium: 1,
      maxCalciumRound: 0,
      entities: ['小雅'],
      startTime: Date.now() - 1000,
    };
    const ctx: PersistenceStageContext = {
      conversationHistory: [],
      saveConversationHistory,
      conversationDB: { insertConversation },
      somaticMemory: { record: somaticRecord },
      testMode: true,
    };

    const result = persistConversationStage({
      message: '工作方案继续推进',
      reply: '我已经记下来了。',
      ctx,
      dna: {
        dna_root_id: 'root1',
        locus_path: 'work.project',
        entity_genes: [
          { name: '我', type: 'self' },
          { name: '小雅', type: 'person' },
        ],
      },
      decision: {
        enhanced: {
          branch_id: 'root1-branch',
          locus_path: 'work.project',
          raw_input: '工作方案继续推进',
          entity_genes: [
            { name: '我', type: 'self', allele: '我', phenotype: 'neutral', knowledge_type: 'private' },
            { name: '小雅', type: 'person', allele: '小雅', phenotype: 'neutral', knowledge_type: 'private' },
          ],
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
            belonging: 0.3,
            sexual_attraction: 0,
            sensory_craving: 0,
            energy_merge: 0,
            possessiveness: 0,
            ecstasy: 0,
            safety: 0.8,
          },
          calcium_score: 2.5,
          calcium_level: 2,
        },
        actions: ['memorize'],
        reason: 'test',
        timestamp: new Date().toISOString(),
      },
      perception: { pleasure: 0.1, arousal: 0.2, intimacy: 0.1 },
      seqPos: 8,
      isTopicShift: true,
      dialogGroup: existingGroup,
      flushDialogGroup,
    });

    expect(flushDialogGroup).toHaveBeenCalledTimes(1);
    expect(insertConversation).toHaveBeenNthCalledWith(1, 'user', '工作方案继续推进', expect.objectContaining({
      seqPos: 8,
      topic: '工作',
      entityNames: ['小雅'],
      isTest: 1,
    }));
    expect(insertConversation).toHaveBeenNthCalledWith(2, 'assistant', '我已经记下来了。', expect.objectContaining({
      seqPos: 9,
      topic: '工作',
    }));
    expect(ctx.conversationHistory).toHaveLength(2);
    expect(saveConversationHistory).toHaveBeenCalledTimes(2);
    expect(somaticRecord).toHaveBeenCalledWith('工作方案继续推进');
    expect(result.topic).toBe('工作');
    expect(result.dialogGroup?.id).toBe('root1_DG_008');
  });
});
