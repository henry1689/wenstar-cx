import type { FamilyGraphQuery, CountRow, ReverseEdgeCandidateRow } from './FamilyGraphQueryHelpers.js';

export function listReverseEdgeCandidates(query: FamilyGraphQuery): ReverseEdgeCandidateRow[] {
  return query<ReverseEdgeCandidateRow>(
    'SELECT e.source_id, e.target_id, e.relation FROM edges e',
  );
}

export function countReverseEdgePairs(query: FamilyGraphQuery): number {
  return query<CountRow>(
    `SELECT COUNT(*) as cnt FROM (
      SELECT e1.source_id, e1.target_id FROM edges e1
      INNER JOIN edges e2 ON e1.source_id = e2.target_id AND e1.target_id = e2.source_id
      WHERE e1.relation != e2.relation
      GROUP BY e1.source_id, e1.target_id
    )`,
  )[0]?.cnt ?? 0;
}

export function countDistinctDirectedPairs(query: FamilyGraphQuery): number {
  return query<CountRow>(
    'SELECT COUNT(*) as cnt FROM (SELECT DISTINCT source_id, target_id FROM edges)',
  )[0]?.cnt ?? 0;
}
