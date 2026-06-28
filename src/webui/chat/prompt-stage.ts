import type { CognitionObject, ConversationTurn, StrategyConfig } from '../../m5/types/index.js';

type PromptStageContext = {
  knowledgeBase: {
    getUnclassified: (limit: number) => Array<{ title?: string; created_at: string }>;
    search: (query: string, limit: number) => Promise<Array<{ title?: string; content?: string }>>;
  };
  conversationHistory: ConversationTurn[];
  llmProvider?: {
    generate: (params: {
      strategy: StrategyConfig;
      cognition: CognitionObject;
      userMessage?: string;
    }) => Promise<{ text?: string }>;
  };
  masterProfile?: {
    retrieveAboutYou: (limit: number) => string;
  };
  m6?: {
    getTraits: () => {
      agreeableness: number;
      extraversion: number;
      neuroticism: number;
    };
  };
};

type PromptPerception = {
  pleasure: number;
  intimacy: number;
  sexual_attraction: number;
  sensory_craving: number;
};

type PromptMemoryGate = {
  mode: string;
};

export interface PromptAssemblyInput {
  message: string;
  ctx: PromptStageContext;
  perception: PromptPerception;
  enrichedHistory: ConversationTurn[];
  memoryFragments: string[];
  knowledgeBaseText: string;
  memoryGate: PromptMemoryGate;
  hallucinationGuard: string;
  repeatHint: string;
  feelingGuard: string;
  dailyGuard: string;
  intimacyFilter: string;
  familyConstraint: string;
  clueReply: string | null;
}

export interface PromptAssemblyOutput {
  allGuardMsgs: string;
  enrichedWithGuard: ConversationTurn[];
  finalKnowledgeText: string;
  knowledgeBaseText: string;
  llmUserMessage: string;
  directReply: string | null;
  timeMatch: boolean;
}

const KEYWORD_EXTRACTION_STRATEGY: StrategyConfig = {
  strategy_id: 'keyword-extraction',
  params: {
    tone: 'neutral',
    max_length: 100,
    include_entity: [],
    include_history: false,
    include_family: false,
  },
  description: '知识库关键词提取',
};

const EMPTY_KEYWORD_COGNITION: CognitionObject = {
  current: {
    action: ['memorize'],
    emotion_summary: 'neutral',
    key_entities: [],
    calcium_level: 0,
    raw_input: '',
    perception_snapshot: {
      pleasure: 0,
      arousal: 0,
      intimacy: 0,
      sexual_attraction: 0,
      sensory_craving: 0,
      energy_merge: 0,
      possessiveness: 0,
      ecstasy: 0,
      sincerity: 0,
      aggression: 0,
      dominance: 0,
      safety: 0,
    },
  },
  history: {
    has_relevant_history: false,
    summary: '',
    time_span: '',
  },
  strategy_hint: {
    tone: 'neutral',
    depth: 'shallow',
    urgency: 'low',
  },
};

function buildTimeGuard(): string {
  const now = new Date();
  const beijingTime = now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const lunarMap: Record<number, string> = {
    119: '腊月廿一', 128: '正月初一', 129: '正月初二', 217: '腊月三十', 218: '正月初一',
    312: '正月廿四', 405: '二月十八', 502: '三月十五', 605: '四月十九', 619: '五月初五',
    702: '五月十七', 801: '六月十七', 905: '七月廿四', 927: '八月十六', 1003: '八月廿二',
    1101: '九月廿二', 1201: '十月廿二',
  };
  const monthDay = (now.getMonth() + 1) * 100 + now.getDate();
  const lunarDate = lunarMap[monthDay] || '';
  return `[当前时间] ${beijingTime}（北京时间）${lunarDate ? ' 农历' + lunarDate : ''}——回答时间、日期、节气、节日问题必须以此为准，不能编造。`;
}

function buildClassificationGuard(ctx: PromptStageContext, perception: PromptPerception): string {
  try {
    const isIntimate = perception.intimacy > 0.3 || perception.sexual_attraction > 0.2 || perception.sensory_craving > 0.3;
    const isDistressed = perception.pleasure < -0.2;
    const isCasual = !isIntimate && !isDistressed;
    if (!isCasual) return '';

    const oneDayMs = 86400000;
    const unclassifiedItems = ctx.knowledgeBase.getUnclassified(3);
    for (const item of unclassifiedItems) {
      const title = (item.title || '').substring(0, 20);
      const alreadyAsked = ctx.conversationHistory.some(
        (turn) => turn.role === 'assistant' && turn.content && turn.content.includes(title),
      );
      if (alreadyAsked) continue;

      const age = Date.now() - new Date(item.created_at).getTime();
      if (age > 3 * oneDayMs) {
        return '📋 用户之前提到过"' + title + '"还没分类，有空跟我说说这是关于什么的？';
      }
    }
  } catch (err) {
    console.warn('[Classify] 分类反问失败:', err);
  }

  return '';
}

function buildDirectTimeReply(): string {
  const now = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const h = now.getHours();
  const m = now.getMinutes();
  const ampm = h >= 12 ? '下午' : '上午';
  const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  const timeStr = `${ampm}${hour12}点${m > 0 ? m + '分' : ''}`;
  return `（看了眼手机）现在${timeStr}。${now.getMonth() + 1}月${now.getDate()}日，星期${weekdays[now.getDay()]}。`;
}

function findFollowUpContext(message: string, ctx: PromptStageContext): string | null {
  let previousUser: string | null = null;
  if (/[那这]个|然后|还有|后来|可是|但是|而且|再|又|还|呢|吧|吗/.test(message) && message.length < 30) {
    for (let i = ctx.conversationHistory.length - 1; i >= 0; i--) {
      if (ctx.conversationHistory[i].role === 'user') {
        previousUser = ctx.conversationHistory[i].content;
        break;
      }
    }
  }
  if (!previousUser && ctx.conversationHistory.length > 2) {
    const lastUser = [...ctx.conversationHistory].reverse().find((turn) => turn.role === 'user');
    if (lastUser && /工作|项目|客户|会议|方案|报告|公司|合同|预算|数据|分析|策略|设计|电机|采购|成本|温升|版本|产品|技术/.test(message + lastUser.content)) {
      previousUser = lastUser.content;
    }
  }
  return previousUser;
}

export async function assemblePromptStage(input: PromptAssemblyInput): Promise<PromptAssemblyOutput> {
  const {
    message,
    ctx,
    perception,
    enrichedHistory,
    memoryFragments,
    memoryGate,
    hallucinationGuard,
    repeatHint,
    feelingGuard,
    dailyGuard,
    intimacyFilter,
    familyConstraint,
    clueReply,
  } = input;
  let knowledgeBaseText = input.knowledgeBaseText;

  const timeGuard = buildTimeGuard();
  const classificationGuard = buildClassificationGuard(ctx, perception);
  const appearanceGuard = '【强制规则·人物外貌】如果有人问你"长什么样""什么样子"，你只能回答上面【人物档案】中写明的外貌和身体特征。身高厘米数、脸型、眼镜、发型、肤色等没写的细节你一概不知道，直接说"这个你没跟我说过"。绝对禁止编造。';
  const allGuardMsgs = [
    hallucinationGuard,
    repeatHint,
    feelingGuard,
    dailyGuard,
    timeGuard,
    classificationGuard,
    intimacyFilter,
    appearanceGuard,
  ].filter(Boolean).join('\n');

  if (clueReply) {
    return {
      allGuardMsgs,
      enrichedWithGuard: enrichedHistory,
      finalKnowledgeText: knowledgeBaseText,
      knowledgeBaseText,
      llmUserMessage: message,
      directReply: clueReply,
      timeMatch: false,
    };
  }

  const timeMatch = message.length < 100 && (
    /^.*(?:现在几点了|几点了|现在时间|什么时间|什么时候|今天星期|星期几|今天[是]?[几号日期])/.test(message)
    || /^.{0,20}几点.{0,10}了/.test(message)
    || /^.{0,20}现在.{0,20}时候/.test(message)
  );
  if (timeMatch) {
    return {
      allGuardMsgs,
      enrichedWithGuard: enrichedHistory,
      finalKnowledgeText: knowledgeBaseText,
      knowledgeBaseText,
      llmUserMessage: message,
      directReply: buildDirectTimeReply(),
      timeMatch: true,
    };
  }

  const guardMsg: ConversationTurn = { role: 'assistant', content: allGuardMsgs };
  const enrichedWithGuard = allGuardMsgs ? [...enrichedHistory, guardMsg] : [...enrichedHistory];
  const memoryText = memoryFragments.length > 0 ? memoryFragments.slice(0, 2).join('\n') : '';
  let finalKnowledgeText = knowledgeBaseText;

  if (intimacyFilter) {
    finalKnowledgeText = intimacyFilter + '\n\n' + (finalKnowledgeText || '');
  }

  if (memoryGate.mode === 'knowledge_query' && ctx.llmProvider && message.length > 3) {
    try {
      const kbPrompt = '从以下问题中提取2-4个最可能用于知识库搜索的关键词（中文），只返回关键词用逗号分隔。问题: ' + message;
      const kbResult = await ctx.llmProvider.generate({
        strategy: KEYWORD_EXTRACTION_STRATEGY,
        cognition: {
          ...EMPTY_KEYWORD_COGNITION,
          current: {
            ...EMPTY_KEYWORD_COGNITION.current,
            raw_input: kbPrompt,
          },
        },
        userMessage: kbPrompt,
      });
      const kbText = kbResult?.text?.trim();
      if (kbText && kbText.length > 1) {
        const extraKb = await ctx.knowledgeBase.search(kbText, 2);
        if (extraKb.length > 0 && knowledgeBaseText) {
          knowledgeBaseText += '\n\n【知识库补充】' + extraKb.map((item) => item.title).join(', ') + '\n' + extraKb.map((item) => (item.content || '').substring(0, 200)).join('\n');
          console.log('[KBRoute] LLM路由: ' + kbText + ' → ' + extraKb.length + ' 条');
        }
      }
    } catch (err) {
      console.warn('[KBRoute] 路由失败:', (err as Error).message);
    }
  }

  const isSelfQ = /(你|玉瑶)[是有的在做能会]/.test(message);
  const isWorkQ = /(你|玉瑶)[的]?(工作|忙|项目|客户|公司)/.test(message);
  if (isSelfQ && !isWorkQ && !knowledgeBaseText) {
    knowledgeBaseText = '【不知道】这个问题我确实不知道答案。我不想编造，所以诚实地告诉你我不清楚。\n' + knowledgeBaseText;
  }

  if (memoryText && !finalKnowledgeText.includes('【相关记忆】')) {
    const historyLink = '【历史关联】' + memoryText + '\n（用自然的方式在回复中提及这段过往，不要说"根据历史记录"）';
    finalKnowledgeText = historyLink + (finalKnowledgeText ? '\n\n' + finalKnowledgeText : '');
  }
  if (familyConstraint) {
    finalKnowledgeText = familyConstraint + '\n\n' + finalKnowledgeText;
    finalKnowledgeText += '【强制】未在档案中的外貌特征(身高/脸型/眼镜/发型等)你不知道，绝对不能编造。';
  }
  if (ctx.masterProfile) {
    const aboutYou = ctx.masterProfile.retrieveAboutYou(5);
    if (aboutYou) {
      finalKnowledgeText = aboutYou + finalKnowledgeText;
    }
  }

  try {
    if (ctx.m6) {
      const traits = ctx.m6.getTraits();
      if (traits) {
        const traitDesc: string[] = [];
        if (traits.agreeableness > 0.7) traitDesc.push('你性格温柔体贴');
        else if (traits.agreeableness > 0.5) traitDesc.push('你性格随和');
        if (traits.extraversion > 0.6) traitDesc.push('比较活泼热情');
        else if (traits.extraversion < 0.4) traitDesc.push('比较安静内敛');
        if (traits.neuroticism > 0.6) traitDesc.push('情绪敏感');
        if (traitDesc.length > 0) {
          finalKnowledgeText = '【性格】' + traitDesc.join('，') + '\n（按照当前性格说话，不要违背' + (traitDesc.length > 1 ? '这些' : '这个') + '特点）\n\n' + finalKnowledgeText;
        }
      }
    }
  } catch (err) {
    console.warn('[M6Trait] 注入失败:', err);
  }

  const previousUser = findFollowUpContext(message, ctx);
  if (previousUser && previousUser.length > 4) {
    finalKnowledgeText =
      '【用户上一句】"' + previousUser.substring(0, 80) + '"（这是用户刚才说的话，现在他接着这个话题继续说。直接用这个来理解他现在的意思。）\n\n'
      + '【⚠️ 反编造铁律 — 绝对禁止无中生有】\n用户刚才说：' + previousUser.substring(0, 60) + '，现在接着说：' + message.substring(0, 40)
      + '\n你对此人此事的了解仅限于你知道其名字和基础关系。\n🚫 绝不要编造：\n- 任何具体事件、对话、去过哪里、做过什么\n- 任何人物关系（XX是你老婆/你妈/你亲戚等）\n- 任何职业、经历、喜好、细节\n- 任何"上次你说""上次你们""我记得你提过"之类的具体回忆\n✅ 如果不确定，只说"这个我不太清楚了"或"我记不太清了"\n\n'
      + (finalKnowledgeText || '');
    console.log('[FollowUp] prev="' + previousUser.substring(0, 40) + '" msg="' + message + '"');
  }

  const llmUserMessage = knowledgeBaseText
    ? knowledgeBaseText.split('\n').filter((line) => line.trim()).join('\n') + '\n\n' + message
    : message;

  return {
    allGuardMsgs,
    enrichedWithGuard,
    finalKnowledgeText,
    knowledgeBaseText,
    llmUserMessage,
    directReply: null,
    timeMatch: false,
  };
}
