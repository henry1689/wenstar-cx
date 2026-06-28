import { bionic } from '../../adapter/bionic-adapter.js';
import type { VadSpectrum } from '../../adapter/bionic-adapter.js';
import { ToolRegistry } from '../../app/task-agent/ToolRegistry.js';
import { ingestFromConversation } from '../../app/ingestion/ConversationIngestionService.js';
import { INGESTION_GUARD } from '../../config/ingestion-guard.js';
import type { Perception24D } from '../../m3/types/perception.js';

type PostResponseStageContext = {
  storage: {
    updateVadSpectrum: (branchId: string, vadSpectrum: VadSpectrum | null) => void;
    getSQLite: () => {
      queryAll: (sql: string, params?: unknown[]) => Array<{ id: string } | MemoryPromotionRow>;
      writeRaw: (sql: string, ...params: unknown[]) => void;
    };
  };
  m6?: {
    getTraits: () => unknown;
    applyConfirmed: (dimension: string, direction: 'increase' | 'decrease', delta: number) => unknown;
    processSignal: (signal: {
      dimension: string;
      direction: 'increase' | 'decrease';
      delta: number;
      e1_pleasure: number;
      i2_intimacy: number;
      c1_conflict: number;
      calcium: number;
      triggerEvent: string;
    }) => Promise<unknown>;
  };
  m8?: {
    write: (params: {
      sensory_anchor: string;
      perception: Perception24D;
      emotional_valence: string;
      narrative_tag: string;
      raw_input: string;
      calcium_at_event: number;
      write_source: 'emergency';
    }) => Promise<{ ritual_phrase?: string }>;
  };
  knowledgeBase: {
    search: (query: string, limit: number) => Promise<Array<{ title?: string }>>;
  };
};

type PostResponseDNA = {
  branch_id: string;
  locus_path?: string;
  scene_tags?: string[];
  entity_genes: Array<{ name?: string; type?: string }>;
};

type PostResponseDecision = {
  primary_emotion?: string;
  enhanced: {
    calcium_level: number;
    calcium_score: number;
  };
};

type MemoryPromotionRow = {
  id: string;
  raw_input?: string | null;
  primary_emotion?: string | null;
  emotion_vector?: string | null;
  dna_root_id?: string | null;
  calcium_score: number;
};

type TaskQueueLike = {
  enqueue: (fn: () => Promise<void>) => Promise<unknown>;
} | null;

export interface PostResponseStageInput {
  message: string;
  reply: string;
  ctx: PostResponseStageContext;
  dna: PostResponseDNA;
  perception: Perception24D;
  decision: PostResponseDecision;
  taskQueue: TaskQueueLike;
}

export interface PostResponseStageOutput {
  vadSpectrum: VadSpectrum | null;
  emotionMatchScore: number;
  sceneFitScore: number;
  riskFlag?: string;
}

function computeResponseScores(reply: string, dna: PostResponseDNA, decision: PostResponseDecision): Pick<PostResponseStageOutput, 'emotionMatchScore' | 'sceneFitScore' | 'riskFlag'> {
  let emotionMatchScore = 50;
  let sceneFitScore = 50;

  try {
    if (reply && reply.length > 5) {
      const replyLower = reply.toLowerCase();
      if (decision.primary_emotion) {
        const emoKeywords = {
          '思念': ['想', '念', '回', '见', '梦'],
          '焦虑': ['担心', '别急', '没事', '放心', '慢慢'],
          '疲惫': ['累', '休息', '歇', '放松', '辛苦'],
          '委屈': ['委屈', '难受', '心疼', '抱', '懂'],
          '愤怒': ['气', '消消气', '别气', '理解'],
          '快乐': ['开心', '高兴', '好', '棒'],
          '爱意': ['爱', '喜欢', '想', '宝贝', '亲'],
        } as Record<string, string[]>;
        const keywords = emoKeywords[decision.primary_emotion];
        if (keywords) {
          const hits = keywords.filter((keyword) => replyLower.includes(keyword)).length;
          emotionMatchScore = Math.min(50 + hits * 12, 100);
        }
      }
      if (reply.length > 30 && reply.length < 800) emotionMatchScore += 10;
    }

    const tags = dna.scene_tags || [];
    if (tags.length > 0) {
      const replyLower = reply.toLowerCase();
      const matchCount = tags.filter((tag) => replyLower.includes(tag)).length;
      sceneFitScore = Math.round(50 + (matchCount / tags.length) * 50);
    }
  } catch {}

  let riskFlag: string | undefined;
  if (emotionMatchScore < 40 && sceneFitScore < 40) riskFlag = 'low_fusion';
  else if (emotionMatchScore < 40) riskFlag = 'low_emotion_match';
  else if (sceneFitScore < 40) riskFlag = 'scene_mismatch';

  return { emotionMatchScore, sceneFitScore, riskFlag };
}

function scheduleSecretaryTools(message: string): void {
  try {
    const secretaryKws = /提醒|记住|记下来|别忘了|到时[候]?|帮我记|记得提醒|日程|安排|预约|会议|笔记|记录|写下来|记一下/;
    if (!secretaryKws.test(message)) return;

    (async () => {
      try {
        let timeStr = '';
        const hourMatch = message.match(/(\d{1,2})[点时]/);
        if (hourMatch) {
          const targetClock = new Date();
          if (/明天/.test(message)) targetClock.setDate(targetClock.getDate() + 1);
          else if (/后天/.test(message)) targetClock.setDate(targetClock.getDate() + 2);
          targetClock.setHours(parseInt(hourMatch[1]), 0, 0, 0);
          timeStr = targetClock.toISOString();
        } else {
          timeStr = new Date(Date.now() + 3600000).toISOString();
        }

        if (/提醒|记住|记下来|别忘了|到时[候]?|帮我记|记得提醒|叫我/.test(message)) {
          const text = message.replace(/提醒.*?(我|你)/, '').replace(/帮我|给我|记|下来|别忘了|到时间/g, '').trim() || message.substring(0, 60);
          const result = await ToolRegistry.execute('reminder', 'set', { text, time: timeStr });
          console.log('[Secretary] ' + result);
        }
        if (/日程|安排|预约|会议/.test(message)) {
          const title = message.replace(/帮我|安排|一下|日程|预约/g, '').trim() || message.substring(0, 30);
          await ToolRegistry.execute('calendar', 'add', { title, time: timeStr, duration: 60 });
        }
        if (/笔记|记录|写下来|记一下/.test(message)) {
          const content = message.replace(/帮我|记|笔记|写下来|记录|记一下/g, '').trim() || message.substring(0, 100);
          await ToolRegistry.execute('note', 'add', { title: '备忘', content });
        }
      } catch (err) {
        console.warn('[Secretary] 工具执行失败:', err);
      }
    })().catch(() => {});
  } catch (err) {
    console.warn('[Secretary] 检查失败:', err);
  }
}

export async function runPostResponseStage(input: PostResponseStageInput): Promise<PostResponseStageOutput> {
  const { message, reply, ctx, dna, perception: p, decision, taskQueue } = input;

  try {
    if (ctx.m6) {
      const posSignals = ['真温柔', '贴心', '懂我', '可爱', '真好', '喜欢你这样', '舒服', '棒', '厉害', '满意'];
      const negSignals = ['生硬', '冷淡', '啰嗦', '不对', '别这样', '不好', '差', '太机械', '死板', '不像你'];
      const userMsg = message.toLowerCase();
      for (const signal of posSignals) {
        if (userMsg.includes(signal)) {
          const currentDim = ctx.m6.getTraits() ? 'agreeableness' : 'extraversion';
          ctx.m6.applyConfirmed(currentDim, 'increase', 2);
          console.log('[Feedback] 用户正向反馈:', signal);
          break;
        }
      }
      for (const signal of negSignals) {
        if (userMsg.includes(signal)) {
          ctx.m6.applyConfirmed('agreeableness', 'decrease', 1);
          console.log('[Feedback] 用户负向反馈:', signal);
          break;
        }
      }
    }
  } catch (err) {
    console.warn('[Feedback] 检测失败:', err);
  }

  try {
    if (ctx.m6) {
      const dimensions = dna.entity_genes.filter((gene) => gene.type !== 'self').map((gene) => gene.name).filter(Boolean) as string[];
      const dim = dimensions[0]?.substring(0, 30);
      if (dim) {
        const deltaMap = [0, 3, 8, 15];
        await ctx.m6.processSignal({
          dimension: dim,
          direction: p.pleasure > 0 ? 'increase' : 'decrease',
          delta: deltaMap[decision.enhanced.calcium_level] ?? 3,
          e1_pleasure: p.pleasure,
          i2_intimacy: p.intimacy,
          c1_conflict: Math.max(0, p.aggression + (1 - p.safety)),
          calcium: decision.enhanced.calcium_level,
          triggerEvent: message.substring(0, 40),
        });
      }

      if (ctx.m8 && decision.enhanced.calcium_level >= 3) {
        try {
          const m8Result = await ctx.m8.write({
            sensory_anchor: message.substring(0, 30),
            perception: p,
            emotional_valence: decision.primary_emotion || '强烈',
            narrative_tag: dna.locus_path || 'general',
            raw_input: message,
            calcium_at_event: decision.enhanced.calcium_score,
            write_source: 'emergency',
          });
          if (m8Result.ritual_phrase) {
            console.log('[M8] 锚定话术:', m8Result.ritual_phrase);
          }
        } catch (err) {
          console.warn('[M8] 情感共鸣巩固失败:', err);
        }
      }
    }
  } catch (err) {
    console.warn('[M6Evol] 失败:', err);
  }

  let vadSpectrum: VadSpectrum | null = null;
  if (taskQueue) {
    taskQueue.enqueue(async () => {
      try {
        const vs = await bionic.composeEmotion(message);
        if (!vs) return;
        vadSpectrum = vs;
        await bionic.storeSongSheet({
          topic: message.substring(0, 50),
          turns: [
            { role: 'user', content: message },
            { role: 'assistant', content: reply },
          ],
          emotion24d: p,
          vad: vs,
          userId: 'default_user',
        });
        console.log('[BionicStore] 歌单已存入（含VAD谱曲）');
        try {
          ctx.storage.updateVadSpectrum(dna.branch_id, vs);
        } catch (err) {
          console.warn('[BionicStore] 本地VAD同步失败:', err);
        }
      } catch (err) {
        console.warn('[BionicStore] 存储失败:', err);
      }
    }).catch(() => {});
  } else {
    (async () => {
      try {
        vadSpectrum = await bionic.composeEmotion(message);
        await bionic.storeSongSheet({
          topic: message.substring(0, 50),
          turns: [
            { role: 'user', content: message },
            { role: 'assistant', content: reply },
          ],
          emotion24d: p,
          vad: vadSpectrum,
          userId: 'default_user',
        });
        if (vadSpectrum) console.log('[BionicStore] 歌单已存入（含VAD谱曲）');
        else console.log('[BionicStore] 歌单已存入（纯歌词，待谱曲）');
        try {
          ctx.storage.updateVadSpectrum(dna.branch_id, vadSpectrum);
        } catch (err) {
          console.warn('[BionicStore] 本地VAD同步失败:', err);
        }
      } catch (err) {
        console.warn('[BionicStore] 存储失败:', err);
      }
    })();
  }

  try {
    const sql = ctx.storage.getSQLite();
    if (sql && typeof sql.queryAll === 'function') {
      const eligible = sql.queryAll(
        'SELECT id FROM memories WHERE (calcium_score >= 4.5 OR COALESCE(recall_count, 0) >= 5) AND (promoted_to_diamond IS NULL OR promoted_to_diamond = 0) LIMIT 3',
      );
      for (const row of eligible) {
        const memories = sql.queryAll('SELECT id, raw_input, primary_emotion, emotion_vector, dna_root_id, calcium_score FROM memories WHERE id = ?', [row.id]) as MemoryPromotionRow[];
        if (memories.length > 0) {
          const memory = memories[0];
          const reason = memory.calcium_score >= 4.5 ? '原生钙化≥4.5' : '召回≥5次';
          sql.writeRaw(
            'INSERT OR IGNORE INTO black_diamond (id, summary, emotion_tag, emotion_vector, dna_root_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            (memory.dna_root_id || memory.id) + '_BD',
            (memory.raw_input || '').substring(0, 200),
            memory.primary_emotion || '强烈',
            memory.emotion_vector || null,
            memory.dna_root_id || null,
            new Date().toISOString(),
            new Date().toISOString(),
          );
          sql.writeRaw('UPDATE memories SET promoted_to_diamond = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), memory.id]);
          console.log('[Promotion] 金库→黑钻(双轨): ' + (memory.raw_input || '').substring(0, 40) + ' (' + reason + ')');
        }
      }
      if (eligible.length > 0) console.log('[Promotion] 双轨晋升: ' + eligible.length + ' 条');
    }
  } catch (err) {
    console.warn('[Promotion] 双轨晋升失败:', err);
  }

  (async () => {
    try {
      const kbWords = message.match(/[一-龥]{2,4}/g) || [];
      if (kbWords.length >= 2 && ctx.knowledgeBase) {
        const kbHits = await ctx.knowledgeBase.search(kbWords.slice(0, 2).join(' '), 2);
        if (kbHits.length > 0 && kbHits[0].title) {
          console.log('[KnowledgeAuto] 关联知识: ' + kbHits[0].title.slice(0, 30));
        }
      }
    } catch {}
  })();

  scheduleSecretaryTools(message);

  const thresholds = INGESTION_GUARD.perceptionThresholds;
  const keywordRe = new RegExp(INGESTION_GUARD.intimateKeywords.join('|'));
  const isIntimateByContext =
    (p.intimacy ?? 0) > thresholds.intimacy
    || (p.sexual_attraction ?? 0) > thresholds.sexualAttraction
    || (p.sensory_craving ?? 0) > thresholds.sensoryCraving;
  const isIntimateByKeyword = keywordRe.test(message);
  const inWhitelist = INGESTION_GUARD.whitelistTerms.some((term: string) => message.includes(term));
  const isIntimateMsg = isIntimateByKeyword && !inWhitelist;
  if (!isIntimateMsg && !isIntimateByContext && message.length > 4 && taskQueue) {
    taskQueue.enqueue(async () => {
      try {
        await ingestFromConversation(
          message,
          ctx.knowledgeBase,
          dna.scene_tags,
          { pleasure: p.pleasure, arousal: p.arousal, intimacy: p.intimacy },
          dna.branch_id,
        );
      } catch (err) {
        console.warn('[Ingestion] 异步入库失败:', err);
      }
    }).catch(() => {});
  }

  return {
    vadSpectrum,
    ...computeResponseScores(reply, dna, decision),
  };
}
