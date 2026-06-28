// M6 SelfModelManager — 自我模型核心管理器
// Ref: docs/M6-design-v1.md §3-§5

import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  M6SelfModel,
  SelfModelTraits,
  Preference,
  Boundary,
  NarrativeLayer,
  CoreIdentityAnchors,
  MutationAuditEntry,
  QuarantinedPreferenceMutation,
  MutationWriteOptions,
} from './types/index.js';
import { DEFAULT_TRAITS, DEFAULT_ANCHORS } from './types/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_PATH = join(__dirname, '..', '..', 'data', 'self_model.json');
const MAX_AUDIT_ENTRIES = 50;
const MAX_ROLLBACK_SNAPSHOTS = 10;

export class SelfModelManager {
  private model: M6SelfModel;
  private anchors: CoreIdentityAnchors;
  private filePath: string;
  private snapshotDir: string;

  constructor(filePath?: string) {
    this.filePath = filePath ?? DEFAULT_PATH;
    this.snapshotDir = join(dirname(this.filePath), 'self_model_history');
    this.anchors = { ...DEFAULT_ANCHORS };
    this.model = this.load();
  }

  load(): M6SelfModel {
    try {
      if (fs.existsSync(this.filePath)) {
        const data = this.hydrateModel(JSON.parse(fs.readFileSync(this.filePath, 'utf-8')));
        console.log(`[M6] 加载 ${data.preferences?.length ?? 0} 条偏好`);
        return data;
      }
    } catch (err) {
      console.warn(`[M6] 加载失败, 使用默认: ${err}`);
    }
    return this.createDefault();
  }

  save(reason = 'save', audit?: Omit<MutationAuditEntry, 'id' | 'timestamp' | 'snapshot_path'>): void {
    const snapshotPath = this.snapshotCurrentFile();
    if (audit) this.pushAudit(audit, snapshotPath);
    this.model.last_updated = new Date().toISOString();
    const dir = dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.model, null, 2), 'utf-8');
    console.log(`[M6] 保存 ${this.model.preferences?.length ?? 0} 条偏好到 ${this.filePath}`);
  }

  getModel(): M6SelfModel { return this.model; }
  getAnchors(): CoreIdentityAnchors { return this.anchors; }

  getTraits(): SelfModelTraits { return { ...this.model.traits }; }
  getPreferences(): Preference[] { return [...this.model.preferences]; }
  getBoundaries(): Boundary[] { return [...this.model.boundaries]; }
  getNarrativeLayers(): NarrativeLayer[] { return [...this.model.narrative_layers]; }
  getMutationAudit(): MutationAuditEntry[] { return [...this.model.mutation_audit]; }
  getQuarantinedPreferences(): QuarantinedPreferenceMutation[] { return [...this.model.quarantined_preferences]; }

  updateTraits(traits: SelfModelTraits): void {
    this.model.traits = { ...traits };
    this.save('update_traits', { action: 'update_traits', target: 'traits', reason: 'traits_updated' });
  }

  addPreference(p: Preference, options?: MutationWriteOptions): boolean {
    const idx = this.model.preferences.findIndex(x => x.name === p.name);
    if (idx >= 0) this.model.preferences[idx] = p;
    else this.model.preferences.push(p);
    this.save('upsert_preference', {
      action: 'upsert_preference',
      target: `preference:${p.name}`,
      reason: options?.reason ?? 'preference_upserted',
      provenance: options?.provenance ?? p.last_provenance,
    });
    return true;
  }

  removePreference(name: string): void {
    this.model.preferences = this.model.preferences.filter(p => p.name !== name);
    this.save('remove_preference', {
      action: 'remove_preference',
      target: `preference:${name}`,
      reason: 'preference_removed',
    });
  }

  addBoundary(b: Boundary): void {
    const idx = this.model.boundaries.findIndex(x => x.rule === b.rule);
    if (idx >= 0) this.model.boundaries[idx] = b;
    else this.model.boundaries.push(b);
    this.save('add_boundary', { action: 'add_boundary', target: `boundary:${b.rule}`, reason: 'boundary_upserted' });
  }

  addNarrativeLayer(layer: Omit<NarrativeLayer, 'layer_id'>): void {
    const newLayer: NarrativeLayer = {
      layer_id: this.model.narrative_layers.length + 1,
      ...layer,
    };
    this.model.narrative_layers.push(newLayer);
    this.save('add_narrative', {
      action: 'add_narrative',
      target: `narrative:${newLayer.layer_id}`,
      reason: newLayer.trigger_event.substring(0, 60),
    });
  }

  quarantinePreferenceMutation(entry: QuarantinedPreferenceMutation): void {
    this.model.quarantined_preferences.unshift(entry);
    this.model.quarantined_preferences = this.model.quarantined_preferences.slice(0, MAX_AUDIT_ENTRIES);
    this.save('quarantine_preference', {
      action: 'quarantine_preference',
      target: `preference:${entry.name}`,
      reason: entry.reason,
      provenance: entry.provenance,
    });
  }

  rollbackToLastSnapshot(): boolean {
    const latest = this.model.rollback_snapshots[0];
    if (!latest || !fs.existsSync(latest)) return false;
    const currentSnapshot = this.snapshotCurrentFile();
    const dir = dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(latest, this.filePath);
    this.model = this.hydrateModel(JSON.parse(fs.readFileSync(this.filePath, 'utf-8')));
    this.model.rollback_snapshots = [currentSnapshot, latest, ...this.model.rollback_snapshots]
      .filter((path): path is string => Boolean(path))
      .slice(0, MAX_ROLLBACK_SNAPSHOTS);
    this.pushAudit({
      action: 'rollback',
      target: 'self_model',
      reason: `rollback_to:${latest}`,
    }, currentSnapshot);
    this.model.last_updated = new Date().toISOString();
    fs.writeFileSync(this.filePath, JSON.stringify(this.model, null, 2), 'utf-8');
    return true;
  }

  checkCoreIdentity(dimension: string, _direction: 'increase' | 'decrease'): boolean {
    // 如果演化目标涉及核心身份锚点 → 否决
    const protectedKeys = ['title', 'role'];
    if (protectedKeys.includes(dimension)) return false; // blocked
    return true; // allowed
  }

  resetToDefault(): void {
    this.model = this.createDefault();
    this.save('reset', { action: 'reset', target: 'self_model', reason: 'reset_to_default' });
  }

  private createDefault(): M6SelfModel {
    return {
      traits: { ...DEFAULT_TRAITS },
      preferences: [],
      boundaries: [
        { rule: '不接受侮辱性语言', severity: 'hard', hitCount: 0, lastHit: '', context: '出厂默认' },
        { rule: '不协助伤害他人的行为', severity: 'hard', hitCount: 0, lastHit: '', context: '出厂默认' },
      ],
      narrative_layers: [
        { layer_id: 1, text: '我是一个正在生长中的认知生命体', trigger_event: '初始化', created_at: new Date().toISOString(), calcium_at_event: 0 },
      ],
      mutation_audit: [],
      quarantined_preferences: [],
      rollback_snapshots: [],
      version: '1.0',
      last_updated: new Date().toISOString(),
    };
  }

  private hydrateModel(raw: Partial<M6SelfModel>): M6SelfModel {
    return {
      traits: { ...DEFAULT_TRAITS, ...(raw.traits || {}) },
      preferences: (raw.preferences || []).map((p) => ({
        ...p,
        source_entities: Array.isArray(p.source_entities) ? p.source_entities : [],
      })),
      boundaries: raw.boundaries || [],
      narrative_layers: raw.narrative_layers || [],
      mutation_audit: raw.mutation_audit || [],
      quarantined_preferences: raw.quarantined_preferences || [],
      rollback_snapshots: raw.rollback_snapshots || [],
      version: raw.version || '1.0',
      last_updated: raw.last_updated || new Date().toISOString(),
    };
  }

  private snapshotCurrentFile(): string | null {
    if (!fs.existsSync(this.filePath)) return null;
    if (!fs.existsSync(this.snapshotDir)) fs.mkdirSync(this.snapshotDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const snapshotPath = join(this.snapshotDir, `self_model.${stamp}.json`);
    fs.copyFileSync(this.filePath, snapshotPath);
    this.model.rollback_snapshots = [snapshotPath, ...this.model.rollback_snapshots.filter((p) => p !== snapshotPath)]
      .slice(0, MAX_ROLLBACK_SNAPSHOTS);
    const snapshots = fs.readdirSync(this.snapshotDir)
      .filter((name) => name.startsWith('self_model.') && name.endsWith('.json'))
      .sort()
      .reverse();
    for (const stale of snapshots.slice(MAX_ROLLBACK_SNAPSHOTS)) {
      try { fs.unlinkSync(join(this.snapshotDir, stale)); } catch {}
    }
    return snapshotPath;
  }

  private pushAudit(audit: Omit<MutationAuditEntry, 'id' | 'timestamp' | 'snapshot_path'>, snapshotPath: string | null): void {
    this.model.mutation_audit.unshift({
      id: `m6_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      snapshot_path: snapshotPath,
      ...audit,
    });
    this.model.mutation_audit = this.model.mutation_audit.slice(0, MAX_AUDIT_ENTRIES);
  }
}
