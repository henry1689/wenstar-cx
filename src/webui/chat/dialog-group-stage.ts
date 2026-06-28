import type { M3Decision } from '../../m3/types/perception.js';
import type { ChatContext } from '../chat.js';
import type { DialogGroupState } from './persistence-stage.js';

type DialogGroupDNA = {
  dna_root_id?: string;
};

export function isValidDialogGroupPersonName(name: string): boolean {
  if (!name || name.length < 2 || name.length > 6) return false;
  const invalidPersonNames = new Set([
    '上班', '吃饭', '工作', '散步', '开会', '咖啡', '宠物', '小孩', '游戏',
    '小屄', '小逼', '平胸', '关上', '关系', '别喜欢', '别说别', '小小', '小长',
    '应用', '强调', '时代', '时光', '那个深', '那次', '解自己', '解女子', '解剖学',
    '累', '老是', '老板', '满足', '亲戚', '同事', '李四', '张三', '钟师',
    '王建国', '周总开', '喜欢', '爱', '结婚', '运动', '跑步', '游泳', '健身',
    '手机', '电脑', '电视', '电影', '音乐', '阅读', '学习', '考试', '成绩',
    '回家', '出门', '睡觉', '起床', '洗澡', '刷牙', '洗脸', '衣服', '鞋子',
    '今天', '明天', '昨天', '上午', '下午', '晚上', '中午', '早上', '现在',
    '这个', '那个', '什么', '怎么', '为什么', '因为', '所以', '如果', '然后',
    '可以', '应该', '能够', '需要', '知道', '觉得', '认为', '希望', '相信',
  ]);
  if (invalidPersonNames.has(name)) return false;
  if (/^[a-zA-Z0-9_]+$/.test(name)) return false;
  return true;
}

export async function flushDialogGroupStage(
  ctx: ChatContext,
  dg: DialogGroupState,
  dna: DialogGroupDNA,
  decision: M3Decision,
): Promise<void> {
  try {
    const sql = ctx.storage.getSQLite();
    if (!sql || typeof sql.writeRaw !== 'function') return;

    const combined = dg.rounds.map((round, index) =>
      '【第' + (index + 1) + '轮】\n用户: ' + round.q + '\n玉瑶: ' + round.a,
    ).join('\n\n');
    const now = new Date().toISOString();

    let anchorIdx = dg.maxCalciumRound;
    if (anchorIdx === 0 || dg.rounds.length <= 1) {
      for (let i = dg.rounds.length - 1; i >= 0; i--) {
        const text = dg.rounds[i].q + dg.rounds[i].a;
        if (/答应|保证|承诺|记住|一定|下次|约好|记得|重要|关键/.test(text)) {
          anchorIdx = i;
          break;
        }
      }
    }

    const anchorText = '【核心】\n用户: ' + dg.rounds[anchorIdx].q + '\n玉瑶: ' + dg.rounds[anchorIdx].a;
    const anchorCalcium = Math.min(dg.maxCalcium * 1.2, 4.5);
    const peakP = dg.perceptions[dg.maxCalciumRound] || dg.perceptions[0] || {};
    const perceptionVector = JSON.stringify([
      peakP.pleasure || 0, peakP.arousal || 0, peakP.dominance || 0, peakP.aggression || 0,
      peakP.sincerity || 0, peakP.humor || 0, peakP.factual || 0, peakP.logical || 0,
      peakP.certainty || 0, peakP.abstract || 0, peakP.temporal_focus || 0, peakP.self_ref || 0,
      peakP.intimacy || 0, peakP.power_diff || 0, peakP.dependency || 0, peakP.moral_judgment || 0,
      peakP.etiquette || 0, peakP.belonging || 0, peakP.sexual_attraction || 0, peakP.sensory_craving || 0,
      peakP.energy_merge || 0, peakP.possessiveness || 0, peakP.ecstasy || 0, peakP.safety || 0.5,
    ]);

    const anchorId = dg.id + '_ANCHOR';
    sql.writeRaw(
      'INSERT OR IGNORE INTO memories (id, seq_pos, created_at, perception_json, calcium_score, calcium_level, locus_path, leaf_zone, raw_input, effective_strength, strength_updated_at, primary_emotion, dialog_group_id, round_count, topic_label, anchor_score) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      anchorId,
      -(dg.rounds.length + 100),
      now,
      perceptionVector,
      anchorCalcium,
      Math.min(Math.floor(anchorCalcium * 2), 3),
      dg.locusPath || 'general',
      'language_semantic_zone',
      anchorText,
      0.5 + anchorCalcium * 0.3,
      now,
      decision.primary_emotion || '对话',
      dg.id,
      dg.rounds.length,
      dg.topic,
      anchorCalcium,
    );

    for (let i = 0; i < dg.rounds.length; i++) {
      if (i === anchorIdx) continue;
      const round = dg.rounds[i];
      const chunkText = '【第' + (i + 1) + '轮】\n用户: ' + round.q + '\n玉瑶: ' + round.a;
      const chunkId = dg.id + '_CHUNK_' + String(i).padStart(3, '0');
      sql.writeRaw(
        'INSERT OR IGNORE INTO memories (id, seq_pos, created_at, perception_json, calcium_score, calcium_level, locus_path, leaf_zone, raw_input, effective_strength, strength_updated_at, primary_emotion, dialog_group_id, round_count, topic_label) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        chunkId,
        -dg.rounds.length - i,
        now,
        perceptionVector,
        dg.maxCalcium * 0.7,
        Math.min(Math.floor(dg.maxCalcium * 2), 3),
        dg.locusPath || 'general',
        'language_semantic_zone',
        chunkText,
        0.3 + dg.maxCalcium * 0.2,
        now,
        decision.primary_emotion || '对话',
        dg.id,
        dg.rounds.length,
        dg.topic,
      );
    }

    const emotions = dg.perceptions.slice(0, 5).map((perception) => {
      if (perception.intimacy > 0.4) return '亲密';
      if (perception.pleasure > 0.3) return '愉快';
      if (perception.pleasure < -0.2) return '低落';
      return '中性';
    });
    const uniqueEmotions = [...new Set(emotions)].slice(0, 3).join('→');
    console.log('[DG] 闭组: ' + dg.id + ' (' + dg.rounds.length + '轮, 锚点轮#' + anchorIdx + ', 情感:' + uniqueEmotions + ')');

    if (anchorCalcium >= 4.5) {
      const bdId = dg.id + '_BD';
      const title = '共同回忆·' + ((dg.topic || '').split('.').pop() || '对话');
      sql.writeRaw(
        'INSERT OR IGNORE INTO black_diamond (id, summary, emotion_tag, emotion_vector, created_at, updated_at) VALUES (?,?,?,?,?,?)',
        bdId,
        '【' + title + '】' + combined.substring(0, 180),
        'shared_memory',
        perceptionVector,
        now,
        now,
      );
      console.log('[DG] 黑钻共同回忆: ' + title);
    }

    if (ctx.m4 && dg.entities.length > 0) {
      try {
        const familyGraph = ctx.m4.getFamilyGraph();
        if (familyGraph) {
          for (const name of dg.entities) {
            if (isValidDialogGroupPersonName(name)) {
              familyGraph.integrateSocialRelation(name, 'acquaintance_of', '').catch(() => {});
            }
            familyGraph.extractProfileFromText(name, combined).catch(() => {});
          }
        }
      } catch {}
    }

    try {
      const convDB = ctx.conversationDB;
      const dnaRootId = dna.dna_root_id;
      if (convDB && dg.rounds.length > 0 && dnaRootId) {
        const firstSeq = -(dg.rounds.length + 100);
        const lastSeq = -dg.rounds.length;
        convDB.writeRaw(
          "UPDATE conversations SET dialog_group_id = ?, dialog_round = CASE WHEN role='user' THEN seq_pos - ? + 1 ELSE seq_pos - ? + 1 END WHERE seq_pos BETWEEN ? AND ? AND dna_root_id = ? AND dialog_group_id IS NULL",
          [dg.id, lastSeq, lastSeq, lastSeq, firstSeq, dnaRootId],
        );
        console.log('[三段回填] 对话组 ' + dg.id + ' 已回填 ' + dg.rounds.length + ' 轮');
      }
    } catch (err) {
      console.warn('[三段回填] 失败:', err);
    }
  } catch (err) {
    console.warn('[DG] 写入失败:', err);
  }
}
