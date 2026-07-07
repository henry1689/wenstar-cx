import type { PersonProfile } from './FamilyGraphProfileHelpers.js';
import type { NamedRelationRow, RelationLineRow } from './FamilyGraphQueryHelpers.js';

export interface FamilyGraphReadModelContext {
  getPersonProfile(personName: string): PersonProfile | null;
  findNodeIdsByNameAndType(name: string, type: 'person' | 'place' | 'object' | 'concept'): Array<{ id: string }>;
  getNamedRelationsForNode(nodeId: string): NamedRelationRow[];
  findNodeNamesByType(type: 'person' | 'place' | 'object' | 'concept'): string[];
  countNodesByType(type: 'person' | 'place' | 'object' | 'concept'): number;
  countEdges(): number;
  getRecentRelationLines(limit?: number): RelationLineRow[];
}

const OUTGOING_PERSPECTIVE_RELATION: Record<string, string> = {
  mother_of: 'child_of',
  father_of: 'child_of',
  parent_of: 'child_of',
  child_of: 'parent_of',
  grandfather_of: 'grandchild_of',
  grandmother_of: 'grandchild_of',
  grandchild_of: 'grandparent_of',
  spouse_of: 'spouse_of',
  sibling_of: 'sibling_of',
  aunt_of: 'junior_relative',
  uncle_of: 'junior_relative',
  cousin_of: 'cousin_of',
  colleague_of: 'colleague_of',
  classmate_of: 'classmate_of',
  roommate_of: 'roommate_of',
  boss_of: 'subordinate_of',
  subordinate_of: 'boss_of',
  client_of: 'server_of',
  server_of: 'client_of',
  friend_of: 'friend_of',
  partner_of: 'partner_of',
  neighbor_of: 'neighbor_of',
  teacher_of: 'student_of',
  student_of: 'teacher_of',
  doctor_of: 'patient_of',
  patient_of: 'doctor_of',
  consultant_of: 'client_of',
  acquaintance_of: 'acquaintance_of',
};

function getProfileGender(profile: PersonProfile | null): 'male' | 'female' | 'unknown' {
  const gender = profile?.dossier?.basicInfo?.gender;
  if (gender === '男') return 'male';
  if (gender === '女') return 'female';
  return 'unknown';
}

function refineRoleFacingFamilyRelation(ctx: FamilyGraphReadModelContext, relatedName: string, relation: string): string {
  const gender = getProfileGender(ctx.getPersonProfile(relatedName));
  switch (relation) {
    case 'child_of':
      if (gender === 'female') return 'daughter';
      if (gender === 'male') return 'son';
      return 'child_of';
    case 'parent_of':
      if (gender === 'female') return 'mother_of';
      if (gender === 'male') return 'father_of';
      return 'parent_of';
    case 'spouse_of':
      if (gender === 'female') return 'wife';
      if (gender === 'male') return 'husband';
      return 'spouse_of';
    default:
      return relation;
  }
}

function normalizePerspectiveRelation(
  ctx: FamilyGraphReadModelContext,
  edge: NamedRelationRow,
): string {
  const normalized = edge.direction === 'incoming'
    ? edge.relation
    : (OUTGOING_PERSPECTIVE_RELATION[edge.relation] || edge.relation);
  return refineRoleFacingFamilyRelation(ctx, edge.name, normalized);
}

function relationSpecificityScore(relation: string): number {
  switch (relation) {
    case 'mother_of':
    case 'father_of':
    case 'daughter':
    case 'son':
    case 'wife':
    case 'husband':
    case 'spouse_of':
    case 'sibling_of':
    case 'aunt_of':
    case 'uncle_of':
    case 'cousin_of':
    case 'grandfather_of':
    case 'grandmother_of':
      return 5;
    case 'child_of':
    case 'parent_of':
    case 'grandchild_of':
    case 'grandparent_of':
    case 'junior_relative':
      return 4;
    default:
      return 2;
  }
}

export function getPersonSummaryWithContext(
  ctx: FamilyGraphReadModelContext,
  personName: string,
): string | null {
  const profile = ctx.getPersonProfile(personName);
  if (!profile) return null;

  const parts: string[] = [personName];
  if (profile.relation_to_user) parts.push(profile.relation_to_user);
  if (profile.occupation) parts.push(`做${profile.occupation}`);
  if (profile.traits && profile.traits.length > 0) parts.push(`性格${profile.traits.join('/')}`);
  return parts.join('，');
}

export function getAllPersonNamesWithContext(ctx: FamilyGraphReadModelContext): string[] {
  return ctx.findNodeNamesByType('person');
}

export function searchPersonWithMemoriesWithContext(
  ctx: FamilyGraphReadModelContext,
  personName: string,
): {
  profile: PersonProfile | null;
  relations: Array<{ name: string; relation: string }>;
} {
  const profile = ctx.getPersonProfile(personName);
  const relations: Array<{ name: string; relation: string }> = [];

  if (profile) {
    const nodes = ctx.findNodeIdsByNameAndType(personName, 'person');
    if (nodes.length > 0) {
      const relationIndex = new Map<string, { name: string; relation: string; score: number }>();
      for (const edge of ctx.getNamedRelationsForNode(nodes[0].id)) {
        const relation = normalizePerspectiveRelation(ctx, edge);
        const score = relationSpecificityScore(relation);
        const existing = relationIndex.get(edge.name);
        if (!existing || score > existing.score) {
          relationIndex.set(edge.name, { name: edge.name, relation, score });
        }
      }
      relations.push(...[...relationIndex.values()].map(({ name, relation }) => ({ name, relation })));
    }
  }

  return { profile, relations };
}

export function getRelatedPersonsWithContext(
  ctx: FamilyGraphReadModelContext,
  personName: string,
): Array<{ name: string; relation: string; strength: number }> {
  const relationIndex = new Map<string, { name: string; relation: string; strength: number; score: number }>();
  const nodes = ctx.findNodeIdsByNameAndType(personName, 'person');
  if (nodes.length === 0) return [];

  for (const edge of ctx.getNamedRelationsForNode(nodes[0].id)) {
    const relation = normalizePerspectiveRelation(ctx, edge);
    const score = relationSpecificityScore(relation);
    const existing = relationIndex.get(edge.name);
    if (!existing || score > existing.score) {
      relationIndex.set(edge.name, { name: edge.name, relation, strength: 1.0, score });
    }
  }

  return [...relationIndex.values()].map(({ name, relation, strength }) => ({ name, relation, strength }));
}

export function getRelatedPersonsBatchWithContext(
  ctx: FamilyGraphReadModelContext,
  entityNames: string[],
  minStrength = 0.3,
): Array<{ name: string; relation: string; strength: number }> {
  const results: Array<{ name: string; relation: string; strength: number }> = [];
  const seen = new Set<string>();

  for (const name of entityNames) {
    const relations = getRelatedPersonsWithContext(ctx, name);
    for (const relation of relations) {
      if (seen.has(relation.name) || relation.strength < minStrength) continue;
      seen.add(relation.name);
      results.push(relation);
    }
    if (seen.has(name) || !entityNames.includes(name)) continue;
    const profile = ctx.getPersonProfile(name);
    if (!profile?.relation_to_user) continue;
    seen.add(name);
    results.push({ name, relation: 'known_person', strength: 0.5 });
  }

  return results;
}

export function getRelatedPersonsNWithContext(
  ctx: FamilyGraphReadModelContext,
  entityNames: string[],
  maxHops: 1 | 2 | 3 = 1,
  minStrength = 0.3,
): Array<{ name: string; relation: string; strength: number; hop: number }> {
  const results: Array<{ name: string; relation: string; strength: number; hop: number }> = [];
  const seen = new Set<string>(entityNames);
  let currentLayer = entityNames.filter((name) => ctx.findNodeIdsByNameAndType(name, 'person').length > 0);
  let hop = 1;

  while (hop <= maxHops && currentLayer.length > 0 && results.length < 8) {
    const nextLayer: string[] = [];
    for (const name of currentLayer) {
      const relations = getRelatedPersonsWithContext(ctx, name);
      for (const relation of relations) {
        if (seen.has(relation.name)) continue;
        seen.add(relation.name);
        if (relation.strength < minStrength) continue;
        results.push({ ...relation, hop });
        nextLayer.push(relation.name);
        if (results.length >= 8) break;
      }
      if (results.length >= 8) break;
    }
    currentLayer = nextLayer;
    hop++;
  }

  return results;
}

export function getStatsWithContext(ctx: FamilyGraphReadModelContext): {
  personCount: number;
  edgeCount: number;
  locationCount: number;
  objectCount: number;
} {
  return {
    personCount: ctx.countNodesByType('person'),
    edgeCount: ctx.countEdges(),
    locationCount: ctx.countNodesByType('place'),
    objectCount: ctx.countNodesByType('object'),
  };
}

export function getAllEdgesSummaryWithContext(
  ctx: FamilyGraphReadModelContext,
): Array<{ entityA: string; entityB: string; relation: string; strength: number }> {
  return ctx.getRecentRelationLines().map((relation) => ({
    entityA: relation.entityA,
    entityB: relation.entityB,
    relation: relation.relation,
    strength: 1.0,
  }));
}
