import { writeFileSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KnowledgeItem } from './types.js';

const MD_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'knowledge-md');
const KC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'knowledge-cabinet');
const KC_DOCS = join(KC_ROOT, 'docs');
const KC_IMG = join(KC_ROOT, 'images');
const KC_VID = join(KC_ROOT, 'videos');
const KC_DATA = join(KC_ROOT, 'data');

const CABINET_MAP: Record<string, string> = {
  txt: 'docs', md: 'docs', text: 'docs', protocol: 'docs', person: 'docs',
  research: 'docs', query: 'docs', important: 'docs', paste: 'docs',
  jpg: 'images', jpeg: 'images', png: 'images', gif: 'images',
  bmp: 'images', webp: 'images', svg: 'images',
  mp4: 'videos', avi: 'videos', mov: 'videos', mkv: 'videos', webm: 'videos',
};

const CABINET_DIRS: Record<string, string> = {
  docs: KC_DOCS,
  images: KC_IMG,
  videos: KC_VID,
  data: KC_DATA,
};

function safeFileName(title: string, sourceType: string): string {
  const ext = sourceType === 'md' ? '.md'
    : ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'].includes(sourceType) ? '.' + sourceType
    : ['mp4', 'avi', 'mov', 'mkv', 'webm'].includes(sourceType) ? '.' + sourceType
    : sourceType === 'xlsx' ? '.xlsx'
    : sourceType === 'xls' ? '.xls'
    : sourceType === 'csv' ? '.csv'
    : sourceType === 'pdf' ? '.pdf'
    : sourceType === 'docx' ? '.docx'
    : sourceType === 'json' ? '.json'
    : '.txt';
  const base = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().substring(0, 80);
  return base + ext;
}

export function syncToCabinet(entry: KnowledgeItem, remove = false): void {
  try {
    const folder = CABINET_MAP[entry.source_type] || 'data';
    const dir = CABINET_DIRS[folder] || KC_DATA;
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const fname = safeFileName(entry.title, entry.source_type);
    const fpath = join(dir, fname);
    if (remove) {
      if (existsSync(fpath)) unlinkSync(fpath);
      return;
    }
    writeFileSync(fpath, entry.content || '', 'utf-8');
  } catch (err) {
    console.warn('[KE→KC] 同步失败:', err);
  }
}

export function syncToMd(entry: KnowledgeItem, remove = false): void {
  try {
    if (!existsSync(MD_DIR)) mkdirSync(MD_DIR, { recursive: true });
    const fname = entry.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().substring(0, 80) + '.md';
    const fpath = join(MD_DIR, fname);
    if (remove) {
      if (existsSync(fpath)) unlinkSync(fpath);
      return;
    }
    const tags = Array.isArray(entry.tags)
      ? '\n' + entry.tags.map((tag: string) => `  - "${tag}"`).join('\n')
      : '';
    const frontmatter = `---\nid: "${entry.id}"\ntitle: "${entry.title}"\ntype: "${entry.source_type}"\nsource_type: "${entry.source_type}"\ncreated_at: "${entry.created_at}"\nupdated_at: "${entry.updated_at}"\n${entry.source_name ? `source_name: "${entry.source_name}"\n` : ''}${entry.file_size ? `file_size: ${entry.file_size}\n` : ''}${tags ? `tags:${tags}\n` : ''}---\n\n`;
    writeFileSync(fpath, frontmatter + (entry.content || ''), 'utf-8');
  } catch (err) {
    console.warn('[KE→MD] 同步失败:', err);
  }
}
