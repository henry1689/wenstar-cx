// @ts-ignore - sql.js ships its own types via dist/sql-wasm.js
import initSqlJs from 'sql.js';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { PersonProfile } from './FamilyGraphProfileHelpers.js';
import type { ReverseEdgeCandidateRow } from './FamilyGraphQueryHelpers.js';

type GraphEntityNodeType = 'person' | 'place' | 'object' | 'concept';

export interface MaintenanceOrchestrationContext {
  findNodeIdsByNameAndType(name: string, type: GraphEntityNodeType): Array<{ id: string }>;
  getPersonProfile(personName: string): PersonProfile | null;
  deleteEdgesForNode(nodeId: string): void;
  deleteNode(nodeId: string): void;
  markDirty(immediate?: boolean): void;
  log(message: string): void;
  uid(): string;
  addNode(node: { id: string; type: GraphEntityNodeType; name: string; aliases?: string[] }): Promise<void>;
  addEdge(edge: { id: string; source_id: string; target_id: string; relation: string }): Promise<void>;
  hasEdgeRelation(sourceId: string, targetId: string, relation: string): boolean;
  listReverseEdgeCandidates(): ReverseEdgeCandidateRow[];
  insertReverseEdge(sourceId: string, targetId: string, relation: string, createdAt: string): void;
  countNodesByType(type: GraphEntityNodeType): number;
  countEdges(): number;
  countReverseEdgePairs(): number;
  countDistinctDirectedPairs(): number;
  getDbPath(): string;
  exportDatabase(): Uint8Array;
  loadDatabaseFromBuffer(buffer: Uint8Array): Promise<void>;
}

const DIRTY_WORDS = [
  '老公', '老婆', '爸爸', '妈妈', '爷爷', '奶奶', '外公', '外婆',
  '哥哥', '弟弟', '姐姐', '妹妹', '儿子', '女儿', '同事', '同学', '朋友', '室友',
  '老板', '上司', '领导', '客户', '老师', '医生', '邻居', '合伙人',
];

function isEmptyDirtyProfile(profile: PersonProfile | null): boolean {
  return Boolean(
    profile
      && !profile.appearance
      && !profile.body_features
      && !profile.occupation
      && !profile.traits?.length
      && !profile.description
      && !profile.interests?.length,
  );
}

export async function cleanDirtyNodesWithContext(
  ctx: MaintenanceOrchestrationContext,
): Promise<number> {
  let cleaned = 0;

  for (const word of DIRTY_WORDS) {
    const nodes = ctx.findNodeIdsByNameAndType(word, 'person');
    for (const node of nodes) {
      const profile = ctx.getPersonProfile(word);
      if (!isEmptyDirtyProfile(profile)) continue;
      ctx.deleteEdgesForNode(node.id);
      ctx.deleteNode(node.id);
      cleaned++;
    }
  }

  if (cleaned > 0) {
    ctx.log(`[FamilyGraph] 清洗 ${cleaned} 个脏节点`);
    ctx.markDirty(true);
  }

  return cleaned;
}

export async function addFeatureEdgeWithContext(
  ctx: MaintenanceOrchestrationContext,
  personName: string,
  featureName: string,
  featureType: 'appearance' | 'body' | 'style' | 'trait',
): Promise<void> {
  const personNodes = ctx.findNodeIdsByNameAndType(personName, 'person');
  if (personNodes.length === 0) return;
  const personId = personNodes[0].id;

  const featureNodes = ctx.findNodeIdsByNameAndType(featureName, 'object');
  let featureId: string;
  if (featureNodes.length > 0) {
    featureId = featureNodes[0].id;
  } else {
    featureId = ctx.uid();
    await ctx.addNode({ id: featureId, type: 'object', name: featureName });
  }

  const relation = featureType === 'appearance'
    ? 'has_appearance'
    : featureType === 'body'
      ? 'has_body_feature'
      : featureType === 'style'
        ? 'has_style'
        : 'has_trait';

  if (ctx.hasEdgeRelation(personId, featureId, relation)) return;
  await ctx.addEdge({ id: ctx.uid(), source_id: personId, target_id: featureId, relation });
  ctx.log(`[FamilyGraph] 特征建边: ${personName} -${relation}-> ${featureName}`);
}

export function completeReverseEdgesWithContext(
  ctx: MaintenanceOrchestrationContext,
  reverseRelationMap: Record<string, string>,
  socialReverseMap: Record<string, string>,
): { completed: number; errors: number } {
  let completed = 0;
  let errors = 0;

  for (const edge of ctx.listReverseEdgeCandidates()) {
    const reverseRel = reverseRelationMap[edge.relation] || socialReverseMap[edge.relation];
    if (!reverseRel || reverseRel === edge.relation) continue;
    if (ctx.hasEdgeRelation(edge.target_id, edge.source_id, reverseRel)) continue;

    try {
      ctx.insertReverseEdge(edge.target_id, edge.source_id, reverseRel, new Date().toISOString());
      completed++;
    } catch {
      errors++;
    }
  }

  if (completed > 0) {
    ctx.markDirty(true);
    ctx.log(`[FamilyGraph] 反向边补全: ${completed} 条新增, ${errors} 错误`);
  }

  return { completed, errors };
}

export function getBackupStatsWithContext(
  ctx: MaintenanceOrchestrationContext,
): { personCount: number; edgeCount: number; reverseEdgeRatio: number } {
  const personCount = ctx.countNodesByType('person');
  const edgeCount = ctx.countEdges();
  const bothCount = ctx.countReverseEdgePairs();
  const pairCount = ctx.countDistinctDirectedPairs() || 1;

  return {
    personCount,
    edgeCount,
    reverseEdgeRatio: Math.round((bothCount / Math.max(1, pairCount)) * 100) / 100,
  };
}

export async function restoreFromBackupWithContext(
  ctx: MaintenanceOrchestrationContext,
  backupPath: string,
): Promise<{ success: boolean; error?: string; preBackupPath?: string; verified: boolean }> {
  const dbPath = ctx.getDbPath();
  const preBackupPath = `${dbPath}.pre-restore.${Date.now()}.bak`;

  try {
    writeFileSync(preBackupPath, Buffer.from(ctx.exportDatabase()));
  } catch (error) {
    return { success: false, error: `当前版本备份失败: ${error}`, preBackupPath, verified: false };
  }

  if (!existsSync(backupPath)) {
    return { success: false, error: '备份文件不存在', preBackupPath, verified: false };
  }

  try {
    const SQL = await initSqlJs();
    const backupData = readFileSync(backupPath);
    const testDb = new SQL.Database(backupData);
    const nodes = testDb.exec('SELECT COUNT(*) as cnt FROM nodes');
    const nodeCount = nodes[0]?.values[0]?.[0] || 0;
    testDb.close();
    if (nodeCount === 0) {
      return { success: false, error: '备份文件无效（nodes 表为空）', preBackupPath, verified: false };
    }
  } catch (error) {
    return { success: false, error: `备份文件不可读: ${error}`, preBackupPath, verified: false };
  }

  try {
    copyFileSync(backupPath, dbPath);
    await ctx.loadDatabaseFromBuffer(readFileSync(dbPath));
    ctx.log(`[FamilyGraph] 已从备份恢复: ${backupPath}`);
  } catch (error) {
    return { success: false, error: `恢复失败: ${error}`, preBackupPath, verified: false };
  }

  return { success: true, preBackupPath, verified: true };
}
