/**
 * post-process — 兼容后处理流水线
 *
 * 历史上这是从 chat.ts 提前拆出的脚手架文件，但主链路后来已迁移到
 * `post-response-stage.ts` 与 `relationship-stage.ts`。这里保留一个与当前
 * 公共接口一致的轻量兼容层，避免 `ts-nocheck` 继续掩盖漂移问题。
 */

import { extractRelations, storeRelations } from '../../app/knowledge/RelationshipExtractor.js';
import type { DNA, EntityGene } from '../../m1/types/dna.js';
import type { ScoredMemory } from '../../m2/types/index.js';
import type { M3Decision, Perception24D } from '../../m3/types/perception.js';
import type { ChatContext } from '../chat.js';

export interface PostProcessInput {
  ctx: ChatContext;
  dna: DNA;
  message: string;
  reply: string;
  decision: M3Decision;
  role: string;
  memories: ScoredMemory[];
  knowledgeBaseText: string;
  toneHint: string | null;
}

function isNamedPersonGene(gene: EntityGene): boolean {
  return gene.type === 'person' && gene.name !== '我';
}

function buildM6Signal(
  dna: DNA,
  perception: Perception24D,
  decision: M3Decision,
  reply: string,
): {
  dimension: string;
  direction: 'increase' | 'decrease';
  delta: number;
  e1_pleasure: number;
  i2_intimacy: number;
  c1_conflict: number;
  calcium: number;
  triggerEvent: string;
} | null {
  const dimension = dna.entity_genes
    .filter((gene) => gene.type !== 'self')
    .map((gene) => gene.name)
    .find((name) => Boolean(name))
    ?.substring(0, 30);

  if (!dimension) return null;

  const deltaMap = [0, 3, 8, 15] as const;

  return {
    dimension,
    direction: perception.pleasure > 0 ? 'increase' : 'decrease',
    delta: deltaMap[decision.enhanced.calcium_level] ?? 3,
    e1_pleasure: perception.pleasure,
    i2_intimacy: perception.intimacy,
    c1_conflict: Math.max(0, perception.aggression + (1 - perception.safety)),
    calcium: decision.enhanced.calcium_level,
    triggerEvent: reply.substring(0, 60),
  };
}

/**
 * 执行兼容后处理。
 *
 * 说明：
 * - 主对话链路不再调用这里；
 * - 这里保留与当前公共编排器一致的副作用语义，供旧导出方安全复用；
 * - 所有失败都被吞掉并记录 warning，保持“非阻塞后处理”特性。
 */
export async function executePostProcess(input: PostProcessInput): Promise<void> {
  const { ctx, dna, message, reply, decision } = input;
  const perception = decision.enhanced.perception;
  const calciumLevel = decision.enhanced.calcium_level;
  const calciumScore = decision.enhanced.calcium_score;

  try {
    const familyGraph = ctx.m4.getFamilyGraph();
    const now = new Date().toISOString();
    const personGenes = dna.entity_genes.filter(isNamedPersonGene);

    for (const personGene of personGenes) {
      const nextMentionCount = (familyGraph.getPersonProfile(personGene.name)?.mention_count ?? 0) + 1;
      await familyGraph.updatePersonProfile(personGene.name, {
        last_mentioned: now,
        mention_count: nextMentionCount,
      });
    }
  } catch (err) {
    console.warn('[PostProcess] 档案更新失败:', err);
  }

  try {
    const relations = extractRelations(message);
    if (relations.length > 0) {
      const sqlite = ctx.storage.getSQLite();
      const familyGraph = ctx.m4.getFamilyGraph();
      storeRelations(sqlite, relations, message, familyGraph);
    }
  } catch (err) {
    console.warn('[PostProcess] 关系提取失败:', err);
  }

  try {
    ctx.topicTracker.record(message);
  } catch (err) {
    console.warn('[PostProcess] 主题追踪失败:', err);
  }

  try {
    if (ctx.m6) {
      const signal = buildM6Signal(dna, perception, decision, reply);
      if (signal) await ctx.m6.processSignal(signal);
    }
  } catch (err) {
    console.warn('[PostProcess] M6反馈失败:', err);
  }

  try {
    if (ctx.m8 && calciumLevel >= 2) {
      await ctx.m8.write({
        sensory_anchor: message.substring(0, 30),
        perception,
        emotional_valence: decision.primary_emotion || '普通',
        narrative_tag: dna.locus_path || 'general',
        raw_input: message,
        calcium_at_event: calciumScore,
        write_source: 'async',
      });
    }
  } catch (err) {
    console.warn('[PostProcess] M8写入失败:', err);
  }

  try {
    if (ctx.m7 && calciumLevel >= 2) {
      const affectedTraits = dna.entity_genes
        .filter((gene) => gene.type !== 'self')
        .map((gene) => gene.name)
        .filter((name) => Boolean(name))
        .slice(0, 3);

      ctx.m7.addDream({
        source: 'chat_post_process',
        content: `${message}\n${reply}`.substring(0, 200),
        affected_traits: affectedTraits,
        related_memory_id: dna.branch_id,
      });
    }
  } catch (err) {
    console.warn('[PostProcess] M7梦境触发失败:', err);
  }
}
