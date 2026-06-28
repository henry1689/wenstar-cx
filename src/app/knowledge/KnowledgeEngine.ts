/**
 * KnowledgeEngine — 知识引擎（应用层）
 *
 * 整合向量搜索 + RAG 管道：
 * - add/upload 时自动分块、嵌入、索引
 * - search 时混合检索（向量语义 + 关键词 LIKE）
 * - API 不可用时自动降级为纯 LIKE
 */
import type { SQLiteAdapter } from '../../m2/SQLiteAdapter.js';
import type { KnowledgeItem } from './types.js';
import type { Perception24D } from '../../m3/types/perception.js';
import { parseFile } from './FileUploadService.js';
import { FileChunker } from '../tools/FileChunker.js';

// 文件切片器实例（段落策略，每块 500 字符，50 重叠）
const fileChunker = new FileChunker({ strategy: 'paragraph', chunkSize: 500, overlap: 50, minChunkLen: 20 });
import { createLocalEmbedding } from './EmbeddingProvider.js';
import { VectorStore } from './VectorStore.js';
import { hybridSearch } from './RAGPipeline.js';
import {
  scoreWeightedKnowledge,
  type EmotionSearchContext,
  type MatchScoredKnowledgeItem,
} from './KnowledgeEngineWeightedSearchHelpers.js';
import { buildKnowledgeClassificationHelpers } from './KnowledgeEngineClassificationHelpers.js';
import { buildKnowledgeLifecycleHelpers } from './KnowledgeEngineLifecycleHelpers.js';
import { syncToCabinet, syncToMd } from './KnowledgeEngineFileSyncHelpers.js';
import { LocalCache } from '../tools/LocalCache.js';

// ── 模块级单例（跨多次 createKnowledgeEngine 调用持久化） ──
const vectorStore = new VectorStore();
/** P2: 检索缓存（30秒TTL） */
const searchCache = new LocalCache<string, KnowledgeItem[]>({ ttlMs: 30_000, namespace: 'kb_search' });
const embedProvider = createLocalEmbedding();
let _indexReady = false;

type KnowledgeBaseRow = {
  id: string;
  title: string;
  content: string;
  source_type: string;
  source_name: string | null;
  file_size: number;
  tags: string | string[] | null;
  created_at: string;
  updated_at: string;
  locked: number | boolean;
  classification?: string | null;
  classification_pending?: number | boolean | null;
  dna_id?: string | null;
  scene_tags?: string | null;
  interaction_type?: string | null;
  emotion_vector?: string | null;
  impression_score?: number | null;
  last_recalled_at?: string | null;
};

type KnowledgeChunkRow = {
  id: string;
  kn_id: string;
  chunk_text: string;
  embedding: string | null;
};

type KnowledgeChunkLookupRow = {
  kn_id: string;
  chunk_text: string;
};

function rowToEntry(r: KnowledgeBaseRow): KnowledgeItem {
  return {
    id: r.id,
    title: r.title,
    content: r.content,
    source_type: r.source_type,
    source_name: r.source_name,
    file_size: r.file_size,
    tags: typeof r.tags === 'string' ? JSON.parse(r.tags) as string[] : (r.tags ?? []),
    created_at: r.created_at,
    updated_at: r.updated_at,
    locked: r.locked === 1 || r.locked === true,
    classification: r.classification ?? undefined,
    classification_pending: r.classification_pending === 1 || r.classification_pending === true,
    dna_id: r.dna_id ?? undefined,
    scene_tags: r.scene_tags ?? undefined,
    interaction_type: r.interaction_type ?? undefined,
    emotion_vector: r.emotion_vector ?? undefined,
    impression_score: r.impression_score ?? undefined,
    last_recalled_at: r.last_recalled_at ?? undefined,
  };
}

/** 确保向量索引已加载（懒加载） */
function ensureIndex(sqlite: SQLiteAdapter): void {
  if (_indexReady) return;
  try {
    const rows = sqlite.queryAll<KnowledgeChunkRow>(
      `SELECT id, kn_id, chunk_text, embedding FROM knowledge_chunks WHERE embedding IS NOT NULL LIMIT 5000`,
    );
    for (const row of rows) {
      const emb = row.embedding;
      if (emb) {
        try {
          vectorStore.upsert(row.id, JSON.parse(emb) as number[]);
        } catch (err) { console.warn("[KE] embedding损坏:", err); }
      }
    }
    console.log(`[KnowledgeEngine] 向量索引已加载: ${rows.length} 个分块`);
  } catch (err) {
    console.warn('[KnowledgeEngine] 向量索引加载失败（首次运行正常）:', err);
  }
  _indexReady = true;
}

/** 为一个知识条目创建分块 + 嵌入 + 索引 */
async function indexContent(
  sqlite: SQLiteAdapter,
  knId: string,
  content: string,
): Promise<void> {
  ensureIndex(sqlite);
  const chunkResult = fileChunker.chunkWithSummary({ text: content, source: knId });
  if (chunkResult.chunks.length === 0) return;

  // 清除旧分块
  sqlite.writeRaw(`DELETE FROM knowledge_chunks WHERE kn_id = ?`, knId);
  const removed = vectorStore.removeByPrefix(knId);

  // P0: 批量嵌入 — 减少 API 调用次数
  const chunkTexts = chunkResult.chunks.map(function(c) { return c.content; });
  const embeddings = embedProvider.isAvailable() ? await embedProvider.embedBatch(chunkTexts).catch(function() { return []; }) : [];

  for (let ci = 0; ci < chunkResult.chunks.length; ci++) {
    const chunk = chunkResult.chunks[ci];
    const chunkId = `${knId}_${chunk.index}`;
    const embedding = embeddings[ci] || [];

    // 存 SQLite
    sqlite.writeRaw(
      `INSERT OR REPLACE INTO knowledge_chunks (id, kn_id, chunk_index, chunk_text, embedding)
       VALUES (?, ?, ?, ?, ?)`,
      chunkId, knId, chunk.index, chunk.content,
      embedding.length > 0 ? JSON.stringify(embedding) : null,
    );

    // 存向量索引
    if (embedding.length > 0) {
      vectorStore.upsert(chunkId, embedding);
    }
  }
}

export function createKnowledgeEngine(sqlite: SQLiteAdapter) {
  /**
   * 修复双重 UTF-8 编码的中文字符串
   * 如: "ã€Šæˆ€æ¢¦å›­" -> "《恋梦园"
   * 检测方式: 将字符串每个字符当作字节重新解码为 UTF-8，
   * 如果结果包含有效中文则使用修复后版本。
   */
  function fixDoubleEncoded(str: string): string {
    const bytes: number[] = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      // 如果已有合法中文（>U+4E00），说明是正常字符串，无需修复
      if (code >= 0x4E00 && code <= 0x9FA5) return str;
      bytes.push(code);
    }
    try {
      const fixed = Buffer.from(bytes).toString('utf-8');
      // 验证修复后是否包含中文字符
      for (let i = 0; i < fixed.length; i++) {
        const c = fixed.charCodeAt(i);
        if (c >= 0x4E00 && c <= 0x9FA5) return fixed;
        if (c === 0x300A || c === 0x300B) return fixed; // 《》
      }
    } catch {}
    return str; // 无法修复，返回原字符串
  }

  /** 列表 */
  function list(limit = 50): KnowledgeItem[] {
    return sqlite.queryAll<KnowledgeBaseRow>(
      `SELECT * FROM knowledge_base ORDER BY created_at DESC LIMIT ?`, [limit],
    ).map(rowToEntry);
  }

  /** 按 ID 查询 */
  function getById(id: string): KnowledgeItem | null {
    const rows = sqlite.queryAll<KnowledgeBaseRow>(`SELECT * FROM knowledge_base WHERE id = ? LIMIT 1`, [id]);
    return rows.length > 0 ? rowToEntry(rows[0]) : null;
  }

  /** 搜索（混合检索：向量语义 + 关键词 + 情绪关联 + 交互型分类过滤 + 缓存） */
  async function search(keyword: string, limit = 10, emotionalContext?: EmotionSearchContext, interactionType?: string): Promise<KnowledgeItem[]> {
    // LIKE 后备搜索函数（支持按 interaction_type 过滤）
    const keywordSearch = (kw: string, lim: number) => {
      let sql = `SELECT * FROM knowledge_base WHERE (content LIKE ? OR title LIKE ?)`;
      const params: Array<string | number> = [`%${kw}%`, `%${kw}%`];
      if (interactionType) {
        sql += ` AND interaction_type = ?`;
        params.push(interactionType);
      }
      sql += ` ORDER BY created_at DESC LIMIT ?`;
      params.push(lim);
      return sqlite.queryAll<KnowledgeBaseRow>(sql, params).map(rowToEntry);
    };

    const trimmed = keyword.trim();
    if (!trimmed) return keywordSearch('', limit);

    // P2: 缓存检查
    const cacheKey = trimmed + '_' + (interactionType || '') + '_' + limit;
    const cached = await searchCache.get(cacheKey);
    if (cached) { return cached; }

    // 1. 先用完整句子搜索
    let results = keywordSearch(trimmed, limit);

    // 2. 如果没结果，拆出 2-4 字中文词逐个搜索（解决"你在知识库看过红楼逸事吗"→"红楼逸事"）
    if (results.length === 0) {
      const words = trimmed.match(/[一-龥]{2,4}/g);
      if (words) {
        const seen = new Set<string>();
        for (const word of words) {
          if (seen.has(word)) continue;
          seen.add(word);
          const sub = keywordSearch(word, limit);
          if (sub.length > 0) {
            results = sub;
            break;
          }
        }
      }
    }

    // 3. 如果嵌入可用，走混合搜索（但不会覆盖关键词搜索结果）
    if (embedProvider.isAvailable()) {
      ensureIndex(sqlite);
      if (vectorStore.size() > 0) {
        try {
          const hybridResults = await hybridSearch(trimmed, embedProvider, vectorStore, keywordSearch, limit, emotionalContext);
          if (hybridResults.length > 0) return hybridResults;
        } catch (err) {
          console.warn('[KnowledgeEngine] 混合搜索失败，降级:', err);
        }
      }
    }

    // P2: 缓存结果 + 质量报告
    searchCache.set(cacheKey, results).catch(function() {});
    if (results.length > 0) {
      const avgScore = results.reduce(function(s: number, r: KnowledgeItem) {
        return s + (typeof r.impression_score === 'number' ? r.impression_score : 0.5);
      }, 0) / results.length;
      console.log('[KB] 检索: ' + trimmed.substring(0,20) + ' → ' + results.length + '条 (均分' + avgScore.toFixed(2) + ')');
    }
    return results;
  }

  /** 计数 */
  function count(): number {
    const rows = sqlite.queryAll(`SELECT COUNT(*) as cnt FROM knowledge_base`);
    return rows.length > 0 ? (rows[0].cnt as number) : 0;
  }

  const {
    add,
    update,
    remove,
    upload,
    reindexAll,
  } = buildKnowledgeLifecycleHelpers({
    sqlite,
    getById,
    fixDoubleEncoded,
    syncToCabinet,
    syncToMd,
    indexContent,
    removeVectorPrefix: (knId) => { vectorStore.removeByPrefix(knId); },
  });

  /** 向量搜索调试（返回原始分块匹配） */
  function vectorSearchDebug(queryVec: number[], topK = 5): Array<{
    chunkId: string; text: string; score: number; knId: string;
  }> {
    const hits = vectorStore.similaritySearch(queryVec, topK);
    const results: Array<{ chunkId: string; text: string; score: number; knId: string }> = [];
    for (const hit of hits) {
      const rows = sqlite.queryAll<KnowledgeChunkLookupRow>(`SELECT kn_id, chunk_text FROM knowledge_chunks WHERE id = ?`, [hit.id]);
      if (rows.length > 0) {
        results.push({
          chunkId: hit.id,
          knId: rows[0].kn_id,
          text: rows[0].chunk_text.substring(0, 100),
          score: hit.score,
        });
      }
    }
    return results;
  }

  /** 按场景标签检索知识（优先匹配 interaction_type + scene_tags） */
  function searchByScene(sceneTags: string[], limit = 5, emotionType?: string): KnowledgeItem[] {
    if (!sceneTags.length) return [];
    const conditions = sceneTags.map(() => `scene_tags LIKE ?`).join(' OR ');
    const params: Array<string | number> = sceneTags.map(t => `%${t}%`);
    let sql = `SELECT * FROM knowledge_base WHERE (${conditions}) AND classification_pending = 0`;
    if (emotionType) {
      sql += ` ORDER BY CASE WHEN tags LIKE ? THEN 0 ELSE 1 END, updated_at DESC LIMIT ?`;
      params.unshift(`%${emotionType}%`);
    } else {
      sql += ` ORDER BY updated_at DESC LIMIT ?`;
    }
    params.push(limit);
    return sqlite.queryAll<KnowledgeBaseRow>(sql, params).map(rowToEntry);
  }

  // ─── 根据内容关键词估算 24D 情感向量（初始化默认用） ───
  // cosineSimilarity 读取前6维: [pleasure, arousal, dominance, intimacy, sexual_attraction, safety]
  function estimateEmotionFromContent(title: string, content: string): number[] {
    const text = (title + ' ' + (content || '')).toLowerCase();
    let pleasure = 0, arousal = 0, dominance = 0, intimacy = 0;
    let sexual_attraction = 0, safety = 0.5;

    // 亲密信号
    if (/亲|爱|想|抱|吻|摸|操|屄|鸡巴|高潮|性|舒服/.test(text)) { intimacy += 0.6; sexual_attraction += 0.5; pleasure += 0.3; }
    if (/老婆|女朋友|男友|喜欢|爱/.test(text)) { intimacy += 0.3; pleasure += 0.3; }
    if (/可爱|漂亮|美|迷人/.test(text)) { pleasure += 0.3; sexual_attraction += 0.3; }

    // 愉悦信号
    if (/开心|快乐|舒服|爽|喜欢|幸福|高兴/.test(text)) pleasure += 0.5;
    if (/好|棒|赞|不错|完美/.test(text)) pleasure += 0.3;

    // 兴奋信号
    if (/兴奋|激动|刺激|紧张/.test(text)) arousal += 0.5;
    if (/期待|急|等不及/.test(text)) arousal += 0.3;

    // 负面
    if (/难过|伤心|哭|痛苦|烦|焦虑|害怕/.test(text)) { pleasure -= 0.3; safety -= 0.2; }
    if (/生病|感冒|失眠|药|医院/.test(text)) { safety -= 0.3; pleasure -= 0.2; }

    // 工作/事务（降低亲密提高 factual 系数，cosineSimilarity 没读 factual 所以降 intimacy）
    if (/工作|项目|客户|会议|方案|报告|数据|分析|文档|合同|预算|设计|策略/.test(text)) { intimacy = Math.max(0, intimacy - 0.3); pleasure = Math.max(0, pleasure - 0.1); dominance += 0.2; }

    // 安全/信任
    if (/家人|父母|老婆|老公|孩子|家/.test(text)) { safety += 0.2; intimacy += 0.2; }

    // 默认弱正面
    if (pleasure === 0 && arousal === 0 && intimacy === 0) {
      pleasure = 0.2; arousal = 0.1; intimacy = 0.1;
    }

    function clamp(v: number) { return Math.max(-1, Math.min(1, v)); }
    // 前6维：情感核心维度；后18维中性值 0.5（余弦相似度不误判为负相关）
    const NEUTRAL_18 = [0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5];
    return [
      clamp(pleasure), clamp(arousal), clamp(dominance), clamp(intimacy), clamp(sexual_attraction), clamp(safety),
      ...NEUTRAL_18,
    ];
  }

  /** 初始化所有无 emotion_vector 的知识条目（启动时调用一次） */
  function initKBEmotionVectors(): number {
    const rows = sqlite.queryAll(`SELECT id, title, content FROM knowledge_base WHERE emotion_vector IS NULL`);
    if (!rows.length) return 0;
    let count = 0;
    for (const row of rows) {
      try {
        const vec = estimateEmotionFromContent(row.title as string, row.content as string);
        sqlite.writeRaw(`UPDATE knowledge_base SET emotion_vector = ? WHERE id = ?`, JSON.stringify(vec), row.id as string);
        count++;
      } catch (_) { /* skip */ }
    }
    console.log(`[KB] 情感向量初始化: ${count}/${rows.length} 条`);
    return count;
  }

  /** 加权检索：场景标签 × 0.35 + 情感关联 × 0.25 + 文本相似度 × 0.2 + 印象 × 0.2
   *
   * ⚠ 修复: 三段降级 + 全量扫描保底 + 日志可见
   *
   * 阶段1 — 提取消息中所有 2~4 字中文词 + ASCII 词，逐词 LIKE，取并集
   * 阶段2 — 如果条数不够，全表扫描 + 情感+印象排序保底
   *
   * @param keyword 搜索关键词
   * @param sceneTags 当前场景标签列表
   * @param perception 当前情感感知（至少包含 pleasure/arousal/intimacy）
   * @param limit 最大返回条数
   */
  async function weightedSearch(
    keyword: string,
    sceneTags: string[],
    perception?: EmotionSearchContext,
    limit = 5,
  ): Promise<MatchScoredKnowledgeItem[]> {
    const rows = sqlite.queryAll<KnowledgeBaseRow>(
      `SELECT * FROM knowledge_base ORDER BY COALESCE(impression_score,0.5) DESC, updated_at DESC LIMIT 50`,
    );
    return scoreWeightedKnowledge({
      sqlite,
      keyword,
      sceneTags,
      perception,
      limit,
      rows,
      rowToEntry,
    });
  }

  // 启动时初始化情感向量
  console.log('[KB] 初始化情感向量...');
  initKBEmotionVectors();

  const {
    searchByInteraction,
    updateClassification,
    getUnclassified,
    getUnclassifiedOlderThan,
    deleteExpiredUnclassified,
  } = buildKnowledgeClassificationHelpers<KnowledgeBaseRow>({
    sqlite,
    getById,
    rowToEntry,
  });

  return {
    add, list, getById, update, delete: remove,
    search, count, upload, reindexAll,
    vectorSearchDebug, embedProvider, vectorStore,
    updateClassification, getUnclassified,
    getUnclassifiedOlderThan, deleteExpiredUnclassified,
    searchByScene, searchByInteraction,
    weightedSearch,
  };
}
