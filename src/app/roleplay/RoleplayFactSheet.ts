import {
  KINSHIP_LABELS,
  SELF_RELATION_PATTERNS,
  resolveRoleplayRelations,
  type RoleplayGraphLike as GraphLike,
  type RoleplaySQLiteLike as SQLiteLike,
} from './RoleplayRelationResolver.js';

export interface RoleplayFactSheet {
  roleplayName: string;
  summaryText: string;
  kinshipIndex: Record<string, string[]>;
  nameIndex: Record<string, string[]>;
}

function normalizeGraphRelationLabel(relation: string): string {
  return KINSHIP_LABELS[relation] || relation;
}

function resolveQuestionLabels(
  predicate: keyof typeof KINSHIP_LABELS,
  message: string,
): string[] {
  switch (predicate) {
    case 'older_female_cousin':
      if (/表姐/.test(message)) return ['表姐'];
      if (/堂姐/.test(message)) return ['堂姐'];
      return ['堂姐', '表姐'];
    case 'younger_female_cousin':
      if (/表妹/.test(message)) return ['表妹'];
      if (/堂妹/.test(message)) return ['堂妹'];
      return ['堂妹', '表妹'];
    case 'older_male_cousin':
      if (/表哥/.test(message)) return ['表哥'];
      if (/堂哥/.test(message)) return ['堂哥'];
      return ['堂哥', '表哥'];
    case 'younger_male_cousin':
      if (/表弟/.test(message)) return ['表弟'];
      if (/堂弟/.test(message)) return ['堂弟'];
      return ['堂弟', '表弟'];
    case 'cousin':
      if (/堂亲/.test(message)) return ['堂亲'];
      return ['表亲'];
    default:
      return [normalizeGraphRelationLabel(predicate)];
  }
}

export function buildRoleplayFactSheet(
  graph: GraphLike,
  sqlite: SQLiteLike | null | undefined,
  roleplayName: string,
): RoleplayFactSheet {
  const { kinshipIndex, nameIndex, selfHint } = resolveRoleplayRelations(graph, sqlite, roleplayName);
  const lines: string[] = [];

  lines.push(`【角色关系卡】当前你扮演${roleplayName}。`);
  if (selfHint) lines.push(`我的已知身份：${selfHint}。`);

  const kinshipLines = Object.entries(kinshipIndex)
    .sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
    .map(([kinship, names]) => `- 我的${kinship}：${names.join('、')}`);

  if (kinshipLines.length > 0) {
    lines.push('已确认关系：');
    lines.push(...kinshipLines);
  } else {
    lines.push('已确认关系：暂无。没有写明的关系不要编造。');
  }

  lines.push('规则：问到亲属或人物关系时，先按这张关系卡直接回答；没有写明就说记不清。');

  return {
    roleplayName,
    summaryText: lines.join('\n'),
    kinshipIndex,
    nameIndex,
  };
}

export function answerRoleplayRelationQuestion(
  sheet: RoleplayFactSheet,
  message: string,
): string | null {
  const trimmed = message.trim();
  const isQuestion = /[？?吗呢呀啊吧]$/.test(trimmed) || /(是谁|叫什么|记得|清楚|哪位|哪个|什么关系)/.test(trimmed);
  if (!isQuestion) return null;

  for (const candidate of SELF_RELATION_PATTERNS) {
    if (!candidate.pattern.test(trimmed)) continue;
    const labels = resolveQuestionLabels(candidate.predicate, trimmed);
    const names = labels.flatMap((label) => sheet.kinshipIndex[label] || []);
    const uniqueNames = [...new Set(names)];
    if (uniqueNames.length > 0) return `我的${labels[0]}是${uniqueNames.join('、')}。`;
    return '这个我现在记不清了。';
  }

  for (const [name, labels] of Object.entries(sheet.nameIndex)) {
    if (!trimmed.includes(name)) continue;
    if (labels.length > 0 && /(是谁|什么关系|算谁|跟你)/.test(trimmed)) {
      return `${name}是我的${labels.join('、')}。`;
    }
  }

  return null;
}
