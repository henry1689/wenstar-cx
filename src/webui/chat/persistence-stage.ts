import type { ConversationTurn } from '../../m5/types/index.js';
import type { M3Decision } from '../../m3/types/perception.js';

type PersistenceStageContext = {
  conversationHistory: ConversationTurn[];
  saveConversationHistory: () => void;
  conversationDB?: {
    insertConversation: (
      role: 'user' | 'assistant',
      content: string,
      meta: {
        seqPos: number;
        topic: string;
        entityNames?: string[];
        perception?: { pleasure: number; arousal: number; intimacy: number };
        calciumScore: number;
        dnaRootId?: string;
        isTest?: 0 | 1;
      },
    ) => void;
  };
  somaticMemory?: {
    record: (text: string) => unknown;
  };
  testMode?: boolean;
};

export interface DialogGroupState {
  id: string;
  topic: string;
  locusPath: string;
  rounds: Array<{ q: string; a: string; seqPos: number; time: number }>;
  perceptions: Record<string, number>[];
  maxCalcium: number;
  maxCalciumRound: number;
  entities: string[];
  startTime: number;
}

type PersistenceDNA = {
  dna_root_id?: string;
  locus_path?: string;
  entity_genes: Array<{ name?: string; type?: string }>;
};

type PersistenceDecision = M3Decision;

type PersistencePerception = {
  pleasure: number;
  arousal: number;
  intimacy: number;
};

export interface PersistenceStageInput<TContext extends PersistenceStageContext = PersistenceStageContext> {
  message: string;
  reply: string;
  ctx: TContext;
  dna: PersistenceDNA;
  decision: PersistenceDecision;
  perception: PersistencePerception;
  seqPos: number;
  isTopicShift: boolean;
  dialogGroup: DialogGroupState | null;
  flushDialogGroup: (
    ctx: TContext,
    dg: DialogGroupState,
    dna: PersistenceDNA,
    decision: PersistenceDecision,
  ) => Promise<void>;
}

export interface PersistenceStageOutput {
  dialogGroup: DialogGroupState | null;
  topic: string;
  timestamp: string;
}

const TOPIC_KEYWORDS: Record<string, RegExp> = {
  '健身': /健[身康]|运动|跑步|深蹲|健身|增肌|减脂/,
  '工作': /工作|项目|代码|开发|调试|bug|加班|会议|客户|方案/,
  '情感': /想|爱|思念|难过|开心|快乐|委屈|焦虑|压力|累/,
  '家庭': /妈|爸|家|家人|父母|亲戚|姐姐|妹妹/,
  '亲密': /操|干|日|插|高潮|抱|吻|摸|亲热/,
  '知识': /知识库|看过|知道|记得|查|找资料/,
  '健康': /生病|感冒|失眠|睡|药|医院|体检/,
};

function classifyTopic(message: string): string {
  for (const [topic, pattern] of Object.entries(TOPIC_KEYWORDS)) {
    if (pattern.test(message)) return topic;
  }
  return '';
}

export function persistConversationStage<TContext extends PersistenceStageContext>(input: PersistenceStageInput<TContext>): PersistenceStageOutput {
  const {
    message,
    reply,
    ctx,
    dna,
    decision,
    perception: p,
    seqPos,
    isTopicShift,
    flushDialogGroup,
  } = input;
  let dialogGroup = input.dialogGroup;

  const locusPath = dna.locus_path || 'general';
  const locusChanged = !!(
    dialogGroup
    && locusPath !== dialogGroup.locusPath
    && locusPath.split('.')[1] !== dialogGroup.locusPath?.split('.')[1]
  );
  const shouldCloseGroup = !!(
    dialogGroup
    && (
      locusChanged
      || isTopicShift
      || dialogGroup.rounds.length >= 10
      || (Date.now() - dialogGroup.startTime) > 30 * 60 * 1000
    )
  );

  if (shouldCloseGroup && dialogGroup) {
    const oldGroup = dialogGroup;
    dialogGroup = null;
    flushDialogGroup(ctx, oldGroup, dna, decision).catch(() => {});
  }

  if (!dialogGroup) {
    dialogGroup = {
      id: (dna.dna_root_id || 'unknown') + '_DG_' + String(seqPos).padStart(3, '0'),
      topic: locusPath,
      locusPath,
      rounds: [],
      perceptions: [],
      maxCalcium: 0,
      maxCalciumRound: 0,
      entities: [],
      startTime: Date.now(),
    };
  }

  dialogGroup.rounds.push({ q: message, a: reply, seqPos, time: Date.now() });
  dialogGroup.perceptions.push({ ...p });
  if (decision.enhanced.calcium_score > dialogGroup.maxCalcium) {
    dialogGroup.maxCalcium = decision.enhanced.calcium_score;
    dialogGroup.maxCalciumRound = dialogGroup.rounds.length - 1;
  }
  for (const gene of dna.entity_genes) {
    if (gene.name && gene.name !== '我' && !dialogGroup.entities.includes(gene.name)) {
      dialogGroup.entities.push(gene.name);
    }
  }

  const timestamp = new Date().toISOString();
  const topic = classifyTopic(message);

  const userTurn: ConversationTurn & { timestamp: string; topic: string } = {
    role: 'user',
    content: message,
    timestamp,
    topic,
  };
  ctx.conversationHistory.push(userTurn);
  ctx.saveConversationHistory();
  if (ctx.conversationHistory.length > 500) {
    ctx.conversationHistory.splice(0, ctx.conversationHistory.length - 500);
  }

  try {
    ctx.conversationDB?.insertConversation('user', message, {
      seqPos,
      topic,
      entityNames: dna.entity_genes
        .filter((gene) => gene.type !== 'self' && !!gene.name)
        .map((gene) => gene.name as string),
      perception: { pleasure: p.pleasure, arousal: p.arousal, intimacy: p.intimacy },
      calciumScore: decision.enhanced.calcium_score,
      dnaRootId: dna.dna_root_id,
      isTest: ctx.testMode ? 1 : 0,
    });
  } catch {}

  try {
    ctx.conversationDB?.insertConversation('assistant', reply, {
      seqPos: seqPos + 1,
      topic,
      calciumScore: decision.enhanced.calcium_score,
      dnaRootId: dna.dna_root_id,
    });
  } catch {}

  const assistantTurn: ConversationTurn & { timestamp: string; topic: string } = {
    role: 'assistant',
    content: reply,
    timestamp,
    topic,
  };
  ctx.conversationHistory.push(assistantTurn);
  ctx.saveConversationHistory();

  try {
    ctx.somaticMemory?.record(message);
  } catch (err) {
    console.warn('[Somatic] 记录失败:', err);
  }

  return { dialogGroup, topic, timestamp };
}
