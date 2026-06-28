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
      for (const edge of ctx.getNamedRelationsForNode(nodes[0].id)) {
        relations.push({ name: edge.name, relation: edge.relation });
      }
    }
  }

  return { profile, relations };
}

export function getRelatedPersonsWithContext(
  ctx: FamilyGraphReadModelContext,
  personName: string,
): Array<{ name: string; relation: string; strength: number }> {
  const results: Array<{ name: string; relation: string; strength: number }> = [];
  const nodes = ctx.findNodeIdsByNameAndType(personName, 'person');
  if (nodes.length === 0) return results;

  for (const edge of ctx.getNamedRelationsForNode(nodes[0].id)) {
    results.push({ name: edge.name, relation: edge.relation, strength: 1.0 });
  }

  return results;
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
