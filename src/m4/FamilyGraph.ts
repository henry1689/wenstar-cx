// FamilyGraph — SQLite 图结构家族知识库
// Ref: M4-design-v1.md §3
//
// ╔═══════════════════════════════════════════════════════╗
// ║  FamilyGraph.ts  v1.0                                 ║
// ║  归属: M4 (知识融合层)                               ║
// ║  职责: 家族关系图谱的存储与自动推断                    ║
// ║  日期: 2026-06-02                                    ║
// ╚═══════════════════════════════════════════════════════╝

// @ts-ignore - sql.js ships its own types via dist/sql-wasm.js
import initSqlJs from 'sql.js';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EntityGene } from '../m1/types/dna.js';
import { validatePersonName, validateRelationType } from './EntityValidator.js';
import {
  countEdges,
  countNodesByType,
  findAllNodes,
  findFirstNodeByNameAndType,
  findNodeIdsByName,
  findNodeIdsByNameAndType,
  findNodeNamesByType,
  findNodesByName,
  findNodesByType,
  getNamedRelationsForNode,
  getNeighborEdges,
  getRecentRelationLines,
  getRelatedNodeEdges,
  getRelationsBetweenNodes,
  hasEdgeRelation,
} from './FamilyGraphQueryHelpers.js';
import {
  addFeatureEdgeWithContext,
  cleanDirtyNodesWithContext,
  completeReverseEdgesWithContext,
  getBackupStatsWithContext,
  restoreFromBackupWithContext,
} from './FamilyGraphMaintenanceOrchestrationHelpers.js';
import {
  countDistinctDirectedPairs,
  countReverseEdgePairs,
  listReverseEdgeCandidates,
} from './FamilyGraphMaintenanceHelpers.js';
import {
  addMemoryAnchorWithContext,
  cleanExpiredPendingItemsWithContext,
  extractProfileFromTextWithContext,
  migrateProfilesToDossierWithContext,
} from './FamilyGraphProfileOrchestrationHelpers.js';
import {
  addPendingItemsWithContext,
  getFullProfileWithContext,
  getPersonProfileWithContext,
  updatePersonProfileWithContext,
} from './FamilyGraphProfileStateHelpers.js';
import {
  addPersonRelationWithContext,
  getFamilySummaryWithContext,
  getSocialSummaryWithContext,
  integrateSocialRelationWithContext,
  promoteSocialToFamilyWithContext,
} from './FamilyGraphEdgeOrchestrationHelpers.js';
import {
  addFamilyMemberWithContext,
  correctRelationWithContext,
  findPathWithContext,
  findRelatedWithContext,
  integrateFromEntityWithContext,
} from './FamilyGraphCoreOrchestrationHelpers.js';
import {
  getAllEdgesSummaryWithContext,
  getAllPersonNamesWithContext,
  getPersonSummaryWithContext,
  getRelatedPersonsBatchWithContext,
  getRelatedPersonsNWithContext,
  getRelatedPersonsWithContext,
  getStatsWithContext,
  searchPersonWithMemoriesWithContext,
} from './FamilyGraphReadModelHelpers.js';
import type {
  EdgeRelationRow,
  FamilyNodeRow,
  NamedRelationRow,
  RelatedNodeEdgeRow,
  RelationLineRow,
} from './FamilyGraphQueryHelpers.js';
import type {
  PendingItem,
  PersonDossier,
  PersonProfile,
} from './FamilyGraphProfileHelpers.js';
import type {
  FamilyGraph as FamilyGraphInterface,
  GraphNode,
  GraphEdge,
  GraphQueryResult,
  GraphPath,
  InferenceResult,
  FamilySummary,
} from './types/graph.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_DB_PATH = join(__dirname, '..', '..', 'data', 'knowledge', 'family_graph.db');

type PendingItemInput = Pick<PendingItem, 'field' | 'value' | 'source'>;

// ─── 亲属称谓 → 关系映射（自动推断核心词表）───
// Ref: M4-design-v1.md §3.5
const KINSHIP_MAP: Record<string, string> = {
  '妈妈': 'mother_of', '妈': 'mother_of', '母亲': 'mother_of',
  '爸爸': 'father_of', '爸': 'father_of', '父亲': 'father_of',
  '老公': 'spouse_of', '老婆': 'spouse_of',
  '丈夫': 'spouse_of', '妻子': 'spouse_of',
  '哥哥': 'sibling_of', '弟弟': 'sibling_of',
  '姐姐': 'sibling_of', '妹妹': 'sibling_of',
  '姑姑': 'aunt_of', '阿姨': 'aunt_of', '姨妈': 'aunt_of',
  '舅舅': 'uncle_of', '叔叔': 'uncle_of',
  '堂姐': 'cousin_of', '表姐': 'cousin_of', '堂妹': 'cousin_of', '表妹': 'cousin_of',
  '堂哥': 'cousin_of', '表哥': 'cousin_of', '堂弟': 'cousin_of', '表弟': 'cousin_of', '表亲': 'cousin_of',
  '爷爷': 'grandfather_of', '奶奶': 'grandmother_of',
  '外公': 'grandfather_of', '外婆': 'grandmother_of',
  // FIX-2: 补充缺失的亲属称谓
  '儿子': 'child_of', '女儿': 'child_of', '孩子': 'child_of', '子女': 'child_of',
  '孙子': 'grandchild_of', '孙女': 'grandchild_of',
};

// ─── 社交关系 → 关系映射（与 KINSHIP_MAP 互补——同一人可同时拥有家族边和社交边）───
// Ref: STRATEGIC_BLUEPRINT.md — 人际关系图谱
const SOCIAL_MAP: Record<string, string> = {
  '同事': 'colleague_of', '同学': 'classmate_of', '室友': 'roommate_of',
  '老板': 'boss_of', '上司': 'boss_of', '领导': 'boss_of',
  '下属': 'subordinate_of', '部下': 'subordinate_of', '手下': 'subordinate_of',
  '客户': 'client_of', '顾客': 'client_of',
  '朋友': 'friend_of', '好友': 'friend_of',
  '合伙人': 'partner_of', '搭档': 'partner_of',
  '邻居': 'neighbor_of',
  '老师': 'teacher_of', '师父': 'teacher_of', '师傅': 'teacher_of',
  '学生': 'student_of', '徒弟': 'student_of',
  '医生': 'doctor_of',
  '顾问': 'consultant_of',
};

const SOCIAL_REVERSE: Record<string, string> = {
  colleague_of: 'colleague_of', classmate_of: 'classmate_of', roommate_of: 'roommate_of',
  boss_of: 'subordinate_of', subordinate_of: 'boss_of',
  client_of: 'server_of', friend_of: 'friend_of',
  partner_of: 'partner_of', neighbor_of: 'neighbor_of',
  teacher_of: 'student_of', student_of: 'teacher_of',
  doctor_of: 'patient_of', consultant_of: 'client_of',
  server_of: 'client_of', acquaintance_of: 'acquaintance_of',
};

const REVERSE_RELATION: Record<string, string> = {
  parent_of: 'child_of',
  mother_of: 'child_of', father_of: 'child_of',
  spouse_of: 'spouse_of',
  sibling_of: 'sibling_of',
  aunt_of: 'aunt_of', uncle_of: 'uncle_of', cousin_of: 'cousin_of',
  grandfather_of: 'grandchild_of', grandmother_of: 'grandchild_of',
  child_of: 'parent_of',
  grandchild_of: 'grandfather_of',
  lives_in: 'residence_of',
  close_to: 'close_to',
};

/**
 * 生成简单 UUID
 */
function uid(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 8);
  return `${ts}-${rand}`;
}

/**
 * FamilyGraph — SQLite 图结构家族知识库
 *
 * 使用 sql.js（纯 JS 的 SQLite 实现）存储图数据库。
 * 节点表 (nodes) + 边表 (edges)，SQL 递归查询。
 *
 * v1.0 聚焦：自动提取 + 关系推断
 */
export class FamilyGraph implements FamilyGraphInterface {
  private db: any | null = null;
  private dbPath: string;
  private userNodeId: string | null = null;
  /** P4: 批量落盘 — 减少IO */
  private _dirty = false;
  private _saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? DEFAULT_DB_PATH;
  }

  async initialize(): Promise<void> {
    const SQL = await initSqlJs();
    const dir = dirname(this.dbPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    if (existsSync(this.dbPath)) {
      const buffer = readFileSync(this.dbPath);
      this.db = new SQL.Database(buffer);
    } else {
      this.db = new SQL.Database();
    }

    this.run(`
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        aliases TEXT DEFAULT '[]',
        properties TEXT DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.run(`
      CREATE TABLE IF NOT EXISTS edges (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        properties TEXT DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (source_id) REFERENCES nodes(id),
        FOREIGN KEY (target_id) REFERENCES nodes(id)
      )
    `);
    this.run('CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type)');
    this.run('CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name)');
    this.run('CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source_id)');
    this.run('CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_id)');
    this.run('CREATE INDEX IF NOT EXISTS idx_edges_relation ON edges(relation)');

    this.markDirty();
  }

  async addNode(node: GraphNode): Promise<void> {
    this.run(
      'INSERT OR IGNORE INTO nodes (id, type, name, aliases, properties, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        node.id,
        node.type,
        node.name,
        JSON.stringify(node.aliases ?? []),
        JSON.stringify(node.properties ?? {}),
        new Date().toISOString(),
        new Date().toISOString(),
      ]
    );
    this.markDirty(true);
  }

  async addEdge(edge: GraphEdge): Promise<void> {
    this.run(
      'INSERT OR IGNORE INTO edges (id, source_id, target_id, relation, properties, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        edge.id ?? uid(),
        edge.source_id,
        edge.target_id,
        edge.relation,
        JSON.stringify(edge.properties ?? {}),
        new Date().toISOString(),
        new Date().toISOString(),
      ]
    );
    this.markDirty(true);
  }

  async findRelated(entityName: string, relation?: string): Promise<GraphQueryResult[]> {
    return findRelatedWithContext(this.buildCoreOrchestrationContext(), entityName, relation);
  }

  async findPath(sourceName: string, targetName: string): Promise<GraphPath | null> {
    return findPathWithContext(this.buildCoreOrchestrationContext(), sourceName, targetName);
  }

  async integrateFromEntity(entities: EntityGene[], rawInput: string, selfName?: string): Promise<InferenceResult> {
    return integrateFromEntityWithContext(
      this.buildCoreOrchestrationContext(),
      entities,
      rawInput,
      KINSHIP_MAP,
      REVERSE_RELATION,
      selfName,
    );
  }

  async correctRelation(source: string, target: string, correctRelation: string): Promise<void> {
    await correctRelationWithContext(
      this.buildCoreOrchestrationContext(),
      source,
      target,
      correctRelation,
      REVERSE_RELATION,
    );
  }

  async addFamilyMember(name: string, relation: string, aliases?: string[]): Promise<void> {
    await addFamilyMemberWithContext(
      this.buildCoreOrchestrationContext(),
      name,
      relation,
      REVERSE_RELATION,
      aliases,
    );
  }

  /**
   * 整合社交关系到图谱（与 integrateFromEntity 互补——它处理家族关系，这个处理社交关系）
   *
   * 当 chat.ts 中的 RelationshipExtractor 检测到非家庭人士时调用此方法。
   * 同一人可同时拥有家族边（妈妈）和社交边（同事）——两边不冲突。
   * 家族主线和社交副线彼此独立，但在同一张图中可交叉引用。
   */
  async integrateSocialRelation(personName: string, relationType: string, rawInput: string): Promise<InferenceResult> {
    return integrateSocialRelationWithContext(this.buildEdgeOrchestrationContext(), personName, relationType, SOCIAL_REVERSE);
  }

  /**
   * 🔄 社交→家族升级：当一个人已存在于社交图谱（acquaintance_of 等社交边），
   * 但当前对话检测到家庭关系（如"熊勇是我表弟"→ 表弟=兄弟）时，
   * 添加家族边而不删除社交边（同一人可兼具双重身份——既是同事又是亲戚）。
   *
   * @param personName 人名
   * @param familyRelation 家族关系值（如 '兄弟', '配偶', '子女'）
   * @param context 上下文备注
   */
  async promoteSocialToFamily(personName: string, familyRelation: string, context?: string): Promise<void> {
    await promoteSocialToFamilyWithContext(this.buildEdgeOrchestrationContext(), personName, familyRelation, REVERSE_RELATION);
  }

  /**
   * 🔗 FIX-4: 添加两个第三方人物之间的直接关系边（非"我"相关的 person→person 边）
   * 例如: 熊梓铭 -child_of-> 熊勇, 王全芬 -spouse_of-> 熊勇
   *
   * @param srcName 源人物名
   * @param relation 关系类型（child_of / spouse_of / sibling_of 等）
   * @param tgtName 目标人物名
   * @param context 上下文（可选，存到节点 properties）
   */
  async addPersonRelation(srcName: string, relation: string, tgtName: string, context?: string): Promise<void> {
    await addPersonRelationWithContext(this.buildEdgeOrchestrationContext(), srcName, relation, tgtName, REVERSE_RELATION, context);
  }

  /**
   * 获取社交关系摘要（与 getFamilySummary 互补，只返回非家庭关系）
   * 同一人若同时有家族边和社交边，在两个摘要中都会出现。
   */
  /** 更新人物节点的备注信息（从知识库合并时调用） */
  async updateNodeProperties(personName: string, props: Record<string, unknown>): Promise<void> {
    const node = this.findFirstNodeByNameAndType(personName, 'person');
    if (!node) return;
    const existingProps = JSON.parse(node.properties ?? '{}') as Record<string, unknown>;
    const merged = { ...existingProps, ...props };
    this.writeNodeProperties(node.id, merged, new Date().toISOString());
    this.markDirty();
  }

  async getSocialSummary(): Promise<{ connections: Array<{ name: string; relation_to_user: string; note?: string }> }> {
    return getSocialSummaryWithContext(this.buildEdgeOrchestrationContext(), SOCIAL_MAP);
  }

  async getFamilySummary(): Promise<FamilySummary> {
    return getFamilySummaryWithContext(this.buildEdgeOrchestrationContext());
  }

  // ─── 辅助方法 ───

  /** 社交关系 → 中文描述 */
  private describeSocialRelation(rel: string): string {
    const map: Record<string, string> = {
      colleague_of: '同事', classmate_of: '同学', roommate_of: '室友',
      boss_of: '老板/上级', subordinate_of: '下属/部下',
      client_of: '客户', friend_of: '朋友', partner_of: '合伙人',
      neighbor_of: '邻居', teacher_of: '老师', student_of: '学生',
      doctor_of: '医生', consultant_of: '顾问',
      server_of: '服务方', acquaintance_of: '认识的人',
    };
    return map[rel] ?? rel;
  }

  private describeRelation(rel: string): string {
    const map: Record<string, string> = {
      mother_of: '母亲', father_of: '父亲',
      spouse_of: '配偶', sibling_of: '兄弟姐妹',
      aunt_of: '阿姨/姑姑', uncle_of: '舅舅/叔叔', cousin_of: '堂亲/表亲',
      child_of: '子女', grandfather_of: '爷爷', grandmother_of: '奶奶',
      grandchild_of: '孙辈', parent_of: '父母',
      lives_in: '居住在', close_to: '亲密',
    };
    return map[rel] ?? rel;
  }

  private run(sql: string, params?: unknown[]): void {
    if (!this.db) throw new Error('FamilyGraph not initialized. Call initialize() first.');
    this.db.run(sql, params);
  }

  private query<T = any>(sql: string, params?: unknown[]): T[] {
    if (!this.db) throw new Error('FamilyGraph not initialized. Call initialize() first.');
    const stmt = this.db.prepare(sql);
    if (params) stmt.bind(params);
    const results: T[] = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return results;
  }

  private findNodeIdsByName(name: string) {
    return findNodeIdsByName(this.query.bind(this), name);
  }

  private findNodesByName(name: string): FamilyNodeRow[] {
    return findNodesByName(this.query.bind(this), name);
  }

  private findNodeIdsByNameAndType(name: string, type: GraphNode['type']) {
    return findNodeIdsByNameAndType(this.query.bind(this), name, type);
  }

  private findFirstNodeByNameAndType(name: string, type: GraphNode['type']): FamilyNodeRow | null {
    return findFirstNodeByNameAndType(this.query.bind(this), name, type);
  }

  private findNodesByType(type: GraphNode['type']): FamilyNodeRow[] {
    return findNodesByType(this.query.bind(this), type);
  }

  private findAllNodes(): FamilyNodeRow[] {
    return findAllNodes(this.query.bind(this));
  }

  private countNodesByType(type: GraphNode['type']): number {
    return countNodesByType(this.query.bind(this), type);
  }

  private countEdges(): number {
    return countEdges(this.query.bind(this));
  }

  private hasEdgeRelation(sourceId: string, targetId: string, relation: string): boolean {
    return hasEdgeRelation(this.query.bind(this), sourceId, targetId, relation);
  }

  private getRelationsBetweenNodes(aId: string, bId: string): EdgeRelationRow[] {
    return getRelationsBetweenNodes(this.query.bind(this), aId, bId);
  }

  private getNamedRelationsForNode(nodeId: string): NamedRelationRow[] {
    return getNamedRelationsForNode(this.query.bind(this), nodeId);
  }

  private getRelatedNodeEdges(
    nodeId: string,
    direction: 'outgoing' | 'incoming',
    relation?: string,
  ): RelatedNodeEdgeRow[] {
    return getRelatedNodeEdges(this.query.bind(this), nodeId, direction, relation);
  }

  private getNeighborEdges(nodeId: string): RelatedNodeEdgeRow[] {
    return getNeighborEdges(this.query.bind(this), nodeId);
  }

  private findNodeNamesByType(type: GraphNode['type']): string[] {
    return findNodeNamesByType(this.query.bind(this), type);
  }

  private getRecentRelationLines(limit = 50): RelationLineRow[] {
    return getRecentRelationLines(this.query.bind(this), limit);
  }

  private writeNodeProperties(nodeId: string, properties: unknown, updatedAt: string): void {
    this.run('UPDATE nodes SET properties = ?, updated_at = ? WHERE id = ?',
      [JSON.stringify(properties), updatedAt, nodeId]);
  }

  private deleteEdgesBetween(sourceId: string, targetId: string): void {
    this.run('DELETE FROM edges WHERE source_id = ? AND target_id = ?', [sourceId, targetId]);
  }

  private deleteEdgesForNode(nodeId: string): void {
    this.run('DELETE FROM edges WHERE source_id = ? OR target_id = ?', [nodeId, nodeId]);
  }

  private deleteNodeById(nodeId: string): void {
    this.run('DELETE FROM nodes WHERE id = ?', [nodeId]);
  }

  private insertEdgeRecord(sourceId: string, targetId: string, relation: string, createdAt: string): void {
    this.run(
      'INSERT INTO edges (id, source_id, target_id, relation, properties, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [uid(), sourceId, targetId, relation, '{}', createdAt, createdAt],
    );
  }

  private buildEdgeOrchestrationContext() {
    return {
      getUserNodeId: () => this.userNodeId,
      setUserNodeId: (nodeId: string) => { this.userNodeId = nodeId; },
      findNodeIdsByName: (name: string) => this.findNodeIdsByName(name),
      findNodeIdsByNameAndType: (name: string, type: 'person' | 'place' | 'object' | 'concept') =>
        this.findNodeIdsByNameAndType(name, type),
      findAllNodes: () => this.findAllNodes(),
      getRelationsBetweenNodes: (aId: string, bId: string) => this.getRelationsBetweenNodes(aId, bId),
      hasEdgeRelation: (sourceId: string, targetId: string, relation: string) =>
        this.hasEdgeRelation(sourceId, targetId, relation),
      addNode: (node: { id: string; type: 'person' | 'place' | 'object' | 'concept'; name: string; aliases?: string[] }) =>
        this.addNode(node),
      addEdge: (edge: { id: string; source_id: string; target_id: string; relation: string }) =>
        this.addEdge(edge),
      updatePersonProfile: (personName: string, updates: Record<string, unknown>) =>
        this.updatePersonProfile(personName, updates as Partial<PersonProfile>),
      getFullProfile: (personName: string) => this.getFullProfile(personName),
      describeRelation: (rel: string) => this.describeRelation(rel),
      describeSocialRelation: (rel: string) => this.describeSocialRelation(rel),
      uid: () => uid(),
    };
  }

  private buildCoreOrchestrationContext() {
    return {
      getUserNodeId: () => this.userNodeId,
      setUserNodeId: (nodeId: string) => { this.userNodeId = nodeId; },
      findNodeIdsByName: (name: string) => this.findNodeIdsByName(name),
      findNodesByName: (name: string) => this.findNodesByName(name),
      getRelatedNodeEdges: (nodeId: string, direction: 'outgoing' | 'incoming', relation?: string) =>
        this.getRelatedNodeEdges(nodeId, direction, relation),
      getNeighborEdges: (nodeId: string) => this.getNeighborEdges(nodeId),
      hasEdgeRelation: (sourceId: string, targetId: string, relation: string) =>
        this.hasEdgeRelation(sourceId, targetId, relation),
      addNode: (node: { id: string; type: 'person' | 'place' | 'object' | 'concept'; name: string; aliases?: string[] }) =>
        this.addNode(node),
      addEdge: (edge: { id: string; source_id: string; target_id: string; relation: string }) =>
        this.addEdge(edge),
      deleteEdgesBetween: (sourceId: string, targetId: string) => {
        this.deleteEdgesBetween(sourceId, targetId);
        this.markDirty();
      },
      updatePersonProfile: (personName: string, updates: Record<string, unknown>) =>
        this.updatePersonProfile(personName, updates as Partial<PersonProfile>),
      describeRelation: (rel: string) => this.describeRelation(rel),
      uid: () => uid(),
    };
  }

  /** 标记脏数据（500ms聚合落盘，平衡IO与可靠性） */
  private markDirty(immediate = false): void {
    this._dirty = true;
    if (immediate) { this.flush(); return; }
    if (!this._saveTimer) {
      this._saveTimer = setTimeout(() => this.flush(), 500);
    }
  }

  /** P4: 强制立即落盘 */
  private flush(): void {
    if (!this._dirty || !this.db) return;
    try {
      const data = this.db.export();
      const buffer = Buffer.from(data);
      writeFileSync(this.dbPath, buffer);
      this._dirty = false;
    } catch (err) {
      console.error('[FamilyGraph] 落盘失败:', err);
    }
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
  }

  /** P4: 显式触发落盘（关闭前调用） */
  async flushAll(): Promise<void> {
    this.flush();
  }

  // ── P1: 人物画像 ──

  /**
   * 获取人物画像
   */
  getPersonProfile(personName: string): PersonProfile | null {
    return getPersonProfileWithContext(this.buildProfileStateContext(), personName);
  }

  /**
   * 更新或创建人物画像
   *
   * SP2-3: 新增冲突检测 — 检测到关键字段矛盾时保留双版本+标记冲突
   * v1.1: 支持 dossier 6 模块结构化更新 + pending 待确认机制
   */
  async updatePersonProfile(personName: string, updates: Partial<PersonProfile>): Promise<void> {
    await updatePersonProfileWithContext(this.buildProfileStateContext(), personName, updates);
  }

  /**
   * v1.1: 添加记忆锚点（Top-5，满5自动淘汰最旧）
   */
  async addMemoryAnchor(personName: string, diamondId: string): Promise<void> {
    await addMemoryAnchorWithContext(this.buildProfileOrchestrationContext(), personName, diamondId);
  }

  /**
   * v1.1: 获取完整结构化档案
   */
  getFullProfile(personName: string): PersonDossier | null {
    return getFullProfileWithContext(this.buildProfileStateContext(), personName);
  }

  /**
   * v1.1: 迁移所有存量人物画像到 dossier 结构（幂等）
   */
  async migrateProfilesToDossier(): Promise<{ total: number; migrated: number; errors: number }> {
    return migrateProfilesToDossierWithContext(this.buildProfileOrchestrationContext());
  }

  /**
   * v1.1: 添加待确认条目（30 天 TTL）
   */
  async addPendingItem(personName: string, field: string, value: string, source: string): Promise<void> {
    await this.addPendingItems(personName, [{ field, value, source }]);
  }

  async addPendingItems(personName: string, items: PendingItemInput[]): Promise<void> {
    await addPendingItemsWithContext(this.buildProfileStateContext(), personName, items);
  }

  /**
   * v1.1: 清理 30 天以上未确认的 pending 条目
   */
  cleanExpiredPendingItems(): number {
    return cleanExpiredPendingItemsWithContext(this.buildProfileOrchestrationContext());
  }

  /**
   * v1.1: 从对话文本中提取人物档案信息（ProfileExtractor）
   * 规则：
   *   - 履历/特质类（traits/interests）：只追加不覆盖
   *   - 基础信息/关系类（occupation/relation_to_user）：仅高置信度可覆盖
   *   - 冲突信息：标记为 pending 而非直接覆盖
   *
   * @param personName 目标人物名
   * @param conversationText 对话原文（用于提取上下文）
   * @returns 本次提取到的字段数
   */
  async extractProfileFromText(personName: string, conversationText: string): Promise<number> {
    return extractProfileFromTextWithContext(this.buildProfileOrchestrationContext(), personName, conversationText);
  }

  /**
   * v1.1: 全量补全缺失的反向边
   * 遍历所有边，确保有正向边必有反向边，无单向断链
   */
  completeReverseEdges(): { completed: number; errors: number } {
    return completeReverseEdgesWithContext(
      this.buildMaintenanceOrchestrationContext(),
      REVERSE_RELATION,
      SOCIAL_REVERSE,
    );
  }

  /**
   * v1.1: 从备份文件恢复图谱（轻量回滚）
   * 恢复前自动备份当前版本，恢复后自行校验完整性
   */
  async restoreFromBackup(backupPath: string): Promise<{ success: boolean; error?: string; preBackupPath?: string; verified: boolean }> {
    return restoreFromBackupWithContext(this.buildMaintenanceOrchestrationContext(), backupPath);
  }

  /**
   * v1.1: 获取备份状态统计
   */
  getBackupStats(): { personCount: number; edgeCount: number; reverseEdgeRatio: number } {
    return getBackupStatsWithContext(this.buildMaintenanceOrchestrationContext());
  }

  /**
   * v1.1: 使用 EntityValidator 校验档案字段
   */
  validateDossierField(field: string, value: string): { valid: boolean; reason?: string } {
    switch (field) {
      case 'name': return validatePersonName(value);
      case 'relation': return validateRelationType(value);
      case 'gender':
        if (value && !['男', '女', '未知'].includes(value)) return { valid: false, reason: '性别只能为男/女/未知' };
        return { valid: true };
      case 'traits':
        if (value && value.length > 10) return { valid: false, reason: '性格标签过长' };
        return { valid: true };
      default:
        if (value && value.length > 200) return { valid: false, reason: '字段值超过200字符' };
        return { valid: true };
    }
  }

  /**
   * 获取人物画像摘要（用于对话注入）
   */
  getPersonSummary(personName: string): string | null {
    return getPersonSummaryWithContext(this.buildReadModelContext(), personName);
  }

  /**
   * P0-3: 获取所有已知人员姓名（用于幻觉校验）
   */
  getAllPersonNames(): string[] {
    return getAllPersonNamesWithContext(this.buildReadModelContext());
  }

  /**
   * S2-3: 清洗关系词脏节点
   * 删除「老公/老婆/爸爸/妈妈/同事/朋友」等关系词被误作为人名创建的节点
   */
  async cleanDirtyNodes(): Promise<number> {
    return cleanDirtyNodesWithContext(this.buildMaintenanceOrchestrationContext());
  }

  /**
   * S2-3: 检索人物时联动返回档案 + 关联记忆
   * 返回人物画像 + 关联的 edges 列表（供 chat.ts 构建检索）
   */
  searchPersonWithMemories(personName: string): {
    profile: PersonProfile | null;
    relations: Array<{ name: string; relation: string }>;
  } {
    return searchPersonWithMemoriesWithContext(this.buildReadModelContext(), personName);
  }

  /**
   * S2-3: 特征独立建边
   * 为人物外貌/身体特征创建独立的 object 节点并关联
   */
  async addFeatureEdge(personName: string, featureName: string, featureType: 'appearance' | 'body' | 'style' | 'trait'): Promise<void> {
    await addFeatureEdgeWithContext(
      this.buildMaintenanceOrchestrationContext(),
      personName,
      featureName,
      featureType,
    );
  }

  // ════════════════════════════════════════════════════════════
  // 双库统一兼容层（返回 entity_relations 兼容格式）
  // ════════════════════════════════════════════════════════════

  /**
   * 获取指定人物的关联人物（兼容 entity_relations 格式）
   * 返回 {name, relation, strength}[] 格式
   */
  getRelatedPersons(personName: string): Array<{ name: string; relation: string; strength: number }> {
    return getRelatedPersonsWithContext(this.buildReadModelContext(), personName);
  }

  /**
   * 批量获取关联人物（兼容 findRelatedEntities 格式）
   * 对每个实体名查 FamilyGraph 并合并结果
   */
  getRelatedPersonsBatch(entityNames: string[], minStrength = 0.3): Array<{ name: string; relation: string; strength: number }> {
    return getRelatedPersonsBatchWithContext(this.buildReadModelContext(), entityNames, minStrength);
  }

  /**
   * N跳关联人物检索（兼容 findRelatedEntitiesN 格式）
   */
  getRelatedPersonsN(entityNames: string[], maxHops: 1|2|3 = 1, minStrength = 0.3): Array<{ name: string; relation: string; strength: number; hop: number }> {
    return getRelatedPersonsNWithContext(this.buildReadModelContext(), entityNames, maxHops, minStrength);
  }

  /**
   * 获取图谱统计信息（用于健康检查）
   */
  getStats(): { personCount: number; edgeCount: number; locationCount: number; objectCount: number } {
    return getStatsWithContext(this.buildReadModelContext());
  }

  /**
   * 获取所有边摘要（用于 debug API）
   */
  getAllEdgesSummary(): Array<{ entityA: string; entityB: string; relation: string; strength: number }> {
    return getAllEdgesSummaryWithContext(this.buildReadModelContext());
  }

  private buildReadModelContext() {
    return {
      getPersonProfile: (personName: string) => this.getPersonProfile(personName),
      findNodeIdsByNameAndType: (name: string, type: 'person' | 'place' | 'object' | 'concept') =>
        this.findNodeIdsByNameAndType(name, type),
      getNamedRelationsForNode: (nodeId: string) => this.getNamedRelationsForNode(nodeId),
      findNodeNamesByType: (type: 'person' | 'place' | 'object' | 'concept') =>
        this.findNodeNamesByType(type),
      countNodesByType: (type: 'person' | 'place' | 'object' | 'concept') =>
        this.countNodesByType(type),
      countEdges: () => this.countEdges(),
      getRecentRelationLines: (limit?: number) => this.getRecentRelationLines(limit),
    };
  }

  private buildProfileOrchestrationContext() {
    const profileStateContext = this.buildProfileStateContext();
    return {
      ...profileStateContext,
      findPersonNodes: () => this.findNodesByType('person'),
      getPersonProfile: (name: string) => this.getPersonProfile(name),
      getFullProfile: (name: string) => this.getFullProfile(name),
      updatePersonProfile: (name: string, updates: Partial<PersonProfile>) => this.updatePersonProfile(name, updates),
      addPendingItems: (name: string, items: PendingItemInput[]) => this.addPendingItems(name, items),
    };
  }

  private buildProfileStateContext() {
    return {
      findFirstPersonNode: (name: string) => this.findFirstNodeByNameAndType(name, 'person'),
      writeNodeProperties: (nodeId: string, properties: unknown, updatedAt: string) =>
        this.writeNodeProperties(nodeId, properties, updatedAt),
      markDirty: (immediate?: boolean) => this.markDirty(immediate),
    };
  }

  private buildMaintenanceOrchestrationContext() {
    return {
      findNodeIdsByNameAndType: (name: string, type: 'person' | 'place' | 'object' | 'concept') =>
        this.findNodeIdsByNameAndType(name, type),
      getPersonProfile: (personName: string) => this.getPersonProfile(personName),
      deleteEdgesForNode: (nodeId: string) => this.deleteEdgesForNode(nodeId),
      deleteNode: (nodeId: string) => this.deleteNodeById(nodeId),
      markDirty: (immediate?: boolean) => this.markDirty(immediate),
      log: (message: string) => console.log(message),
      uid: () => uid(),
      addNode: (node: { id: string; type: 'person' | 'place' | 'object' | 'concept'; name: string; aliases?: string[] }) =>
        this.addNode(node),
      addEdge: (edge: { id: string; source_id: string; target_id: string; relation: string }) =>
        this.addEdge(edge),
      hasEdgeRelation: (sourceId: string, targetId: string, relation: string) =>
        this.hasEdgeRelation(sourceId, targetId, relation),
      listReverseEdgeCandidates: () => listReverseEdgeCandidates(this.query.bind(this)),
      insertReverseEdge: (sourceId: string, targetId: string, relation: string, createdAt: string) =>
        this.insertEdgeRecord(sourceId, targetId, relation, createdAt),
      countNodesByType: (type: 'person' | 'place' | 'object' | 'concept') => this.countNodesByType(type),
      countEdges: () => this.countEdges(),
      countReverseEdgePairs: () => countReverseEdgePairs(this.query.bind(this)),
      countDistinctDirectedPairs: () => countDistinctDirectedPairs(this.query.bind(this)),
      getDbPath: () => this.dbPath,
      exportDatabase: () => {
        if (!this.db) throw new Error('FamilyGraph not initialized. Call initialize() first.');
        return this.db.export();
      },
      loadDatabaseFromBuffer: async (buffer: Uint8Array) => {
        const SQL = await initSqlJs();
        this.db = new SQL.Database(buffer);
      },
    };
  }
}
