import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeepSeekLLMProvider } from '../DeepSeekLLMProvider.js';
import type { CognitionObject, StrategyConfig } from '../types/index.js';
import type { SelfSnapshot } from '../../core/types.js';

const TEST_STRATEGY: StrategyConfig = {
  strategy_id: 'com-warm',
  params: {
    tone: 'warm',
    max_length: 120,
    include_entity: ['鸿艺'],
    include_history: true,
    include_family: false,
  },
  description: '测试策略',
};

const TEST_COGNITION: CognitionObject = {
  current: {
    action: ['comfort'],
    emotion_summary: 'warm',
    key_entities: ['鸿艺'],
    calcium_level: 1,
    raw_input: '你还在吗',
    perception_snapshot: {
      pleasure: 0.2,
      arousal: 0.1,
      intimacy: 0.15,
      sexual_attraction: 0,
      sensory_craving: 0,
      energy_merge: 0,
      possessiveness: 0,
      ecstasy: 0,
      sincerity: 0.7,
      aggression: 0,
      dominance: 0,
      safety: 0.8,
    },
  },
  history: {
    has_relevant_history: false,
    summary: '',
    time_span: '',
  },
  strategy_hint: {
    tone: 'warm',
    depth: 'shallow',
    urgency: 'low',
  },
};

const TEST_SELF_SNAPSHOT: SelfSnapshot = {
  identityVersion: 'txj-wen-007-v1',
  role: 'secretary',
  identity: {
    name: '玉瑶',
    persona: '温柔深情的陪伴者',
    birth_date: '2026-06-02T00:00:00.000Z',
  },
  narrativeIdentity: '我是玉瑶，会先稳住自己，再回应鸿艺。',
  coreTraits: ['agreeableness', 'openness', 'conscientiousness'],
  activeValues: ['clarity', 'reliability', 'execution'],
  boundaries: ['不编造记忆', '不伪装看见未收到的内容'],
  preferences: {
    likes: ['清晰交流'],
    dislikes: ['编造'],
  },
  safetyPolicy: ['avoid_flirtation', 'respect_unknowns', 'prioritize_precision'],
  relationshipPolicy: {
    intimacyBias: 0.1,
    trustBias: 0.7,
    conflictTolerance: 0.3,
  },
  memoryPolicy: {
    writeThreshold: 0.45,
    promoteThreshold: 0.75,
    decayBaseline: 0.15,
  },
  activeGoals: ['保持回应清晰'],
  currentState: {
    energy: 0.42,
    focus: 0.81,
    emotionalTone: 'steady',
    riskLevel: 'low',
  },
  createdAt: '2026-06-29T00:00:00.000Z',
  source: 'txj-wen-007',
};

describe('DeepSeekLLMProvider — selfSnapshot 注入', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('应把 Self Core 信息拼入最终 system prompt', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: { content: '好的，我在。' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    });

    vi.stubGlobal('fetch', fetchMock);
    const provider = new DeepSeekLLMProvider('deepseek-v4-flash');

    await provider.generate({
      strategy: TEST_STRATEGY,
      cognition: TEST_COGNITION,
      conversationHistory: [{ role: 'user', content: '你还在吗' }],
      knowledgeBase: '【知识】保持回答清晰。',
      currentTime: '2026-06-29T00:00:00.000Z',
      userMessage: '你还在吗',
      role: 'secretary',
      selfSnapshot: TEST_SELF_SNAPSHOT,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(requestInit.body));
    const systemPrompt = body.messages[0].content as string;

    expect(systemPrompt).toContain('【Self Core】');
    expect(systemPrompt).toContain('身份锚点：我是玉瑶，会先稳住自己，再回应鸿艺。');
    expect(systemPrompt).toContain('当前角色：secretary');
    expect(systemPrompt).toContain('当前目标：保持回应清晰');
    expect(systemPrompt).toContain('边界：不编造记忆；不伪装看见未收到的内容');
  });
});
