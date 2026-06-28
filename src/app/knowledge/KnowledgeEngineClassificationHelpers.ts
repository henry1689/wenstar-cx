import type { SQLiteAdapter } from '../../m2/SQLiteAdapter.js';
import type { KnowledgeItem } from './types.js';

type KnowledgeBaseClassificationRow = {
  id: string;
};

type KnowledgeBaseListRow = {
  interaction_type?: string | null;
  classification_pending?: number | boolean | null;
  created_at: string;
};

type ClassificationHelperDeps<Row extends KnowledgeBaseListRow> = {
  sqlite: SQLiteAdapter;
  getById(id: string): KnowledgeItem | null;
  rowToEntry(row: Row): KnowledgeItem;
};

export function buildKnowledgeClassificationHelpers<Row extends KnowledgeBaseListRow>({
  sqlite,
  getById,
  rowToEntry,
}: ClassificationHelperDeps<Row>) {
  function searchByInteraction(interactionType: string, limit = 10): KnowledgeItem[] {
    return sqlite.queryAll<Row>(
      `SELECT * FROM knowledge_base WHERE interaction_type = ? AND classification_pending = 0 ORDER BY updated_at DESC LIMIT ?`,
      [interactionType, limit],
    ).map(rowToEntry);
  }

  async function updateClassification(id: string, classification: string): Promise<boolean> {
    const existing = getById(id);
    if (!existing) return false;
    sqlite.writeRaw(
      `UPDATE knowledge_base SET classification = ?, classification_pending = 0, updated_at = ? WHERE id = ?`,
      classification,
      new Date().toISOString(),
      id,
    );
    console.log(`[KE] 已分类: ${classification} → ${existing.title.substring(0, 30)}`);
    return true;
  }

  function getUnclassified(limit = 10): KnowledgeItem[] {
    return sqlite.queryAll<Row>(
      `SELECT * FROM knowledge_base WHERE classification_pending = 1 ORDER BY created_at DESC LIMIT ?`,
      [limit],
    ).map(rowToEntry);
  }

  function getUnclassifiedOlderThan(days: number, limit = 5): KnowledgeItem[] {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    return sqlite.queryAll<Row>(
      `SELECT * FROM knowledge_base WHERE classification_pending = 1 AND created_at < ? ORDER BY created_at ASC LIMIT ?`,
      [cutoff, limit],
    ).map(rowToEntry);
  }

  function deleteExpiredUnclassified(maxAgeDays: number): number {
    const cutoff = new Date(Date.now() - maxAgeDays * 86400000).toISOString();
    const expired = sqlite.queryAll<KnowledgeBaseClassificationRow>(
      `SELECT id FROM knowledge_base WHERE classification_pending = 1 AND created_at < ?`,
      [cutoff],
    );
    const ids = expired.map((row) => row.id);
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(',');
    sqlite.writeRaw(`DELETE FROM knowledge_chunks WHERE kn_id IN (${placeholders})`, ...ids);
    sqlite.writeRaw(`DELETE FROM knowledge_memories WHERE knowledge_id IN (${placeholders})`, ...ids);
    sqlite.writeRaw(`DELETE FROM knowledge_base WHERE id IN (${placeholders})`, ...ids);
    console.log(`[KE] 垃圾清理: 移除 ${ids.length} 条超过 ${maxAgeDays} 天未分类的知识条目`);
    return ids.length;
  }

  return {
    searchByInteraction,
    updateClassification,
    getUnclassified,
    getUnclassifiedOlderThan,
    deleteExpiredUnclassified,
  };
}
