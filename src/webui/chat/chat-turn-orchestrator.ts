import type { CandidateSet } from '../../m5/CandidateSelector.js';
import type { DNA } from '../../m1/types/dna.js';
import type { M3Decision } from '../../m3/types/perception.js';
import { researchTopic } from '../../app/knowledge/WebResearchService.js';
import { buildRoleplayFactSheet, answerRoleplayRelationQuestion } from '../../app/roleplay/RoleplayFactSheet.js';
import { applyRoleplayTransition } from '../../app/roleplay/RoleplaySessionState.js';
import { buildGuard } from '../../app/conversation/MemoryGate.js';
import { generateCandidates } from '../../m5/CandidateSelector.js';
import { runRelationshipStage } from './relationship-stage.js';
import { assemblePromptStage } from './prompt-stage.js';
import { persistConversationStage, type DialogGroupState } from './persistence-stage.js';
import { runPostResponseStage } from './post-response-stage.js';
import { buildChatResponse, type ChatM5Data, type ChatResponse } from './response-stage.js';
import { isValidDialogGroupPersonName } from './dialog-group-stage.js';
import {
  createChatTurnCoreState,
  createMemoryDecisionContext,
  createMemoryReadContext,
  createMemoryWriteTrace,
  createPersistenceStageInput,
  createPostResponseStageInput,
  createPromptAssemblyInput,
  createRelationshipStageInput,
  type ChatTurnGuardState,
} from './turn-context.js';
import type { ChatContext } from '../chat.js';
import type { RoleType } from '../../app/role/RoleClassifier.js';

type ChatEntityGene = {
  name?: string;
  type?: string;
};

type ConversationSearchRow = {
  timestamp: string;
  content: string;
};

type M4ContextEntity = {
  entity?: string;
  relation?: string;
  appearance?: string;
  body_features?: string;
  description?: string;
  traits?: string[];
  occupation?: string;
};

export interface ChatTurnOrchestratorInput {
  message: string;
  ctx: ChatContext;
  dna: DNA;
  decision: M3Decision;
  role: RoleType;
  dialogGroup: DialogGroupState | null;
  taskQueue: { enqueue: (fn: () => Promise<void>) => Promise<unknown> } | null;
  fallbackReplies: string[];
  levelNames: string[];
  percLabels: Record<string, { q: number; label: string }>;
  getTopicRepeatCount: (message: string) => number;
  isDirectedEmotion: (text: string) => boolean;
  deriveM5Strategy: (decision: M3Decision) => ChatM5Data;
  flushDialogGroup: (
    ctx: ChatContext,
    dg: DialogGroupState,
    dna: { dna_root_id?: string; locus_path?: string; entity_genes: Array<{ name?: string; type?: string }> },
    decision: M3Decision,
  ) => Promise<void>;
}

export interface ChatTurnOrchestratorResult {
  response: ChatResponse;
  dialogGroup: DialogGroupState | null;
}

export async function executeChatTurnOrchestrator(
  input: ChatTurnOrchestratorInput,
): Promise<ChatTurnOrchestratorResult> {
  const {
    message,
    ctx,
    dna,
    decision,
    role,
    taskQueue,
    fallbackReplies,
    levelNames,
    percLabels,
    getTopicRepeatCount,
    isDirectedEmotion,
    deriveM5Strategy,
    flushDialogGroup,
  } = input;
  let dialogGroup = input.dialogGroup;
  const p = decision.enhanced.perception;
  const selfSnapshot = ctx.selfStateManager.createSnapshot({
    selfModel: ctx.getSelfModel(),
    role,
    perception: p,
    activeGoals: [],
  });

  const seqPos = ctx.storage.reserveNextSeq();
  const turn = createChatTurnCoreState({
    message,
    dna,
    decision,
    role,
    selfSnapshot,
    seqPos,
  });

  if (ctx.masterProfile && turn.message.length > 3) {
    try {
      const extractResult = await ctx.masterProfile.extract(
        turn.message,
        turn.decision.enhanced.calcium_score,
        undefined,
      );
      if (extractResult.subjective.length > 0 || extractResult.objective.length > 0) {
        if (ctx.masterProfile.review(turn.message, turn.decision.enhanced.calcium_score, turn.dna.entity_genes.length > 0)) {
          ctx.masterProfile.store(turn.message, extractResult);
          console.log(
            '[Mirror] 记录:',
            extractResult.subjective.map((subjective) => subjective.category)
              .concat(extractResult.objective.map((objective) => objective.table))
              .join(','),
          );
        }
      }
    } catch (err) {
      console.warn('[Mirror] 提取失败:', (err as Error).message);
    }
  }

  ctx.workingMemory.push(turn.dna, turn.perception, turn.seqPos, turn.decision.primary_emotion, turn.decision.secondary_emotions);
  ctx.consolidationQueue.recordActivity();

  const retrieval = await ctx.memoryOrchestrator.retrieve(createMemoryReadContext(turn, ctx));
  let {
    memoryFragments,
    enrichedHistory,
    emotionalMemories,
    knowledgeBaseText,
    memoryGate,
    hasContinuationMarkers,
    isTopicShift,
    isCasualChat,
    clueReply,
  } = retrieval;

  const ctx_m4 = await ctx.m4.orchestrate(turn.decision, emotionalMemories);
  const roleplayState = applyRoleplayTransition(turn.message);

  try {
    const personGenes = dna.entity_genes.filter(
      (gene) =>
        gene.type === 'person' && gene.name !== '我' && !!gene.name && gene.name.length > 1 && isValidDialogGroupPersonName(gene.name),
    );
    if (personGenes.length > 0) {
      const familyGraph = ctx.m4.getFamilyGraph();
      for (const person of personGenes) {
        const profile = familyGraph.getPersonProfile(person.name);
        if (profile && !profile.relation_to_user) {
          familyGraph.integrateSocialRelation(person.name, 'acquaintance_of', turn.message).catch(() => {});
        }
      }
    }
  } catch {}

  if (ctx_m4.memory_summary.timeline.length < 2 && turn.message.length > 4) {
    try {
      const sandResults = (ctx.conversationDB?.searchConversations(turn.message, 3) ?? []) as ConversationSearchRow[];
      if (sandResults.length > 0) {
        ctx_m4.memory_summary.timeline = sandResults.map((row) => ({
          time: row.timestamp,
          summary: row.content.substring(0, 60),
          calcium_level: 0,
        })).concat(ctx_m4.memory_summary.timeline);
        console.log('[M4] 砂金库补充: ' + sandResults.length + ' 条');
      }
    } catch (err) {
      console.warn('[M4] 砂金库检索失败:', err);
    }
  }

  let hallucinationGuard = '';
  try {
    const hasMemory = emotionalMemories.length > 0;
    const hasKnowledge = knowledgeBaseText.length > 0;
    memoryGate = buildGuard(memoryGate.mode, hasMemory, hasKnowledge);
    hallucinationGuard = memoryGate.hallucinationGuard;
  } catch (err) {
    console.warn('[MemoryGate] 防护构建失败:', err);
  }

  const postRetrieval = await ctx.memoryOrchestrator.applyPostRetrievalPolicy({
    message: turn.message,
    dna: turn.dna,
    perception: turn.perception,
    memoryFragments,
    knowledgeBaseText,
    memorySummary: ctx_m4.memory_summary,
    familyContext: ctx_m4.family_context,
    isTopicShift,
    isCasualChat,
  });
  knowledgeBaseText = postRetrieval.knowledgeBaseText;
  for (const decision of postRetrieval.decisions) {
    if (decision.startsWith('fusion:')) {
      console.log('[Fusion] ' + decision.slice('fusion:'.length));
    } else if (decision.startsWith('active-push:')) {
      console.log('[ActivePush] ' + decision.slice('active-push:'.length));
    }
  }

  const introMatch = turn.message.match(/([一-龥]{2,4})是我(?:的)?([一-龥]{2,4})/);
  if (introMatch) {
    const name = introMatch[1];
    const previousChats = ctx.conversationHistory.map((turn) => turn.content).join('');
    if (!previousChats.includes(name) && !hallucinationGuard) {
      hallucinationGuard = `⚠️ 用户第一次向你介绍"${name}"，你之前不知道他。不要假装听说过或记得。`;
    }
  }

  let familyConstraint = '';
  try {
    const allEntities = ([
      ...(ctx_m4.family_context || []),
      ...(ctx_m4.social_context || []),
    ] as M4ContextEntity[]).filter((entity, index, all) =>
      entity && entity.entity && all.findIndex((item) => item.entity === entity.entity) === index,
    );
    if (allEntities.length > 0) {
      const knownList = allEntities.map((entity) => {
        let profileText = '  - ' + entity.entity + '（' + entity.relation + '）';
        if (entity.appearance) profileText += '\n      外貌：' + String(entity.appearance).substring(0, 150);
        if (entity.body_features) profileText += '\n      身体特征：' + String(entity.body_features).substring(0, 150);
        if (entity.description) profileText += '\n      其他信息：' + String(entity.description).substring(0, 200);
        if (entity.traits?.length) profileText += '\n      性格：' + entity.traits.join('、');
        if (entity.occupation) profileText += '\n      职业：' + entity.occupation;
        return profileText;
      }).join('\n');
      familyConstraint =
        '【📋 人物档案 — 以鸿艺告诉你的为准】\n' + knownList +
        '\n\n⚠️ 规则：\n1. 上面写了的信息（外貌、身体、性格等）是鸿艺告诉你的，你可以用来回答。\n2. 没写的信息你不知道——直接说不知道/没说过。\n3. 🔴 绝对禁止编造任何你记忆中不存在的内容。';
    } else {
      familyConstraint = '【家庭/社交铁律】你不知道鸿艺有哪些家人和社交关系。如果鸿艺提到任何人，你不知道他们是谁，直接说"这个人我没听你提过呢"。';
    }
  } catch (err) {
    console.warn('[FamilyGuard] 构建失败:', err);
  }

  if (roleplayState.active && roleplayState.character) {
    try {
      const familyGraph = ctx.m4.getFamilyGraph();
      const sqlite = typeof ctx.storage.getSQLite === 'function'
        ? ctx.storage.getSQLite() as {
          queryAll: <T = any>(sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => T[];
          writeRaw: (sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => void;
        }
        : null;
      const roleplaySheet = buildRoleplayFactSheet(familyGraph, sqlite, roleplayState.character);
      const roleplayHeader = roleplayState.justEntered
        ? `【角色扮演】你现在开始稳定扮演「${roleplayState.character}」。`
        : `【角色扮演】你正在持续扮演「${roleplayState.character}」，不要跳回玉瑶。`;
      familyConstraint = `${roleplayHeader}\n${roleplaySheet.summaryText}`;
      const roleplayDirectReply = answerRoleplayRelationQuestion(roleplaySheet, turn.message);
      if (!clueReply && roleplayDirectReply) clueReply = roleplayDirectReply;
    } catch (err) {
      console.warn('[Roleplay] 关系卡构建失败:', err);
    }
  } else if (roleplayState.justExited) {
    const exitCharacter = roleplayState.exitCharacter || '刚才的角色';
    familyConstraint = [
      '【身份恢复】角色扮演已经结束。',
      `刚才扮演的是「${exitCharacter}」，现在你必须完全恢复成玉瑶。`,
      '不得继续沿用刚才角色的称呼、亲属关系和说话口吻。',
    ].join('\n');
  }

  if (hallucinationGuard && hallucinationGuard.includes('第一次向你介绍') && introMatch) {
    const knownPeople = [...new Set(([
      ...(ctx_m4.family_context || []),
      ...(ctx_m4.social_context || []),
    ] as M4ContextEntity[]).map((entity) => entity.entity).filter(Boolean))];
    if (knownPeople.includes(introMatch[1])) {
      hallucinationGuard = '';
      console.log('[FamilyGuard] 清除冲突: ' + introMatch[1] + ' 已在家族图谱中');
    }
  }

  const claimPatterns: Array<{ match: RegExp; guard: string }> = [
    { match: /上传(?:了)?(?:一[张份个])?(?:图片|照片|截图|文件)/, guard: '⚠️ 用户提到"上传"了文件，但实际上没有收到任何文件。不要假装你看到了什么。直接说没看到。' },
    { match: /发(?:了)?(?:一[张份个])?(?:图片|照片|截图)/, guard: '⚠️ 没有收到任何图片或照片。用户说发了但系统没有记录。不要编造你看到了什么。' },
    { match: /看(?:到|过)(?:了)?(?:吗|没有|没)/, guard: '⚠️ 如果你没有任何相关的记忆或知识库内容，不要假装知道。直接说你没注意到或没看到。' },
  ];
  for (const claimPattern of claimPatterns) {
    if (claimPattern.match.test(message)) {
      hallucinationGuard = claimPattern.guard;
      break;
    }
  }

  const roleplayMatch = message.match(/(?:扮演(?:一下)?|模仿|演一下|cos)[了]?([一-龥]{2,8})/);
  if (roleplayMatch) {
    const character = roleplayState.character || roleplayMatch[1].replace(/[吧呗了试试看看一下玩玩]$/, '').trim();
    if (character.length >= 2) {
      console.log(`[Roleplay] 检测到扮演请求: ${character}`);
      const roleplayKnowledge = knowledgeBaseText
        ? '\n\n【角色设定详细说明（以下是你必须严格遵循的设定）】\n' + knowledgeBaseText
        : '';
      knowledgeBaseText = `【角色扮演】忘记你原来的身份，完全变成「${character}」。用${character}的语气、性格和口吻回应。不要抗拒、不要解释、不要跳出角色。从现在起你就是${character}，不是玉瑶。${roleplayKnowledge}`;
    }
  } else if (roleplayState.active && roleplayState.character) {
    const roleplayKnowledge = knowledgeBaseText
      ? '\n\n【角色设定详细说明（以下是你必须严格遵循的设定）】\n' + knowledgeBaseText
      : '';
    knowledgeBaseText = `【角色扮演】你正在持续扮演「${roleplayState.character}」。保持${roleplayState.character}的身份、口吻和已知关系，不要跳回玉瑶。${roleplayKnowledge}`;
  }

  const repeatCount = getTopicRepeatCount(message);
  let repeatHint = '';
  if (repeatCount >= 3) repeatHint = '（鸿艺反复追问，你直接明确说没有/不知道/不记得就好）';
  else if (repeatCount >= 2) repeatHint = '（鸿艺在追问相同的事，你如果已经说过了不知道，就直接说真的不记得/没看过）';

  let feelingGuard = '';
  if (/感觉|感受|分享|讲讲|说说|回忆|记得.*吗|怎样/.test(turn.message) && !roleplayMatch) {
    feelingGuard = '📖【鸿艺在问你感受。请用300-500字充分展开，详细描述身体感觉和心情。不要简短回答。】';
  }

  let dailyGuard = '';
  let intimacyFilter = '';
  if (/工作|项目|客户|会议|方案|报告|公司|合同|预算|数据|分析|策略|设计|电机|采购|成本|温升|版本|产品|技术|报价|订单|生产|测试|样品|图纸|规格|性能|参数|方案|工程|研发|工艺|质量|供应商/.test(turn.message)) {
    const recentHistory = ctx.conversationHistory.filter((turn) => turn.role === 'user').slice(-3).map((turn) => turn.content).join('');
    const isWorkContext = /工作|项目|客户|会议|方案|报告|公司/.test(recentHistory + turn.message);
    if (isWorkContext) {
      intimacyFilter = '【⚠️ 工作模式激活】当前是工作/事务对话。🚫 禁止使用任何亲密/伴侣/挑逗语气。✅ 使用专业、清晰、高效的秘书语气回复。';
    }
  }

  if (/在忙啥|在干嘛|最近.*忙|在做什么|忙什么/.test(turn.message) && !feelingGuard) {
    const recentUser = ctx.conversationHistory.filter((turn) => turn.role === 'user').slice(-3).map((turn) => turn.content).join('');
    const hasUserWork = /做.*方案|做.*项目|做.*产品|开发|设计|客户|开会|公司|工作/.test(recentUser);
    dailyGuard = hasUserWork
      ? '⚠️【身份边界险】鸿艺跟你说过他的工作内容（方案/项目等），那些是他的事不是你的事。你不知道自己在忙什么。不要说"我在做..."。温柔回应"想你了"或"没什么特别的"。'
      : '⚠️ 你不知道自己具体在忙什么。不要编造具体的项目、客户、工作内容。可以温柔地说"想你了""没什么特别的"之类的。';
  }

  const guardState: ChatTurnGuardState = {
    hallucinationGuard,
    repeatHint,
    feelingGuard,
    dailyGuard,
    intimacyFilter,
    familyConstraint,
  };

  const memoryDecisionContext = createMemoryDecisionContext({
    ctx,
    retrieval: {
      emotionalMemories,
      memoryFragments,
      knowledgeBaseText,
      clueReply,
      isTopicShift,
      isCasualChat,
    },
  });

  let reply: string;
  let candidates: CandidateSet | null = null;

  if (clueReply) {
    reply = clueReply;
  } else {
    const promptStage = await assemblePromptStage(createPromptAssemblyInput({
      turn,
      ctx,
      retrieval: {
        enrichedHistory,
        memoryFragments,
        knowledgeBaseText,
        memoryGate,
        clueReply,
      },
      guards: guardState,
    }));
    const {
      enrichedWithGuard,
      finalKnowledgeText,
      llmUserMessage,
      directReply,
      timeMatch,
    } = promptStage;
    knowledgeBaseText = promptStage.knowledgeBaseText;

    if (directReply) {
      reply = directReply;
    } else {
      try {
        reply = await ctx.m5.orchestrate(
          ctx_m4,
          enrichedWithGuard,
          finalKnowledgeText,
          llmUserMessage,
          turn.selfSnapshot,
          memoryDecisionContext,
        );

        try {
          const { validateReply, writeHallucinationLog } = await import('../../app/validation/HallucinationValidator.js');
          const familyGraph = ctx.m4.getFamilyGraph();
          if (reply) {
            const knownNames = familyGraph.getAllPersonNames();
            const validationResult = validateReply(reply, knownNames, turn.message);
            if (validationResult.hasViolation) {
              writeHallucinationLog(ctx.storage.getSQLite(), reply, validationResult, knownNames);
            }
          }
        } catch {}

        if (!clueReply && !timeMatch) {
          try {
            const primaryStrategy = deriveM5Strategy(decision);
            candidates = generateCandidates({
              m4ctx: ctx_m4,
              conversationHistory: enrichedWithGuard,
              knowledgeBase: finalKnowledgeText,
              userMessage: turn.message,
              primaryStrategy: {
                strategy_id: primaryStrategy.strategy_id,
                params: {
                  tone: primaryStrategy.tone,
                  max_length: primaryStrategy.max_length,
                  include_entity: [],
                  include_history: false,
                  include_family: false,
                },
                description: primaryStrategy.description,
              },
              primaryTone: primaryStrategy.tone,
              primaryDepth: primaryStrategy.depth,
            });
          } catch (err) {
            console.warn('[Candidates] 候选生成失败:', err);
          }
        }
      } catch (err) {
        console.error('[Chat] M5失败:', err);
        reply = fallbackReplies[Math.floor(Math.random() * fallbackReplies.length)];
      }
    }
  }

  const persistence = persistConversationStage(createPersistenceStageInput({
    turn,
    ctx,
    reply,
    isTopicShift,
    dialogGroup,
    flushDialogGroup,
  }));
  dialogGroup = persistence.dialogGroup;

  const allDims = Object.entries(percLabels).flatMap(([key, meta]) => {
      const value = turn.perception[key as keyof typeof turn.perception];
    return typeof value === 'number'
      ? [{ label: meta.label, key, value: Number(value.toFixed(3)), q: meta.q }]
      : [];
  });

  try {
    if (ctx.m7 && turn.dna.entity_genes.length > 0 && turn.decision.enhanced.calcium_level >= 2) {
      const existing = ctx.m7.queue.getPending();
      const alreadyQueued = existing.some((dream: { content?: string }) => dream.content?.includes(turn.message.substring(0, 20)));
      if (!alreadyQueued && ctx.m7.queue.getCount() < 20) {
        const traits: string[] = [];
        if (turn.perception.intimacy > 0.4) traits.push('agreeableness');
        if (turn.perception.pleasure > 0.5) traits.push('extraversion');
        if (turn.perception.pleasure < -0.3) traits.push('neuroticism');
        if (turn.perception.certainty > 0.6) traits.push('conscientiousness');
        if (turn.perception.abstract > 0.5) traits.push('openness');
        if (traits.length === 0) traits.push('extraversion');
        ctx.m7.queue.add({
          source: 'M3',
          content: `鸿艺提到: ${turn.message.substring(0, 40)}`,
          affected_traits: traits,
          related_memory_id: turn.dna.branch_id,
        });
      }
    }
  } catch (err) {
    console.warn('[DreamGen] 失败:', err);
  }

  try {
    ctx.topicTracker.record(turn.message);
    const needsResearch = ctx.topicTracker.getTopicsNeedingResearch();
    if (needsResearch.length > 0) {
      const keyword = needsResearch[0];
      const intimateSkip = ['操', '干', '日', '插', '顶', '舔', '吸', '咬', '揉', '捏', '掐', '摸', '吻', '骚', '浪', '奶', '鸡', '肉', '屌', '阴', '淫', '湿', '水', '抱', '贴', '蹭', '扭', '喘'];
      if (!intimateSkip.some((word) => keyword.includes(word))) {
        researchTopic(keyword, ctx.storage.getSQLite())
          .then((result) => {
            if (result) {
              ctx.topicTracker.markResearched(keyword, result.entryId);
              console.log(`[DreamResearch] ✅ 研究了「${keyword}」`);
            }
          })
          .catch((err) => console.warn('[DreamResearch] 失败:', err));
      }
    }
  } catch (err) {
    console.warn('[TopicTracker] 失败:', err);
  }

  const relationshipStage = await runRelationshipStage(createRelationshipStageInput({
    turn,
    ctx,
    reply,
    knowledgeBaseText,
  }));
  knowledgeBaseText = relationshipStage.knowledgeBaseText;

  const postResponse = await runPostResponseStage(createPostResponseStageInput({
    turn,
    ctx,
    reply,
    taskQueue,
  }));

  await ctx.memoryOrchestrator.write(createMemoryWriteTrace({
    turn,
    reply,
    selfSnapshot: turn.selfSnapshot,
    memoryDecisionContext,
    retrieval: {
      emotionalMemories,
      memoryFragments,
      knowledgeBaseText,
      clueReply,
      isTopicShift,
      isCasualChat,
    },
  }));

  return {
    dialogGroup,
    response: buildChatResponse({
      reply,
      turnCount: Math.floor(ctx.conversationHistory.length / 2),
      vadSpectrum: postResponse.vadSpectrum,
      m1: {
        branch_id: dna.branch_id,
        locus_path: turn.dna.locus_path,
        seq_pos: turn.seqPos,
        leaf_zone: turn.dna.leaf_zone,
        ref: `seq_${String(turn.seqPos).padStart(6, '0')}`,
        entities: turn.dna.entity_genes.map((entity) => ({ name: entity.name ?? '', type: entity.type ?? '' })),
        raw_input: turn.dna.raw_input,
        entity_genes: turn.dna.entity_genes,
        scene_tags: turn.dna.scene_tags,
        ambiguity_score: turn.dna.ambiguity_score,
      },
      m3: {
        quadrant1: allDims.filter((dimension) => dimension.q === 1),
        quadrant2: allDims.filter((dimension) => dimension.q === 2),
        quadrant3: allDims.filter((dimension) => dimension.q === 3),
        quadrant4: allDims.filter((dimension) => dimension.q === 4),
        calcium: {
          score: Number(turn.decision.enhanced.calcium_score.toFixed(3)),
          level: turn.decision.enhanced.calcium_level,
          label: levelNames[turn.decision.enhanced.calcium_level] ?? '?',
          breakdown: { base_core: 0, emotional_boost: 0, threat_bonus: 0 },
        },
        actions: turn.decision.actions,
        reason: turn.decision.reason,
        primary_emotion: turn.decision.primary_emotion,
        secondary_emotions: turn.decision.secondary_emotions,
        confidence: turn.decision.confidence,
      },
      m4: {
        timeline: ctx_m4.memory_summary.timeline.map((timeline) => ({
          time: timeline.time,
          summary: timeline.summary,
          calcium_level: timeline.calcium_level,
        })),
        total: ctx_m4.memory_summary.timeline.length,
        family: ctx_m4.family_context?.length ?? 0,
      },
      m5: deriveM5Strategy(turn.decision),
      emotionalFlash: emotionalMemories.length > 0 && isDirectedEmotion(turn.message),
      triggeredMemoryId: emotionalMemories[0]?.record?.id ?? null,
      candidates,
      emotionMatchScore: postResponse.emotionMatchScore,
      sceneFitScore: postResponse.sceneFitScore,
      riskFlag: postResponse.riskFlag,
    }),
  };
}
