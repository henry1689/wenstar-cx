import type { SQLiteAdapter } from '../../m2/SQLiteAdapter.js';
import type { KnowledgeItem } from './types.js';
import type { Perception24D } from '../../m3/types/perception.js';

export type MatchScoredKnowledgeItem = KnowledgeItem & {
  matchScore: number;
  breakdown: {
    scene: number;
    emotion: number;
    text: number;
  };
};

export type EmotionSearchContext =
  Pick<Perception24D, 'pleasure' | 'arousal' | 'intimacy'>
  & Partial<Pick<Perception24D, 'dominance' | 'sexual_attraction' | 'safety'>>;

type KnowledgeBaseSearchRow = {
  id: string;
  title: string;
  content: string;
  classification_pending?: number | boolean | null;
  scene_tags?: string | null;
  emotion_vector?: string | null;
  impression_score?: number | null;
};

function jaccardScene(a: string | null | undefined, b: string[]): number {
  if (!a || !b.length) return 0;
  const setA = new Set(a.split(',').map((value) => value.trim()).filter(Boolean));
  if (!setA.size) return 0;
  const setB = new Set(b.map((value) => value.trim()).filter(Boolean));
  let intersection = 0;
  for (const tag of setA) {
    if (setB.has(tag)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? intersection / union : 0;
}

function parseEmotionVector(ev: string | null | undefined): number[] | null {
  if (!ev) return null;
  try {
    const arr = JSON.parse(ev);
    return Array.isArray(arr) ? arr : null;
  } catch {
    return null;
  }
}

function cosineSimilarity(a: number[], b: EmotionSearchContext): number {
  const bVec = [
    b.pleasure ?? 0,
    b.arousal ?? 0,
    b.dominance ?? 0,
    b.intimacy ?? 0,
    b.sexual_attraction ?? 0,
    b.safety ?? 0.5,
  ];
  const aLen = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0));
  const bLen = Math.sqrt(bVec.reduce((sum, value) => sum + value * value, 0));
  if (aLen === 0 || bLen === 0) return 0;
  let dot = 0;
  for (let index = 0; index < Math.min(a.length, bVec.length); index++) {
    dot += a[index] * bVec[index];
  }
  return dot / (aLen * bLen);
}

type WeightedSearchDeps = {
  sqlite: SQLiteAdapter;
  keyword: string;
  sceneTags: string[];
  perception?: EmotionSearchContext;
  limit?: number;
  rows: KnowledgeBaseSearchRow[];
  rowToEntry(row: KnowledgeBaseSearchRow): KnowledgeItem;
};

export function scoreWeightedKnowledge({
  sqlite,
  keyword,
  sceneTags,
  perception,
  limit = 5,
  rows,
  rowToEntry,
}: WeightedSearchDeps): MatchScoredKnowledgeItem[] {
  const trimmed = (keyword || '').trim();

  const chars: string[] = [];
  for (const ch of trimmed) {
    if (/[一-龥]/.test(ch)) chars.push(ch);
    else if (/[a-zA-Z]/.test(ch)) chars.push(ch.toLowerCase());
  }
  const ngramSet = new Set<string>();
  for (let i = 0; i < chars.length; i++) {
    if (i + 1 < chars.length) ngramSet.add(chars[i] + chars[i + 1]);
    if (i + 2 < chars.length) ngramSet.add(chars[i] + chars[i + 1] + chars[i + 2]);
  }
  const enWords = trimmed.match(/[a-zA-Z]{2,}/g);
  if (enWords) {
    for (const word of enWords) ngramSet.add(word);
  }

  if (!rows.length) {
    console.log('[KBw] 空库');
    return [];
  }

  const maxHits = ngramSet.size || 1;
  const scored = rows.map((row) => {
    const item = rowToEntry(row);
    const isPending = row.classification_pending === 1 || row.classification_pending === true;
    const combined = (item.title + ' ' + (item.content || '')).toLowerCase();

    let hits = 0;
    for (const ng of ngramSet) {
      if (combined.includes(ng)) hits++;
    }
    const textScore = ngramSet.size > 0 ? Math.min(hits / maxHits, 1) : 0.5;

    const sceneScore = jaccardScene(item.scene_tags, sceneTags);

    let emotionScore = 0;
    if (perception) {
      const ev = parseEmotionVector(item.emotion_vector);
      if (ev) emotionScore = Math.max(0, cosineSimilarity(ev, perception));
      else emotionScore = 0.3;
    }

    const penalty = isPending ? 0.7 : 1.0;
    const impressionScore = item.impression_score ?? 0.5;
    let matchScore: number;
    if (textScore > 0) {
      matchScore = Math.round((textScore * 0.50 + impressionScore * 0.20 + sceneScore * 0.15 + emotionScore * 0.15) * penalty * 1000) / 1000;
    } else {
      matchScore = Math.round((emotionScore * 0.35 + impressionScore * 0.25 + sceneScore * 0.25 + textScore * 0.15) * penalty * 1000) / 1000;
    }

    return {
      ...item,
      matchScore,
      breakdown: {
        scene: Math.round(sceneScore * 1000) / 1000,
        emotion: Math.round(emotionScore * 1000) / 1000,
        text: Math.round(textScore * 1000) / 1000,
      },
    };
  });

  scored.sort((a, b) => b.matchScore - a.matchScore);

  if (scored.length > 0 && scored[0].id) {
    try {
      sqlite.writeRaw(
        'UPDATE knowledge_base SET impression_score = MIN(1.0, COALESCE(impression_score, 0.5) + 0.05), last_recalled_at = ? WHERE id = ?',
        [new Date().toISOString(), scored[0].id],
      );
    } catch {}
  }

  if (scored.length > 0) {
    const top = scored[0];
    const matchedGrams = Array.from(ngramSet).filter((ng) =>
      (top.title + ' ' + (top.content || '')).toLowerCase().includes(ng),
    );
    console.log(
      '[KBw] top=' + top.matchScore.toFixed(3)
      + '(s:' + top.breakdown.scene.toFixed(2)
      + ' e:' + top.breakdown.emotion.toFixed(2)
      + ' t:' + top.breakdown.text.toFixed(2)
      + ') |' + (top.title || '').substring(0, 24)
      + '| ng=[' + matchedGrams.slice(0, 5).join() + ']',
    );
  }

  return scored.slice(0, limit);
}
