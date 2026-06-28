import type { SQLiteAdapter } from '../../m2/SQLiteAdapter.js';
import type { KnowledgeItem } from './types.js';
import { parseFile } from './FileUploadService.js';

type AddParams = {
  title: string;
  content: string;
  source_type?: string;
  source_name?: string;
  file_size?: number;
  tags?: string[];
  emotionalContext?: { pleasure: number; arousal: number; intimacy: number };
  classification?: string;
  dna_id?: string;
  scene_tags?: string | string[];
  interaction_type?: string;
  emotion_vector?: string;
};

type UpdateParams = {
  title?: string;
  content?: string;
  tags?: string[];
  locked?: boolean;
};

type LifecycleDeps = {
  sqlite: SQLiteAdapter;
  getById(id: string): KnowledgeItem | null;
  fixDoubleEncoded(value: string): string;
  syncToCabinet(entry: KnowledgeItem, remove?: boolean): void;
  syncToMd(entry: KnowledgeItem, remove?: boolean): void;
  indexContent(sqlite: SQLiteAdapter, knId: string, content: string): Promise<void>;
  removeVectorPrefix(knId: string): void;
};

export function buildKnowledgeLifecycleHelpers({
  sqlite,
  getById,
  fixDoubleEncoded,
  syncToCabinet,
  syncToMd,
  indexContent,
  removeVectorPrefix,
}: LifecycleDeps) {
  async function add(params: AddParams): Promise<KnowledgeItem> {
    const fixedTitle = fixDoubleEncoded(params.title);
    const fixedContent = params.content ? fixDoubleEncoded(params.content) : params.content;

    const id = `kn_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    const allTags = [...(params.tags ?? [])];
    if (params.emotionalContext) {
      const e = params.emotionalContext;
      allTags.push(`emotion:p${e.pleasure.toFixed(2)}_a${e.arousal.toFixed(2)}_i${e.intimacy.toFixed(2)}`);
    }
    const hasClassification = !!params.classification;
    const classification = params.classification || null;
    const classificationPending = hasClassification ? 0 : 1;
    const sceneTagsStr = Array.isArray(params.scene_tags)
      ? params.scene_tags.join(',')
      : (params.scene_tags ?? null);

    const entry: KnowledgeItem = {
      id,
      title: fixedTitle,
      content: fixedContent,
      source_type: params.source_type ?? 'text',
      source_name: params.source_name ?? null,
      file_size: params.file_size ?? 0,
      tags: allTags,
      created_at: now,
      updated_at: now,
      locked: false,
      classification: classification || undefined,
      classification_pending: !hasClassification,
      dna_id: params.dna_id,
      scene_tags: sceneTagsStr ?? undefined,
      interaction_type: params.interaction_type ?? 'other',
      emotion_vector: params.emotion_vector,
    };

    sqlite.writeRaw(
      `INSERT INTO knowledge_base (id, title, content, source_type, source_name, file_size, tags, created_at, updated_at, locked, classification, classification_pending, dna_id, scene_tags, interaction_type, emotion_vector)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.title,
      entry.content,
      entry.source_type,
      entry.source_name,
      entry.file_size,
      JSON.stringify(entry.tags),
      entry.created_at,
      entry.updated_at,
      entry.locked ? 1 : 0,
      classification,
      classificationPending ? 1 : 0,
      entry.dna_id ?? null,
      entry.scene_tags ?? null,
      entry.interaction_type ?? 'other',
      entry.emotion_vector ?? null,
    );

    syncToCabinet(entry);
    syncToMd(entry);
    indexContent(sqlite, id, fixedContent).catch((err) =>
      console.warn(`[KnowledgeEngine] 索引失败 ${id}:`, err),
    );

    return entry;
  }

  async function update(id: string, params: UpdateParams): Promise<boolean> {
    const existing = getById(id);
    if (!existing || existing.locked) return false;
    const newTitle = params.title ? fixDoubleEncoded(params.title) : existing.title;
    const newContent = params.content ? fixDoubleEncoded(params.content) : existing.content;
    const now = new Date().toISOString();
    sqlite.writeRaw(
      `UPDATE knowledge_base SET title=?, content=?, tags=?, locked=?, updated_at=? WHERE id=?`,
      newTitle,
      newContent,
      JSON.stringify(params.tags ?? existing.tags),
      (params.locked ?? existing.locked) ? 1 : 0,
      now,
      id,
    );
    const updated = { ...existing, ...params, updated_at: now, tags: params.tags ?? existing.tags };
    syncToCabinet(updated);
    syncToMd(updated);
    if (params.content && params.content !== existing.content) {
      indexContent(sqlite, id, params.content).catch(() => {});
    }
    return true;
  }

  function remove(id: string): boolean {
    const existing = getById(id);
    if (!existing) return false;
    syncToCabinet(existing, true);
    syncToMd(existing, true);
    sqlite.writeRaw(`DELETE FROM knowledge_base WHERE id=?`, id);
    sqlite.writeRaw(`DELETE FROM knowledge_chunks WHERE kn_id=?`, id);
    removeVectorPrefix(id);
    return true;
  }

  async function upload(buffer: Buffer, fileName: string, mimeType: string): Promise<KnowledgeItem> {
    const parsed = await parseFile(buffer, mimeType, fileName);
    return add({
      title: parsed.title,
      content: parsed.content,
      source_type: parsed.source_type,
      source_name: parsed.source_name,
      file_size: parsed.file_size,
      tags: [`source:${parsed.source_type}`],
    });
  }

  async function reindexAll(list: (limit?: number) => KnowledgeItem[]): Promise<number> {
    const all = list(500);
    let indexed = 0;
    for (const item of all) {
      await indexContent(sqlite, item.id, item.content);
      indexed++;
    }
    console.log(`[KnowledgeEngine] 重新索引完成: ${indexed} 条`);
    return indexed;
  }

  return {
    add,
    update,
    remove,
    upload,
    reindexAll,
  };
}
