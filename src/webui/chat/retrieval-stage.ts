import type { BionicSearchResult } from '../../adapter/bionic-adapter.js';
import type { MemoryGateOutput } from '../../app/conversation/MemoryGate.js';
import { decompose, mergeDecomposedResults } from '../../m4/QueryDecomposer.js';
import { rerank } from '../../m4/Reranker.js';
import type { Perception24D } from '../../m3/types/perception.js';
import type { EmotionalMemoryRecord, ScoredMemory, SimilarityMode } from '../../m2/types/index.js';
import type { ConversationTurn } from '../../m5/types/index.js';
import {
  fetchBionicMemories,
  getVadToneHint,
  isVadAvailable,
  pushToVadCache,
  setVadUnavailable,
} from './retrieval.js';
import type { ChatContext } from '../chat.js';

type RetrievalDNA = {
  branch_id: string;
  scene_tags?: string[];
  entity_genes: RetrievalEntityGene[];
};

type RetrievalPerception = Perception24D;
type RetrievalEntityGene = { name?: string; type?: string };
type RelatedEntityHop = { name: string; relation: string; strength: number; hop?: number };
type BlackDiamondRow = { id: string; summary: string; emotion_tag?: string; tags?: string; emotion_vector?: string };
type FtsRowId = { rowid: number };
type KnowledgeWeightedResult = {
  id: string;
  title: string;
  content: string;
  matchScore: number;
  breakdown: { scene: number; emotion: number; text: number };
};

export interface RetrievalStageInput {
  message: string;
  ctx: ChatContext;
  dna: RetrievalDNA;
  perception: RetrievalPerception;
}

export interface RetrievalStageOutput {
  memoryFragments: string[];
  enrichedHistory: ConversationTurn[];
  emotionalMemories: ScoredMemory[];
  knowledgeBaseText: string;
  memoryGate: MemoryGateOutput;
  memoryGateFillerUsed: boolean;
  hasPersonEntity: boolean;
  hasContinuationMarkers: boolean;
  isTopicShift: boolean;
  isCasualChat: boolean;
  clueReply: string | null;
  bionicMemories: BionicSearchResult[];
}

const _bdVecCache = new Map<string, Array<{ row: BlackDiamondRow; score: number }>>();

export async function runRetrievalStage(input: RetrievalStageInput): Promise<RetrievalStageOutput> {
  const { message, ctx, dna, perception: p } = input;
  const memoryFragments: string[] = [];
  const enrichedHistory = ctx.conversationHistory.slice(-20);
  let emotionalMemories: ScoredMemory[] = [];
  let knowledgeBaseText = '';
  let clueReply: string | null = null;

  const recentContext = ctx.conversationHistory.slice(-3).map(t => t.content).join('').slice(-200);
  const isFollowUp = /[那这]个|然后|还有|后来|可是|但是|而且|再|又|还|呢|吧|吗/.test(message) && message.length < 30;
  const hasNewEntity = dna.entity_genes.some(g => g.name && !recentContext.includes(g.name));
  const hasPersonEntity = dna.entity_genes.some((g) => g.type === 'person' && g.name !== '我' && !!g.name && g.name.length > 1);
  const hasContinuationMarkers = /嗯|对|好|行|是|是的|没错|就是|[那这]样/.test(message) && message.length < 20;
  const isCasualChat = /^(在干嘛|忙什么|吃了吗|睡了|晚安|早安|早上好|晚上好|刚起来|下班|到家|今天天气|好开心|好难过|好累|心情|感觉|今天.*不错|今天.*好|嗯|好|行|对|是|好的|知道了|没事|算了|哈哈|嘿嘿|哎|唉)$/i.test(message.trim())
    || (message.length < 10 && /今天|天气|吃|睡|累|困|忙|下班|到家|早安|晚安/.test(message));
  const memoryGate: MemoryGateOutput = { mode: 'casual', needsMemorySearch: false, needsKnowledgeSearch: false, fillerPhrase: '', hallucinationGuard: '', strictMode: false };
  const memoryGateFillerUsed = false;
  const isTopicShift = hasNewEntity || isFollowUp || (!isFollowUp && !hasContinuationMarkers && !isCasualChat);
  const isLimitedRetrieval = isFollowUp && !hasNewEntity;
  let bionicMemories: BionicSearchResult[] = [];

  const _tmMatch = message.match(/(昨天|前天|上周|上个月|前几天|最近|刚才)/);
  if (_tmMatch && (message.indexOf('说') >= 0 || message.indexOf('聊') >= 0 || message.indexOf('提') >= 0)) {
    try {
      const _tmNow = new Date();
      const _tmStart = new Date();
      const _tmEnd = new Date();
      const _tmUnit = _tmMatch[1];
      if (_tmUnit === '昨天') _tmStart.setDate(_tmNow.getDate() - 1);
      else if (_tmUnit === '前天') { _tmStart.setDate(_tmNow.getDate() - 2); _tmEnd.setDate(_tmNow.getDate() - 1); }
      else if (_tmUnit === '上周') _tmStart.setDate(_tmNow.getDate() - 7);
      else if (_tmUnit === '上个月') _tmStart.setMonth(_tmNow.getMonth() - 1);
      else if (_tmUnit === '前几天') _tmStart.setDate(_tmNow.getDate() - 3);
      else if (_tmUnit === '刚才') _tmStart.setHours(_tmNow.getHours() - 1);
      const _tmRows = ctx.conversationDB?.findByTimeRange(_tmStart.toISOString(), _tmEnd.toISOString(), 8);
      if (_tmRows && _tmRows.length > 0) {
        const _tmTexts = _tmRows.map(function(r) { return r.content; }).filter(Boolean).join(' | ').substring(0, 300);
        memoryFragments.push('【时间检索】' + _tmUnit + '的对话：' + _tmTexts);
        console.log('[TimeNav] ' + _tmUnit + ' 检索到 ' + _tmRows.length + ' 条');
      }
    } catch (err) {
      console.warn('[TimeNav] 检索失败:', err);
    }
  }

  try {
    if (isTopicShift) {
      const currentEntityNames = dna.entity_genes.map(g => g.name).filter(Boolean) as string[];
      if (isLimitedRetrieval) {
        const limMode: SimilarityMode = p.intimacy > 0.4 ? 'intimacy_search' : 'balanced';
        let limMemories = ctx.storage.findByEmotionalSimilarity({
          current_perception: p,
          similarity_mode: limMode,
          entities: currentEntityNames,
          limit: 3,
        });
        limMemories = rerank(limMemories, message);
        emotionalMemories = limMemories.filter((memory) =>
          (memory.scores.emotional > 0.65 || memory.composite > 0.35)
          && memory.record.id !== dna.branch_id
          && (memory.record.effective_strength || 0) >= 0.2
          && (memory.record.calcium_level || 0) >= 1
        ).slice(0, 2);
        if (emotionalMemories.length > 0) {
          memoryFragments.push('【用户曾提到】"' + emotionalMemories[0].record.raw_input?.substring(0, 60) + '"');
        }
      } else {
        let relatedEntities: Array<{ name: string; relation: string; strength: number }> = [];
        if (currentEntityNames.length > 0) {
          const hop1 = ctx.storage.findRelatedEntitiesN(currentEntityNames, 1, 0.3) || [];
          relatedEntities = hop1.length < 3 ? [...hop1, ...(ctx.storage.findRelatedEntitiesN(currentEntityNames, 2, 0.3) || [])] : hop1;
          try {
            const _fg = ctx.m4?.getFamilyGraph();
            if (_fg) {
              const _familyNames = _fg.getAllPersonNames();
              const _matchedPerson = currentEntityNames.find((n: string) => _familyNames.includes(n));
              if (_matchedPerson && _fg.getPersonProfile(_matchedPerson)?.relation_to_user) {
                relatedEntities.push({ name: _matchedPerson, relation: 'known_person', strength: 0.5 });
              }
            }
          } catch {}
        }

        const uniqueExpanded = [...new Set([...currentEntityNames, ...relatedEntities.map(r => r.name)])];
        const decomposed = decompose(message);
        const allQueryTexts = [message, ...decomposed.subQueries.filter((q: string) => q !== message)];
        const allResultSets: ScoredMemory[][] = [];
        const mode: SimilarityMode =
          p.pleasure < -0.2 ? 'mood_congruent' :
          p.intimacy > 0.4 ? 'intimacy_search' :
          p.arousal > 0.6 ? 'by_calcium' : 'balanced';

        for (const q of allQueryTexts) {
          let memories = ctx.storage.findByEmotionalSimilarity({
            current_perception: p,
            similarity_mode: mode,
            entities: uniqueExpanded,
            limit: 5,
          });
          memories = rerank(memories, q);
          const _hasPerson = dna.entity_genes.some((g) => g.type === 'person' && g.name !== '我');
          const _emoThreshold = _hasPerson ? 0.3 : 0.65;
          const _compThreshold = _hasPerson ? 0.2 : 0.35;
          const valid = memories.filter((memory) =>
            (memory.scores.emotional > _emoThreshold || memory.composite > _compThreshold) && memory.record.id !== dna.branch_id
          );
          if (valid.length > 0) allResultSets.push(valid);
        }

        emotionalMemories = mergeDecomposedResults(allResultSets, 3);
        if (relatedEntities.length > 0) {
          const relationMemories = ctx.storage.findMemoriesByEntityNames(relatedEntities.map((relation) => relation.name), 2);
          for (const rm of relationMemories) {
            if (!emotionalMemories.some((memory) => memory.record.id === rm.id) && rm.id !== dna.branch_id) {
              emotionalMemories.push({
                record: rm,
                scores: { emotional: 0.5, topic: 0, entity: 0.8, calcium: rm.calcium_score },
                composite: 0.5 * rm.effective_strength,
              });
            }
          }
        }
      }

      const recentHistoryRaw = enrichedHistory.slice(-4).map((turn) => turn.content).join('');
      let freshMemories = emotionalMemories.filter((memory) => !recentHistoryRaw.includes(memory.record.id));
      if (freshMemories.length < 2 && !hasContinuationMarkers) {
        const fallback = ctx.storage.findByEmotionalSimilarity({ current_perception: p, similarity_mode: 'balanced', limit: 2 });
        freshMemories = fallback.filter((memory) =>
          (memory.scores.emotional > 0.4 || memory.scores.calcium > 0.4) && memory.record.id !== dna.branch_id && !recentHistoryRaw.includes(memory.record.id)
        );
      }
      const finalMemories = freshMemories.length > 0 ? freshMemories : emotionalMemories.slice(0, 1);
      if (finalMemories.length > 0 && !hasContinuationMarkers) {
        const userSaid = finalMemories[0].record.raw_input.substring(0, 60);
        memoryFragments.push('【用户曾提到】"' + userSaid + '"——这是用户以前说的，不记得就说"不太记得了"');
      }
    }
  } catch (err) {
    console.warn('[EmotionContagion] 检索失败:', err);
  }

  try {
    if (isTopicShift && !hasContinuationMarkers && message.trim().length > 1) {
      const _sqlite = ctx.storage.getSQLite();
      if (_sqlite && typeof _sqlite.queryAll === 'function') {
        const _kw = message.replace(/[？！！。、，：；s]/g, '').trim();
        if (_kw.length > 1) {
          let _rows: BlackDiamondRow[] = [];
          if (typeof _sqlite.hasBlackDiamondFts === 'function' ? _sqlite.hasBlackDiamondFts() : true) {
            try {
              const _ftsR = _sqlite.queryAll('SELECT rowid FROM black_diamond_fts WHERE black_diamond_fts MATCH ? LIMIT 2', [_kw.replace(/[^\w一-鿿]/g, '')]) as FtsRowId[];
              if (_ftsR.length > 0) {
                const _ids = _ftsR.map((row) => row.rowid).join(',');
                _rows = _sqlite.queryAll('SELECT id, summary, emotion_tag, tags FROM black_diamond WHERE rowid IN (' + _ids + ') ORDER BY created_at DESC LIMIT 2') as BlackDiamondRow[];
              }
            } catch {}
          }
          if (_rows.length === 0) {
            _rows = _sqlite.queryAll(
              'SELECT id, summary, emotion_tag, tags FROM black_diamond WHERE summary LIKE ? OR tags LIKE ? ORDER BY created_at DESC LIMIT 2',
              ['%' + _kw + '%', '%' + _kw + '%']
            ) as BlackDiamondRow[];
          }
          for (const _r of _rows) {
            const _tag = _r.emotion_tag ? '【' + _r.emotion_tag + '】' : '';
            memoryFragments.push('【珍藏记忆】' + _tag + (_r.summary || '').substring(0, 120));
            try {
              _sqlite.writeRaw('UPDATE black_diamond SET recall_count = recall_count + 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), _r.id]);
            } catch {}
          }
          if (_rows.length > 0) console.log('[BlackDiamond] 命中 ' + _rows.length + ' 条珍藏记忆');

          if (_rows.length < 3) {
            try {
              const _cacheKey = '_bd_vec_' + (message.length > 50 ? message.substring(0, 20) : message.substring(0, 10));
              let scored: Array<{ row: BlackDiamondRow; score: number }> = [];
              if (_bdVecCache.has(_cacheKey)) scored = _bdVecCache.get(_cacheKey)!;
              else {
                const allDiamonds = _sqlite.queryAll('SELECT id, summary, emotion_tag, emotion_vector FROM black_diamond') as BlackDiamondRow[];
                const queryVec = [p.pleasure, p.arousal, p.dominance, p.aggression, p.sincerity, p.humor, p.factual, p.logical, p.certainty, p.abstract, p.temporal_focus, p.self_ref, p.intimacy, p.power_diff, p.dependency, p.moral_judgment, p.etiquette, p.belonging, p.sexual_attraction, p.sensory_craving, p.energy_merge, p.possessiveness, p.ecstasy, p.safety];
                for (const _d of allDiamonds) {
                  if (!_d.emotion_vector) continue;
                  try {
                    const dv = JSON.parse(_d.emotion_vector as string);
                    if (!dv || dv.length !== 24) continue;
                    let dot = 0, nq = 0, nd = 0;
                    for (let i = 0; i < 24; i++) { dot += queryVec[i] * dv[i]; nq += queryVec[i] ** 2; nd += dv[i] ** 2; }
                    const sim = dot / (Math.sqrt(nq) * Math.sqrt(nd) || 0.0001);
                    if (sim > 0.5) scored.push({ row: _d, score: sim });
                  } catch {}
                }
                scored.sort((a, b) => b.score - a.score);
                _bdVecCache.set(_cacheKey, scored);
                if (_bdVecCache.size > 100) {
                  const firstKey = _bdVecCache.keys().next().value;
                  if (firstKey) _bdVecCache.delete(firstKey);
                }
              }
              const vecResults = scored.slice(0, 3 - _rows.length);
              for (const _vr of vecResults) {
                const _tag = _vr.row.emotion_tag ? '【' + _vr.row.emotion_tag + '】' : '';
                const exists = _rows.some((_ex) => _ex.id === _vr.row.id);
                if (!exists && (_vr.row.summary || '')) {
                  memoryFragments.push('【珍藏记忆】' + _tag + (_vr.row.summary || '').substring(0, 120));
                }
              }
              if (vecResults.length > 0) console.log('[BlackDiamond] 向量补充 ' + vecResults.length + ' 条');
            } catch (_ve) {
              console.warn('[RetrievalErr] 黑钻向量补充失败:', (_ve as Error).message);
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[BlackDiamond] 检索失败:', err);
  }

  const _bionicPromise = fetchBionicMemories(
    message,
    isTopicShift,
    hasContinuationMarkers,
    memoryFragments,
    enrichedHistory,
    { pleasure: p.pleasure, arousal: p.arousal, intimacy: p.intimacy },
    dna.scene_tags
  );

  try {
    if (ctx.somaticMemory) {
      const somaticContext = ctx.somaticMemory.getActiveSomaticContext();
      if (somaticContext) memoryFragments.push('【用户状态】' + somaticContext);
    }
  } catch (err) {
    console.warn('[SomaticContext] 注入失败:', err);
  }

  const _kbf = /知识库|看过|知道.*吗|有没有|是否|曾经/.test(message);
  try {
    const searchMsg = _kbf
      ? message.replace(/你|在|知识库|看过|知道|吗|有没有|是否|曾经/g, '').replace(/[？?！!。，、：；]/g, '').trim()
      : message;
    const knResults = await ctx.knowledgeBase.weightedSearch(searchMsg || message, dna.scene_tags || [], { pleasure: p.pleasure, arousal: p.arousal, intimacy: p.intimacy }, 5) as KnowledgeWeightedResult[];

    if (knResults.length > 0) {
      const sqlite = ctx.storage.getSQLite();
      for (const k of knResults) {
        try { sqlite.writeRaw('INSERT OR IGNORE INTO knowledge_memories (knowledge_id, memory_id, relevance) VALUES (?, ?, ?)', k.id, dna.branch_id, 0.8); } catch { console.warn('[StorageErr] 知识记忆关联写入失败'); }
      }
      const kbContent = knResults.map(k => `📄 ${k.title}\n${k.content.length > 5000 ? k.content.substring(0, 5000) + '\n…(剩余内容已截断，可在知识库查看完整版)' : k.content}`).join('\n\n');
      const _sensitiveRe = /高潮|做爱|性交|插入|射精|阴道|阴茎|阴蒂|龟头|鸡巴|骚货|母狗|婊子|操我|干我|舔我|湿了|硬了|赤裸|那一夜|要死了|受不了/;
      const _isSensitive = _sensitiveRe.test(kbContent);
      if (_kbf && _isSensitive) {
        knowledgeBaseText = '【本地回复】' + (knResults[0].title || '') + '：\n' + ((knResults[0].content || '').substring(0, 2000));
        console.log('[LocalRoute] 敏感内容→本地回复: ' + (knResults[0].title || '').substring(0, 30));
      } else if (_kbf) {
        knowledgeBaseText = `【知识库条目，我看过】\n${kbContent}\n\n（鸿艺问我有没有看过这些内容。我看过，应该告诉他我记得。）`;
      } else {
        const isExactMatch = knResults[0].breakdown.text > 0 || knResults[0].matchScore > 0.15;
        const instruction = isExactMatch
          ? '（以下是有人教给你的或你了解的信息。自然地用在回答中，不要列清单，像你本来就知道一样说出来。）'
          : '（以下是可能和当前话题相关的信息。如果对得上就用，对不上就忽略。）';
        knowledgeBaseText = (isExactMatch ? '【你被教导的知识】\n' : '【可能相关的信息】\n') + kbContent + '\n\n' + instruction;
      }
    }

    if (ctx.yuyaoMemory) {
      try {
        const noteHits = ctx.yuyaoMemory.search(message, 2);
        if (noteHits.length > 0) {
          const noteTexts = noteHits.map(n => {
            const prefix = n.sub_type === 'object_location' ? '📍位置' : n.sub_type === 'fact' ? '📌事实' : '📝备忘';
            return prefix + '「' + n.note_key + '」' + n.raw_input.substring(0, 200);
          }).join('\n');
          knowledgeBaseText = knowledgeBaseText ? knowledgeBaseText + '\n\n【你记住的事】\n' + noteTexts : '【你记住的事】\n' + noteTexts;
        }
      } catch {}
    }

    if (knResults.length === 0) {
      try {
        const _fbKeywords: string[] = [];
        for (const g of dna.entity_genes) {
          if (g.name && g.name.length >= 2) _fbKeywords.push(g.name);
        }
        const _msgWords = message.match(/[一-鿿]{2,6}/g);
        if (_msgWords) {
          for (const w of _msgWords) {
            if (!_fbKeywords.includes(w)) _fbKeywords.push(w);
          }
        }
        if (_fbKeywords.length > 0) {
          const _fallback = await ctx.knowledgeBase.search(_fbKeywords.slice(0, 3).join(' '), 3);
          if (_fallback.length > 0) {
            const fbC = _fallback.map(k => '📄 ' + k.title + '\n' + (k.content || '').substring(0, 500)).join('\n\n');
            knowledgeBaseText = knowledgeBaseText ? knowledgeBaseText + '\n\n【知识库补充】\n' + fbC : fbC;
            console.log('[KBFallback] 兜底命中: ' + _fallback.length + ' 条');
          }
        }
      } catch (_fbErr) {
        console.warn('[KBFallback] 失败:', _fbErr);
      }
    }

    try {
      const entityNames = dna.entity_genes.map(e => e.name).filter((name): name is string => Boolean(name));
      if (entityNames.length > 0) {
        const overlapResults = ctx.storage.findKnowledgeByEntityOverlap(entityNames, 3);
        if (overlapResults.length > 0) {
          const overlapText = overlapResults.map(k => `📄 ${k.title}\n${k.content.substring(0, 1500)}`).join('\n\n');
          knowledgeBaseText = knowledgeBaseText ? knowledgeBaseText + '\n\n【关联知识】\n' + overlapText : overlapText;
        }
      }
    } catch (err) {
      console.warn('[EntityOverlap] 关联知识检索失败:', err);
    }
  } catch (err) {
    console.warn('[KnowledgeSearch] 检索失败:', err);
  }

  pushToVadCache(p as unknown as Record<string, number>);
  try {
    const toneHint = await getVadToneHint(message);
    if (toneHint) console.log('[VADTone] toneHint: ' + toneHint.substring(0, 80));

    let scoreText = '';
    let vadAvailable = isVadAvailable();
    if (!vadAvailable) console.log('[VADTone] 服务离线，跳过谱曲查询');

    let scoreResp: Response | null = null;
    try {
      const _ctrl = new AbortController();
      const _to = setTimeout(() => _ctrl.abort(), 2000);
      scoreResp = await fetch('http://localhost:8100/api/v1/emotion/knowledge/export?min_intensity=0.85', { signal: _ctrl.signal });
      clearTimeout(_to);
    } catch {
      scoreResp = null;
    }
    if (!scoreResp) {
      vadAvailable = false;
      setVadUnavailable();
      console.warn('[VADTone] 8100不可用，置为离线，后续跳过');
    }

    if (vadAvailable && scoreResp && scoreResp.ok) {
      const scoreData = await scoreResp.json();
      const entries: Array<{ term: string; category: string; intensity: number; reversal: boolean }> = scoreData.entries || [];
      if (entries.length > 0) {
        const catLabels: Record<string, string> = { EX_: '极乐', FL_: '挑逗', IN_: '依恋', DO_: '掌控', TE_: '张力', AF_: '温存' };
        const _isWorkMode = /工作|项目|客户|方案|会议|报告|分析|策略|建议|数据|文件|文档|合同|预算/.test(message) || (p.factual > 0.4 && p.intimacy < 0.3);
        scoreText = _isWorkMode ? '\n【知识曲谱库】以下是你掌握的知识参考：\n' : '\n【情感曲谱库】以下是你掌握的亲密表达知识（供参考）：\n';
        const byCat: Record<string, typeof entries> = {};
        for (const e of entries) {
          const c = e.category || '??';
          if (!byCat[c]) byCat[c] = [];
          byCat[c].push(e);
        }
        for (const [code, label] of Object.entries(catLabels)) {
          const es = byCat[code];
          if (!es?.length) continue;
          const terms = es.sort((a, b) => b.intensity - a.intensity).map(e => '「' + e.term + '」').join(' ');
          scoreText += label + ': ' + terms + '\n';
        }
        console.log('[EmotionScore] 已注入 ' + entries.length + ' 条情感曲谱');
      }
    }

    if (toneHint || scoreText) {
      const combined = (toneHint + '\n\n' + scoreText).trim();
      knowledgeBaseText = knowledgeBaseText ? combined + '\n\n' + knowledgeBaseText : combined;
    }
  } catch (err) {
    console.warn('[VADTone] 谱曲引擎(8100)不可用，跳过:', (err as Error).message);
  }

  bionicMemories = await _bionicPromise;

  try {
    const clueResult = await ctx.clueAssistant.processUserInput({
      originalQuery: message,
      perception: p,
      m8Engine: ctx.m8,
      bionicMemories,
    });
    if (clueResult.needsQuestion && clueResult.questionText) {
      clueReply = clueResult.questionText;
    } else if (clueResult.isReady && clueResult.searchResult?.entries.length) {
      memoryFragments.push('【线索参考】用户可能在回忆某件事，但如果你不确定具体内容就说不记得了');
    }
  } catch (err) {
    console.warn('[ClueAssistant] 失败:', err);
  }

  return {
    memoryFragments,
    enrichedHistory,
    emotionalMemories,
    knowledgeBaseText,
    memoryGate,
    memoryGateFillerUsed,
    hasPersonEntity,
    hasContinuationMarkers,
    isTopicShift,
    isCasualChat,
    clueReply,
    bionicMemories,
  };
}
