import type { GraphNode } from './types/graph.js';

export type FamilyGraphQuery = <T = any>(sql: string, params?: unknown[]) => T[];

export type FamilyNodeRow = {
  id: string;
  name?: string;
  type?: GraphNode['type'];
  properties?: string | null;
  aliases?: string | null;
  nid?: string;
  ntype?: GraphNode['type'];
  nname?: string;
};

export type CountRow = { cnt: number };
export type NodeIdRow = { id: string };
export type EdgeIdRow = { id: string };
export type EdgeRelationRow = { relation: string };

export type RelationLineRow = {
  entityA: string;
  entityB: string;
  relation: string;
};

export type RelatedNodeEdgeRow = FamilyNodeRow & {
  relation: string;
  source_id: string;
  target_id: string;
  eid?: string;
};

export type NamedRelationRow = {
  name: string;
  relation: string;
  direction: 'outgoing' | 'incoming';
};

export type ReverseEdgeCandidateRow = {
  source_id: string;
  target_id: string;
  relation: string;
};

export function findNodeIdsByName(query: FamilyGraphQuery, name: string): NodeIdRow[] {
  return query<NodeIdRow>('SELECT id FROM nodes WHERE name = ?', [name]);
}

export function findNodesByName(query: FamilyGraphQuery, name: string): FamilyNodeRow[] {
  if (name.includes('%')) {
    return query<FamilyNodeRow>(
      'SELECT id, name, type, properties, aliases FROM nodes WHERE name LIKE ?',
      [name],
    );
  }
  return query<FamilyNodeRow>(
    'SELECT id, name, type, properties, aliases FROM nodes WHERE name = ?',
    [name],
  );
}

export function findNodeIdsByNameAndType(
  query: FamilyGraphQuery,
  name: string,
  type: GraphNode['type'],
): NodeIdRow[] {
  return query<NodeIdRow>('SELECT id FROM nodes WHERE name = ? AND type = ?', [name, type]);
}

export function findFirstNodeByNameAndType(
  query: FamilyGraphQuery,
  name: string,
  type: GraphNode['type'],
): FamilyNodeRow | null {
  return query<FamilyNodeRow>(
    'SELECT id, name, type, properties, aliases FROM nodes WHERE name = ? AND type = ?',
    [name, type],
  )[0] ?? null;
}

export function findNodesByType(query: FamilyGraphQuery, type: GraphNode['type']): FamilyNodeRow[] {
  return query<FamilyNodeRow>(
    'SELECT id, name, type, properties, aliases FROM nodes WHERE type = ?',
    [type],
  );
}

export function findAllNodes(query: FamilyGraphQuery): FamilyNodeRow[] {
  return query<FamilyNodeRow>('SELECT id, name, type, properties, aliases FROM nodes');
}

export function countNodesByType(query: FamilyGraphQuery, type: GraphNode['type']): number {
  return query<CountRow>(
    'SELECT COUNT(*) as cnt FROM nodes WHERE type = ?',
    [type],
  )[0]?.cnt ?? 0;
}

export function countEdges(query: FamilyGraphQuery): number {
  return query<CountRow>('SELECT COUNT(*) as cnt FROM edges')[0]?.cnt ?? 0;
}

export function hasEdgeRelation(
  query: FamilyGraphQuery,
  sourceId: string,
  targetId: string,
  relation: string,
): boolean {
  return query<EdgeIdRow>(
    'SELECT id FROM edges WHERE source_id = ? AND target_id = ? AND relation = ?',
    [sourceId, targetId, relation],
  ).length > 0;
}

export function getRelationsBetweenNodes(
  query: FamilyGraphQuery,
  aId: string,
  bId: string,
): EdgeRelationRow[] {
  return query<EdgeRelationRow>(
    `SELECT e.relation FROM edges e WHERE (e.source_id = ? AND e.target_id = ?) OR (e.source_id = ? AND e.target_id = ?)`,
    [aId, bId, bId, aId],
  );
}

export function getNamedRelationsForNode(
  query: FamilyGraphQuery,
  nodeId: string,
): NamedRelationRow[] {
  const outgoing = query<NamedRelationRow>(
    `SELECT n.name, e.relation, 'outgoing' as direction
       FROM edges e JOIN nodes n ON e.target_id = n.id
      WHERE e.source_id = ?`,
    [nodeId],
  );
  const incoming = query<NamedRelationRow>(
    `SELECT n.name, e.relation, 'incoming' as direction
       FROM edges e JOIN nodes n ON e.source_id = n.id
      WHERE e.target_id = ?`,
    [nodeId],
  );
  return [...outgoing, ...incoming];
}

export function getRelatedNodeEdges(
  query: FamilyGraphQuery,
  nodeId: string,
  direction: 'outgoing' | 'incoming',
  relation?: string,
): RelatedNodeEdgeRow[] {
  const joinColumn = direction === 'outgoing' ? 'e.target_id' : 'e.source_id';
  const filterColumn = direction === 'outgoing' ? 'e.source_id' : 'e.target_id';
  let sql = `SELECT e.*, n.id as nid, n.type as ntype, n.name as nname
    FROM edges e JOIN nodes n ON ${joinColumn} = n.id WHERE ${filterColumn} = ?`;
  const params: string[] = [nodeId];
  if (relation) {
    sql += ' AND e.relation = ?';
    params.push(relation);
  }
  return query<RelatedNodeEdgeRow>(sql, params);
}

export function getNeighborEdges(query: FamilyGraphQuery, nodeId: string): RelatedNodeEdgeRow[] {
  return query<RelatedNodeEdgeRow>(
    `SELECT e.id as eid, e.relation, e.source_id, e.target_id, n.*
     FROM edges e JOIN nodes n ON (e.target_id = n.id OR e.source_id = n.id)
     WHERE (e.source_id = ? OR e.target_id = ?) AND n.id != ?`,
    [nodeId, nodeId, nodeId],
  );
}

export function findNodeNamesByType(query: FamilyGraphQuery, type: GraphNode['type']): string[] {
  return query<{ name?: string }>(
    'SELECT name FROM nodes WHERE type = ?',
    [type],
  ).map((row) => row.name).filter((name): name is string => Boolean(name));
}

export function getRecentRelationLines(query: FamilyGraphQuery, limit = 50): RelationLineRow[] {
  return query<RelationLineRow>(
    `SELECT a.name as entityA, b.name as entityB, e.relation
     FROM edges e
     JOIN nodes a ON a.id = e.source_id
     JOIN nodes b ON b.id = e.target_id
     ORDER BY e.created_at DESC
     LIMIT ${limit}`,
  );
}
