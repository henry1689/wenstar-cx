import type { EntityGene } from '../m1/types/dna.js';
import type {
  FamilyNodeRow,
  RelatedNodeEdgeRow,
} from './FamilyGraphQueryHelpers.js';
import type {
  GraphEdge,
  GraphNode,
  GraphPath,
  GraphQueryResult,
  InferenceResult,
} from './types/graph.js';

type GraphEntityNodeType = 'person' | 'place' | 'object' | 'concept';

export interface CoreOrchestrationContext {
  getUserNodeId(): string | null;
  setUserNodeId(nodeId: string): void;
  findNodeIdsByName(name: string): Array<{ id: string }>;
  findNodesByName(name: string): FamilyNodeRow[];
  getRelatedNodeEdges(
    nodeId: string,
    direction: 'outgoing' | 'incoming',
    relation?: string,
  ): RelatedNodeEdgeRow[];
  getNeighborEdges(nodeId: string): RelatedNodeEdgeRow[];
  hasEdgeRelation(sourceId: string, targetId: string, relation: string): boolean;
  addNode(node: { id: string; type: GraphEntityNodeType; name: string; aliases?: string[] }): Promise<void>;
  addEdge(edge: { id: string; source_id: string; target_id: string; relation: string }): Promise<void>;
  deleteEdgesBetween(sourceId: string, targetId: string): void;
  updatePersonProfile(personName: string, updates: Record<string, unknown>): Promise<void>;
  describeRelation(rel: string): string;
  uid(): string;
}

function rowToNode(row: FamilyNodeRow): GraphNode {
  return {
    id: row.nid ?? row.id,
    type: row.ntype ?? row.type ?? 'concept',
    name: row.nname ?? row.name ?? '',
    aliases: row.aliases ? JSON.parse(row.aliases) : undefined,
    properties: row.properties ? JSON.parse(row.properties) : undefined,
  };
}

export async function findRelatedWithContext(
  ctx: CoreOrchestrationContext,
  entityName: string,
  relation?: string,
): Promise<GraphQueryResult[]> {
  const results: GraphQueryResult[] = [];
  const nodes = ctx.findNodesByName(entityName);
  if (nodes.length === 0) return results;

  for (const node of nodes) {
    const relationships: GraphQueryResult['relationships'] = [];

    for (const edge of ctx.getRelatedNodeEdges(node.id, 'outgoing', relation)) {
      relationships.push({
        relation: edge.relation,
        direction: 'outgoing',
        targetNode: rowToNode(edge),
      });
    }

    for (const edge of ctx.getRelatedNodeEdges(node.id, 'incoming', relation)) {
      relationships.push({
        relation: edge.relation,
        direction: 'incoming',
        targetNode: rowToNode(edge),
      });
    }

    results.push({ node: rowToNode(node), relationships });
  }

  return results;
}

export async function findPathWithContext(
  ctx: CoreOrchestrationContext,
  sourceName: string,
  targetName: string,
): Promise<GraphPath | null> {
  const sourceNodes = ctx.findNodeIdsByName(sourceName);
  const targetNodes = ctx.findNodeIdsByName(targetName);
  if (sourceNodes.length === 0 || targetNodes.length === 0) return null;

  const startId = sourceNodes[0].id;
  const endId = targetNodes[0].id;
  const visited = new Set<string>([startId]);
  const queue: Array<{ nodeId: string; path: GraphNode[]; edgePath: GraphEdge[] }> = [
    { nodeId: startId, path: [], edgePath: [] },
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    if (current.nodeId === endId) {
      return { nodes: current.path, edges: current.edgePath };
    }
    if (current.path.length >= 4) continue;

    for (const neighbor of ctx.getNeighborEdges(current.nodeId)) {
      const nextId = neighbor.source_id === current.nodeId ? neighbor.target_id : neighbor.source_id;
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      queue.push({
        nodeId: nextId,
        path: [...current.path, rowToNode(neighbor)],
        edgePath: [
          ...current.edgePath,
          {
            id: neighbor.eid,
            source_id: neighbor.source_id,
            target_id: neighbor.target_id,
            relation: neighbor.relation,
          },
        ],
      });
    }
  }

  return null;
}

export async function integrateFromEntityWithContext(
  ctx: CoreOrchestrationContext,
  entities: EntityGene[],
  rawInput: string,
  kinshipMap: Record<string, string>,
  reverseMap: Record<string, string>,
  selfName?: string,
): Promise<InferenceResult> {
  const details: string[] = [];
  let nodesCreated = 0;
  let edgesCreated = 0;
  const userName = selfName ?? '我';

  const userNodes = ctx.findNodeIdsByName(userName);
  let userId: string;
  if (userNodes.length === 0) {
    userId = ctx.uid();
    await ctx.addNode({
      id: userId,
      type: 'person',
      name: userName,
      aliases: ['我', '我自己'],
    });
    nodesCreated++;
    details.push(`创建用户节点: ${userName}`);
  } else {
    userId = userNodes[0].id;
  }
  ctx.setUserNodeId(userId);

  const persons = entities.filter((entity) => entity.type === 'person');
  const places = entities.filter((entity) => entity.type === 'place');

  for (const person of persons) {
    const kinshipWord = Object.keys(kinshipMap).find((word) => rawInput.includes(word));
    if (kinshipWord) {
      const relation = kinshipMap[kinshipWord];
      const existing = ctx.findNodeIdsByName(person.name);
      let personId: string;
      if (existing.length === 0) {
        personId = ctx.uid();
        await ctx.addNode({
          id: personId,
          type: 'person',
          name: person.name,
        });
        nodesCreated++;
        details.push(`创建节点: ${person.name} (${kinshipWord})`);
        await ctx.updatePersonProfile(person.name, { relation_to_user: ctx.describeRelation(relation) });
      } else {
        personId = existing[0].id;
      }

      if (!ctx.hasEdgeRelation(userId, personId, relation)) {
        await ctx.addEdge({
          id: ctx.uid(),
          source_id: userId,
          target_id: personId,
          relation,
        });
        edgesCreated++;
        details.push(`创建边: ${userName} --${relation}--> ${person.name}`);

        const reverseRel = reverseMap[relation];
        if (reverseRel && reverseRel !== relation && !ctx.hasEdgeRelation(personId, userId, reverseRel)) {
          await ctx.addEdge({
            id: ctx.uid(),
            source_id: personId,
            target_id: userId,
            relation: reverseRel,
          });
          edgesCreated++;
          details.push(`创建反向边: ${person.name} --${reverseRel}--> ${userName}`);
        }
      } else {
        details.push(`边已存在: ${userName} --${relation}--> ${person.name}`);
      }
      continue;
    }

    const existing = ctx.findNodeIdsByName(person.name);
    let personId: string;
    if (existing.length === 0) {
      personId = ctx.uid();
      await ctx.addNode({ id: personId, type: 'person', name: person.name });
      nodesCreated++;
      details.push(`创建社交节点: ${person.name}`);
      await ctx.updatePersonProfile(person.name, {});
    } else {
      personId = existing[0].id;
    }

    if (!ctx.hasEdgeRelation(userId, personId, 'acquaintance_of')) {
      await ctx.addEdge({
        id: ctx.uid(),
        source_id: userId,
        target_id: personId,
        relation: 'acquaintance_of',
      });
      edgesCreated++;
      details.push(`创建社交边: ${userName} --acquaintance_of--> ${person.name}`);
    }
  }

  if (persons.length > 0 && places.length > 0) {
    for (const place of places) {
      const placeNodes = ctx.findNodeIdsByName(place.name);
      let placeId: string;
      if (placeNodes.length === 0) {
        placeId = ctx.uid();
        await ctx.addNode({
          id: placeId,
          type: 'place',
          name: place.name,
        });
        nodesCreated++;
        details.push(`创建地点节点: ${place.name}`);
      } else {
        placeId = placeNodes[0].id;
      }

      const relatedNodeIds = [
        userId,
        ...persons
          .map((person) => ctx.findNodeIdsByName(person.name)[0]?.id)
          .filter((nodeId): nodeId is string => Boolean(nodeId)),
      ];

      for (const nodeId of relatedNodeIds) {
        if (ctx.hasEdgeRelation(nodeId, placeId, 'lives_in')) continue;
        await ctx.addEdge({
          id: ctx.uid(),
          source_id: nodeId,
          target_id: placeId,
          relation: 'lives_in',
        });
        edgesCreated++;
        details.push(`创建边: lives_in --> ${place.name}`);
      }
    }
  }

  return { nodes_created: nodesCreated, edges_created: edgesCreated, details };
}

export async function correctRelationWithContext(
  ctx: CoreOrchestrationContext,
  source: string,
  target: string,
  correctRelation: string,
  reverseMap: Record<string, string>,
): Promise<void> {
  const sourceNodes = ctx.findNodeIdsByName(source);
  const targetNodes = ctx.findNodeIdsByName(target);
  if (sourceNodes.length === 0 || targetNodes.length === 0) return;

  const sourceId = sourceNodes[0].id;
  const targetId = targetNodes[0].id;
  ctx.deleteEdgesBetween(sourceId, targetId);
  ctx.deleteEdgesBetween(targetId, sourceId);

  await ctx.addEdge({
    id: ctx.uid(),
    source_id: sourceId,
    target_id: targetId,
    relation: correctRelation,
  });

  const reverseRel = reverseMap[correctRelation];
  if (reverseRel && reverseRel !== correctRelation) {
    await ctx.addEdge({
      id: ctx.uid(),
      source_id: targetId,
      target_id: sourceId,
      relation: reverseRel,
    });
  }
}

export async function addFamilyMemberWithContext(
  ctx: CoreOrchestrationContext,
  name: string,
  relation: string,
  reverseMap: Record<string, string>,
  aliases?: string[],
): Promise<void> {
  let userNodeId = ctx.getUserNodeId();
  if (!userNodeId) {
    const userNodes = ctx.findNodeIdsByName('我');
    if (userNodes.length === 0) {
      userNodeId = ctx.uid();
      await ctx.addNode({ id: userNodeId, type: 'person', name: '我', aliases: ['我', '我自己'] });
    } else {
      userNodeId = userNodes[0].id;
    }
    ctx.setUserNodeId(userNodeId);
  }

  const personNodes = ctx.findNodeIdsByName(name);
  let personId: string;
  if (personNodes.length === 0) {
    personId = ctx.uid();
    await ctx.addNode({
      id: personId,
      type: 'person',
      name,
      aliases,
    });
  } else {
    personId = personNodes[0].id;
  }

  await ctx.addEdge({ id: ctx.uid(), source_id: userNodeId, target_id: personId, relation });
  const reverseRel = reverseMap[relation];
  if (reverseRel && reverseRel !== relation) {
    await ctx.addEdge({ id: ctx.uid(), source_id: personId, target_id: userNodeId, relation: reverseRel });
  }
}
