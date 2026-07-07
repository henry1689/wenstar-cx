import type { FamilyNodeRow, EdgeRelationRow } from './FamilyGraphQueryHelpers.js';
import { buildDossierFromFlat } from './FamilyGraphProfileHelpers.js';
import { ensureStructuredFamilyNetwork, mergeFamilyNetworkMembers, type FamilyNetworkLike } from './FamilyNetworkParser.js';
import type { PersonDossier, PersonProfile } from './FamilyGraphProfileHelpers.js';
import type { FamilySummary, InferenceResult } from './types/graph.js';

export interface EdgeOrchestrationContext {
  getUserNodeId(): string | null;
  setUserNodeId(nodeId: string): void;
  findNodeIdsByName(name: string): Array<{ id: string }>;
  findNodeIdsByNameAndType(name: string, type: 'person' | 'place' | 'object' | 'concept'): Array<{ id: string }>;
  findAllNodes(): FamilyNodeRow[];
  getRelationsBetweenNodes(aId: string, bId: string): EdgeRelationRow[];
  hasEdgeRelation(sourceId: string, targetId: string, relation: string): boolean;
  addNode(node: { id: string; type: 'person' | 'place' | 'object' | 'concept'; name: string; aliases?: string[] }): Promise<void>;
  addEdge(edge: { id: string; source_id: string; target_id: string; relation: string }): Promise<void>;
  updatePersonProfile(personName: string, updates: Record<string, unknown>): Promise<void>;
  getFullProfile(personName: string): PersonDossier | null;
  describeRelation(rel: string): string;
  describeSocialRelation(rel: string): string;
  uid(): string;
}

const FAMILY_REL_TYPES = new Set([
  'mother_of', 'father_of', 'spouse_of', 'sibling_of', 'child_of',
  'grandfather_of', 'grandmother_of', 'parent_of', 'grandchild_of',
  'aunt_of', 'uncle_of', 'cousin_of',
]);

const INTERNAL_KINSHIP_MAP: Record<string, string> = {
  '配偶': 'spouse_of', '恋人': 'spouse_of',
  '父亲': 'father_of', '母亲': 'mother_of', '儿子': 'child_of', '女儿': 'child_of', '子女': 'child_of',
  '兄弟': 'sibling_of', '姐妹': 'sibling_of',
  '姑姑': 'aunt_of', '阿姨': 'aunt_of', '姨妈': 'aunt_of',
  '舅舅': 'uncle_of', '叔叔': 'uncle_of',
  '堂姐': 'cousin_of', '表姐': 'cousin_of', '堂妹': 'cousin_of', '表妹': 'cousin_of',
  '堂哥': 'cousin_of', '表哥': 'cousin_of', '堂弟': 'cousin_of', '表弟': 'cousin_of', '表亲': 'cousin_of',
  '祖父': 'grandfather_of', '祖母': 'grandmother_of',
  '公婆': 'parent_of', '岳父母': 'parent_of',
};

function appendUnique(entries: string[] | undefined, value: string): string[] {
  const next = [...(entries || [])];
  if (!next.includes(value)) next.push(value);
  return next;
}

function ensurePersonDossier(ctx: EdgeOrchestrationContext, personName: string): PersonDossier {
  return ctx.getFullProfile(personName) ?? buildDossierFromFlat({
    name: personName,
    relation_to_user: '',
    last_mentioned: '',
    mention_count: 0,
  } as Partial<PersonProfile>, {});
}

function invertSpouseLabel(label: string | undefined): string {
  if (label === '老婆' || label === '妻子') return '老公';
  if (label === '老公' || label === '丈夫') return '老婆';
  return '配偶';
}

function normalizeCousinLabel(label: string | undefined): string {
  if (label && ['堂姐', '表姐', '堂妹', '表妹', '堂哥', '表哥', '堂弟', '表弟', '表亲'].includes(label)) return label;
  return '表亲';
}

function normalizeAuntLabel(label: string | undefined): string {
  if (label && ['姑姑', '阿姨', '姨妈'].includes(label)) return label === '姨妈' ? '阿姨' : label;
  return '阿姨';
}

function normalizeUncleLabel(label: string | undefined): string {
  if (label && ['舅舅', '叔叔'].includes(label)) return label;
  return '叔叔';
}

function inferGender(dossier: PersonDossier | null | undefined): 'male' | 'female' | 'unknown' {
  const gender = dossier?.basicInfo?.gender;
  if (gender === '男') return 'male';
  if (gender === '女') return 'female';
  return 'unknown';
}

function inferJuniorRelativeLabel(elderLabel: string, juniorDossier: PersonDossier | null | undefined): string {
  const gender = inferGender(juniorDossier);
  if (elderLabel === '姑姑' || elderLabel === '叔叔') {
    if (gender === 'female') return '侄女';
    if (gender === 'male') return '侄子';
    return '侄辈';
  }
  if (gender === 'female') return '外甥女';
  if (gender === 'male') return '外甥';
  return '外甥辈';
}

function syncRelationIntoProfiles(
  ctx: EdgeOrchestrationContext,
  srcName: string,
  relation: string,
  tgtName: string,
  relationHint?: string,
): Promise<unknown[]> {
  const srcDossier = ensurePersonDossier(ctx, srcName);
  const tgtDossier = ensurePersonDossier(ctx, tgtName);
  const srcFamily = ensureStructuredFamilyNetwork(srcDossier.familyNetwork as FamilyNetworkLike) as NonNullable<PersonDossier['familyNetwork']>;
  const tgtFamily = ensureStructuredFamilyNetwork(tgtDossier.familyNetwork as FamilyNetworkLike) as NonNullable<PersonDossier['familyNetwork']>;
  const srcUpdates: Record<string, unknown> = {};
  const tgtUpdates: Record<string, unknown> = {};

  switch (relation) {
    case 'mother_of':
      srcFamily.children = appendUnique(srcFamily.children, `孩子${tgtName}`);
      tgtFamily.parents = appendUnique(tgtFamily.parents, `妈妈${srcName}`);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: '妈妈', side: 'unknown', generation: 'parent' },
      ]);
      srcUpdates.relation_to_user = `${tgtName}的妈妈`;
      tgtUpdates.relation_to_user = `${srcName}的孩子`;
      break;
    case 'father_of':
      srcFamily.children = appendUnique(srcFamily.children, `孩子${tgtName}`);
      tgtFamily.parents = appendUnique(tgtFamily.parents, `爸爸${srcName}`);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: '爸爸', side: 'unknown', generation: 'parent' },
      ]);
      srcUpdates.relation_to_user = `${tgtName}的爸爸`;
      tgtUpdates.relation_to_user = `${srcName}的孩子`;
      break;
    case 'child_of':
      srcFamily.parents = appendUnique(srcFamily.parents, `${tgtName}（家长）`);
      tgtFamily.children = appendUnique(tgtFamily.children, `${relationHint || '孩子'}${srcName}`);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        {
          name: srcName,
          relation: relationHint === '儿子' ? '儿子' : relationHint === '女儿' ? '女儿' : '孩子',
          side: 'unknown',
          generation: 'child',
        },
      ]);
      srcUpdates.relation_to_user = `${tgtName}的孩子`;
      tgtUpdates.relation_to_user = `${srcName}的家长`;
      break;
    case 'parent_of':
      srcFamily.children = appendUnique(srcFamily.children, `孩子${tgtName}`);
      tgtFamily.parents = appendUnique(tgtFamily.parents, `${srcName}（家长）`);
      srcUpdates.relation_to_user = `${tgtName}的家长`;
      tgtUpdates.relation_to_user = `${srcName}的孩子`;
      break;
    case 'spouse_of':
      srcFamily.spouse = `${relationHint || '配偶'}${tgtName}`;
      tgtFamily.spouse = `${invertSpouseLabel(relationHint)}${srcName}`;
      srcFamily.extendedMembers = mergeFamilyNetworkMembers(srcFamily.extendedMembers, [
        { name: tgtName, relation: relationHint === '老婆' || relationHint === '妻子' ? '老婆' : relationHint === '老公' || relationHint === '丈夫' ? '老公' : '家人', side: 'unknown', generation: 'peer' },
      ]);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: invertSpouseLabel(relationHint), side: 'unknown', generation: 'peer' },
      ]);
      srcUpdates.relation_to_user = `${tgtName}的配偶`;
      tgtUpdates.relation_to_user = `${srcName}的配偶`;
      break;
    case 'sibling_of':
      srcFamily.siblings = appendUnique(srcFamily.siblings, `${relationHint || '兄弟姐妹'}${tgtName}`);
      tgtFamily.siblings = appendUnique(tgtFamily.siblings, `兄弟姐妹${srcName}`);
      srcFamily.extendedMembers = mergeFamilyNetworkMembers(srcFamily.extendedMembers, [
        {
          name: tgtName,
          relation: relationHint === '哥哥' ? '哥哥' : relationHint === '弟弟' ? '弟弟' : relationHint === '姐姐' ? '姐姐' : relationHint === '妹妹' ? '妹妹' : '家人',
          side: 'unknown',
          generation: 'peer',
        },
      ]);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: '家人', side: 'unknown', generation: 'peer' },
      ]);
      srcUpdates.relation_to_user = `${tgtName}的兄弟姐妹`;
      tgtUpdates.relation_to_user = `${srcName}的兄弟姐妹`;
      break;
    case 'aunt_of': {
      const label = normalizeAuntLabel(relationHint);
      const inverseLabel = inferJuniorRelativeLabel(label, tgtDossier);
      srcFamily.extendedMembers = mergeFamilyNetworkMembers(srcFamily.extendedMembers, [
        { name: tgtName, relation: inverseLabel, side: label === '姑姑' ? 'paternal' : 'maternal', generation: 'child' },
      ]);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: label, side: label === '姑姑' ? 'paternal' : 'maternal', generation: 'extended' },
      ]);
      const sourceExtended = srcFamily.extended ? srcFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      const existingExtended = tgtFamily.extended ? tgtFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      if (!sourceExtended.includes(`${inverseLabel}${tgtName}`)) sourceExtended.push(`${inverseLabel}${tgtName}`);
      srcFamily.extended = sourceExtended.join('、');
      const raw = `${label}${srcName}`;
      if (!existingExtended.includes(raw)) existingExtended.push(raw);
      tgtFamily.extended = existingExtended.join('、');
      srcUpdates.relation_to_user = `${tgtName}的${label}`;
      tgtUpdates.relation_to_user = `${srcName}的${inverseLabel}`;
      break;
    }
    case 'uncle_of': {
      const label = normalizeUncleLabel(relationHint);
      const inverseLabel = inferJuniorRelativeLabel(label, tgtDossier);
      srcFamily.extendedMembers = mergeFamilyNetworkMembers(srcFamily.extendedMembers, [
        { name: tgtName, relation: inverseLabel, side: label === '叔叔' ? 'paternal' : 'maternal', generation: 'child' },
      ]);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: label, side: label === '叔叔' ? 'paternal' : 'maternal', generation: 'extended' },
      ]);
      const sourceExtended = srcFamily.extended ? srcFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      const existingExtended = tgtFamily.extended ? tgtFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      if (!sourceExtended.includes(`${inverseLabel}${tgtName}`)) sourceExtended.push(`${inverseLabel}${tgtName}`);
      srcFamily.extended = sourceExtended.join('、');
      const raw = `${label}${srcName}`;
      if (!existingExtended.includes(raw)) existingExtended.push(raw);
      tgtFamily.extended = existingExtended.join('、');
      srcUpdates.relation_to_user = `${tgtName}的${label}`;
      tgtUpdates.relation_to_user = `${srcName}的${inverseLabel}`;
      break;
    }
    case 'cousin_of': {
      const label = normalizeCousinLabel(relationHint);
      srcFamily.extendedMembers = mergeFamilyNetworkMembers(srcFamily.extendedMembers, [
        { name: tgtName, relation: label, side: 'unknown', generation: 'peer' },
      ]);
      tgtFamily.extendedMembers = mergeFamilyNetworkMembers(tgtFamily.extendedMembers, [
        { name: srcName, relation: label, side: 'unknown', generation: 'peer' },
      ]);
      const srcExtended = srcFamily.extended ? srcFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      const tgtExtended = tgtFamily.extended ? tgtFamily.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
      const srcRaw = `${label}${tgtName}`;
      const tgtRaw = `${label}${srcName}`;
      if (!srcExtended.includes(srcRaw)) srcExtended.push(srcRaw);
      if (!tgtExtended.includes(tgtRaw)) tgtExtended.push(tgtRaw);
      srcFamily.extended = srcExtended.join('、');
      tgtFamily.extended = tgtExtended.join('、');
      srcUpdates.relation_to_user = `${tgtName}的${label}`;
      tgtUpdates.relation_to_user = `${srcName}的${label}`;
      break;
    }
    default:
      return Promise.all([]);
  }

  srcDossier.familyNetwork = srcFamily;
  tgtDossier.familyNetwork = tgtFamily;
  srcUpdates.dossier = srcDossier;
  tgtUpdates.dossier = tgtDossier;

  return Promise.all([
    ctx.updatePersonProfile(srcName, srcUpdates),
    ctx.updatePersonProfile(tgtName, tgtUpdates),
  ]);
}

export async function integrateSocialRelationWithContext(
  ctx: EdgeOrchestrationContext,
  personName: string,
  relationType: string,
  reverseMap: Record<string, string>,
): Promise<InferenceResult> {
  const details: string[] = [];
  let nodesCreated = 0;
  let edgesCreated = 0;

  const COMMON_WORDS = new Set(['应该','时候','强度','索引','关联','相遇','相似','职责','储所','全长','公了','公桌','和种','史摘','和事','那那','白衬','鲁呢','段美','衣块','单员','明天','谢你','谢了','包子','公司']);
  if (personName.length === 2 && COMMON_WORDS.has(personName)) {
    details.push(`过滤非人名: ${personName}`);
    return { nodes_created: 0, edges_created: 0, details };
  }
  if (personName === '有人' || personName === '某人' || personName === '大家') {
    return { nodes_created: 0, edges_created: 0, details };
  }

  const userNodes = ctx.findNodeIdsByName('我');
  let userId: string;
  if (userNodes.length === 0) {
    userId = ctx.uid();
    await ctx.addNode({ id: userId, type: 'person', name: '我', aliases: ['我', '我自己'] });
    nodesCreated++;
  } else {
    userId = userNodes[0].id;
  }
  ctx.setUserNodeId(userId);

  const existing = ctx.findNodeIdsByName(personName);
  let personId: string;
  if (existing.length === 0) {
    personId = ctx.uid();
    await ctx.addNode({ id: personId, type: 'person', name: personName });
    nodesCreated++;
    details.push(`创建社交节点: ${personName}`);
    await ctx.updatePersonProfile(personName, {});
  } else {
    personId = existing[0].id;
  }

  if (relationType === 'acquaintance_of') {
    const hasFamily = ctx.getRelationsBetweenNodes(userId, personId)
      .some((edge) => FAMILY_REL_TYPES.has(edge.relation));
    if (hasFamily) {
      details.push(`跳过社交边（已有家族关系）: ${personName}`);
      return { nodes_created: 0, edges_created: 0, details };
    }
  }

  if (!ctx.hasEdgeRelation(userId, personId, relationType)) {
    await ctx.addEdge({ id: ctx.uid(), source_id: userId, target_id: personId, relation: relationType });
    edgesCreated++;
    details.push(`创建社交边: 我 --${relationType}--> ${personName}`);

    const reverseRel = reverseMap[relationType] || 'acquaintance_of';
    if (reverseRel && reverseRel !== relationType && !ctx.hasEdgeRelation(personId, userId, reverseRel)) {
      await ctx.addEdge({ id: ctx.uid(), source_id: personId, target_id: userId, relation: reverseRel });
      edgesCreated++;
      details.push(`创建反向社交边: ${personName} --${reverseRel}--> 我`);
    }
  } else {
    details.push(`社交边已存在: 我 --${relationType}--> ${personName}`);
  }

  return { nodes_created: nodesCreated, edges_created: edgesCreated, details };
}

export async function promoteSocialToFamilyWithContext(
  ctx: EdgeOrchestrationContext,
  personName: string,
  familyRelation: string,
  reverseMap: Record<string, string>,
): Promise<void> {
  const relation = INTERNAL_KINSHIP_MAP[familyRelation];
  if (!relation) return;

  const meNodes = ctx.findNodeIdsByNameAndType('我', 'person');
  if (meNodes.length === 0) return;
  const meId = meNodes[0].id;

  const personNodes = ctx.findNodeIdsByNameAndType(personName, 'person');
  if (personNodes.length === 0) {
    const pid = ctx.uid();
    await ctx.addNode({ id: pid, type: 'person', name: personName });
    await ctx.addEdge({ id: ctx.uid(), source_id: meId, target_id: pid, relation });
    const reverseRel = reverseMap[relation];
    if (reverseRel && reverseRel !== relation) {
      await ctx.addEdge({ id: ctx.uid(), source_id: pid, target_id: meId, relation: reverseRel });
    }
    console.log(`[FamilyPromote] 新建家族节点: ${personName} (${relation})`);
    return;
  }

  const personId = personNodes[0].id;
  if (ctx.hasEdgeRelation(meId, personId, relation)) return;
  const hasFamily = ctx.getRelationsBetweenNodes(meId, personId)
    .some((edge) => FAMILY_REL_TYPES.has(edge.relation));
  if (hasFamily) return;

  await ctx.addEdge({ id: ctx.uid(), source_id: meId, target_id: personId, relation });
  const reverseRel = reverseMap[relation];
  if (reverseRel && reverseRel !== relation) {
    await ctx.addEdge({ id: ctx.uid(), source_id: personId, target_id: meId, relation: reverseRel });
  }
  console.log(`[FamilyPromote] 升级: ${personName} 社交→家族 (${relation})`);
}

export async function addPersonRelationWithContext(
  ctx: EdgeOrchestrationContext,
  srcName: string,
  relation: string,
  tgtName: string,
  reverseMap: Record<string, string>,
  relationHint?: string,
): Promise<void> {
  const srcNodes = ctx.findNodeIdsByNameAndType(srcName, 'person');
  let srcId: string;
  if (srcNodes.length === 0) {
    srcId = ctx.uid();
    await ctx.addNode({ id: srcId, type: 'person', name: srcName });
    await ctx.updatePersonProfile(srcName, {});
    console.log(`[PersonRelation] 创建节点: ${srcName}`);
  } else {
    srcId = srcNodes[0].id;
  }

  const tgtNodes = ctx.findNodeIdsByNameAndType(tgtName, 'person');
  let tgtId: string;
  if (tgtNodes.length === 0) {
    tgtId = ctx.uid();
    await ctx.addNode({ id: tgtId, type: 'person', name: tgtName });
    await ctx.updatePersonProfile(tgtName, {});
    console.log(`[PersonRelation] 创建节点: ${tgtName}`);
  } else {
    tgtId = tgtNodes[0].id;
  }

  if (ctx.hasEdgeRelation(srcId, tgtId, relation)) {
    console.log(`[PersonRelation] 边已存在: ${srcName} --${relation}--> ${tgtName}`);
    await syncRelationIntoProfiles(ctx, srcName, relation, tgtName, relationHint);
    return;
  }

  await ctx.addEdge({ id: ctx.uid(), source_id: srcId, target_id: tgtId, relation });
  console.log(`[PersonRelation] 创建边: ${srcName} --${relation}--> ${tgtName}`);

  const reverseRel = reverseMap[relation];
  if (reverseRel && reverseRel !== relation && !ctx.hasEdgeRelation(tgtId, srcId, reverseRel)) {
    await ctx.addEdge({ id: ctx.uid(), source_id: tgtId, target_id: srcId, relation: reverseRel });
    console.log(`[PersonRelation] 创建反向边: ${tgtName} --${reverseRel}--> ${srcName}`);
  }

  await syncRelationIntoProfiles(ctx, srcName, relation, tgtName, relationHint);
}

export async function getSocialSummaryWithContext(
  ctx: EdgeOrchestrationContext,
  socialMap: Record<string, string>,
): Promise<{ connections: Array<{ name: string; relation_to_user: string; note?: string }> }> {
  const connections: Array<{ name: string; relation_to_user: string; note?: string }> = [];
  const meNodes = ctx.findNodeIdsByNameAndType('我', 'person');
  if (meNodes.length === 0) return { connections };
  const meId = meNodes[0].id;

  const nodes = ctx.findAllNodes();
  const socialTypes = new Set([...Object.values(socialMap), 'acquaintance_of']);
  for (const node of nodes) {
    if (!node.name || node.type !== 'person' || node.name === '我') continue;
    const edges = ctx.getRelationsBetweenNodes(node.id, meId);
    for (const edge of edges) {
      if (!socialTypes.has(edge.relation)) continue;
      const props = node.properties ? JSON.parse(node.properties) as { 备注?: string; context?: string } : {};
      connections.push({
        name: node.name,
        relation_to_user: ctx.describeSocialRelation(edge.relation),
        note: props.备注 || props.context || undefined,
      });
      break;
    }
  }
  return { connections };
}

export async function getFamilySummaryWithContext(ctx: EdgeOrchestrationContext): Promise<FamilySummary> {
  const members: FamilySummary['members'] = [];
  const locations = new Set<string>();
  const meNodes = ctx.findNodeIdsByNameAndType('我', 'person');
  if (meNodes.length === 0) return { members: [], locations: [] };
  const meId = meNodes[0].id;

  const nodes = ctx.findAllNodes();
  for (const node of nodes) {
    if (!node.name || !node.type) continue;
    if (node.type === 'person' && node.name !== '我') {
      const edges = ctx.getRelationsBetweenNodes(node.id, meId);
      const familyEdge = edges.find((edge) => FAMILY_REL_TYPES.has(edge.relation));
      if (!familyEdge) continue;
      members.push({
        name: node.name,
        relation_to_user: ctx.describeRelation(familyEdge.relation),
        aliases: JSON.parse(node.aliases ?? '[]'),
      });
    }
    if (node.type === 'place') {
      locations.add(node.name);
    }
  }

  return { members, locations: [...locations] };
}
