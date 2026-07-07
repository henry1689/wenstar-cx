import type { FamilyNetworkMember } from './FamilyGraphProfileHelpers.js';

export type FamilyNetworkLike = {
  extended?: string;
  extendedMembers?: FamilyNetworkMember[];
};

const FAMILY_MEMBER_PATTERNS: Array<{
  pattern: RegExp;
  relation: string;
  side: FamilyNetworkMember['side'];
  generation: FamilyNetworkMember['generation'];
}> = [
  { pattern: /(妈妈|母亲|妈)/, relation: '妈妈', side: 'unknown', generation: 'parent' },
  { pattern: /(爸爸|父亲|爸)/, relation: '爸爸', side: 'unknown', generation: 'parent' },
  { pattern: /(姐姐|大姐)/, relation: '姐姐', side: 'unknown', generation: 'peer' },
  { pattern: /(妹妹)/, relation: '妹妹', side: 'unknown', generation: 'peer' },
  { pattern: /(哥哥)/, relation: '哥哥', side: 'unknown', generation: 'peer' },
  { pattern: /(弟弟)/, relation: '弟弟', side: 'unknown', generation: 'peer' },
  { pattern: /(堂姐|表姐)/, relation: '堂姐', side: 'unknown', generation: 'peer' },
  { pattern: /(堂妹|表妹)/, relation: '堂妹', side: 'unknown', generation: 'peer' },
  { pattern: /(堂哥|表哥)/, relation: '堂哥', side: 'unknown', generation: 'peer' },
  { pattern: /(堂弟|表弟)/, relation: '堂弟', side: 'unknown', generation: 'peer' },
  { pattern: /(阿姨|姨妈)/, relation: '阿姨', side: 'maternal', generation: 'extended' },
  { pattern: /(姑姑)/, relation: '姑姑', side: 'paternal', generation: 'extended' },
  { pattern: /(舅舅)/, relation: '舅舅', side: 'maternal', generation: 'extended' },
  { pattern: /(叔叔)/, relation: '叔叔', side: 'paternal', generation: 'extended' },
  { pattern: /(侄女)/, relation: '侄女', side: 'paternal', generation: 'child' },
  { pattern: /(侄子)/, relation: '侄子', side: 'paternal', generation: 'child' },
  { pattern: /(侄辈)/, relation: '侄辈', side: 'paternal', generation: 'child' },
  { pattern: /(外甥女)/, relation: '外甥女', side: 'maternal', generation: 'child' },
  { pattern: /(外甥)/, relation: '外甥', side: 'maternal', generation: 'child' },
  { pattern: /(外甥辈|晚辈)/, relation: '外甥辈', side: 'maternal', generation: 'child' },
  { pattern: /(老婆|妻子)/, relation: '老婆', side: 'unknown', generation: 'peer' },
  { pattern: /(老公|丈夫)/, relation: '老公', side: 'unknown', generation: 'peer' },
  { pattern: /(儿子)/, relation: '儿子', side: 'unknown', generation: 'child' },
  { pattern: /(女儿)/, relation: '女儿', side: 'unknown', generation: 'child' },
  { pattern: /(孩子|子女)/, relation: '孩子', side: 'unknown', generation: 'child' },
  { pattern: /(同事)/, relation: '同事', side: 'unknown', generation: 'extended' },
  { pattern: /(朋友)/, relation: '朋友', side: 'unknown', generation: 'extended' },
];

const CHINESE_NAME_PATTERN = /([徐王李张刘陈杨黄赵周吴郑孙朱马胡郭何高林罗梁宋谢唐韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程魏苏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦傅方白邹孟熊秦阎薛侯雷贺倪汤滕殷毕郝邬安常乐于时康伍余元卞顾孟平黄欧阳司马上官诸葛阿老小][一-龥]{0,3})/;

export function normalizeFamilyName(raw: string): string {
  return raw
    .replace(/（.*?）/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[：:，,。；;].*$/, '')
    .trim();
}

export function inferFamilyMemberRelation(text: string): Omit<FamilyNetworkMember, 'name'> | null {
  if (/表姐/.test(text)) return { relation: '表姐', side: 'maternal', generation: 'peer' };
  if (/堂姐/.test(text)) return { relation: '堂姐', side: 'paternal', generation: 'peer' };
  if (/表妹/.test(text)) return { relation: '表妹', side: 'maternal', generation: 'peer' };
  if (/堂妹/.test(text)) return { relation: '堂妹', side: 'paternal', generation: 'peer' };
  if (/表哥/.test(text)) return { relation: '表哥', side: 'maternal', generation: 'peer' };
  if (/堂哥/.test(text)) return { relation: '堂哥', side: 'paternal', generation: 'peer' };
  if (/表弟/.test(text)) return { relation: '表弟', side: 'maternal', generation: 'peer' };
  if (/堂弟/.test(text)) return { relation: '堂弟', side: 'paternal', generation: 'peer' };
  if (/表亲/.test(text)) return { relation: '表亲', side: 'maternal', generation: 'peer' };
  if (/堂亲/.test(text)) return { relation: '堂亲', side: 'paternal', generation: 'peer' };
  for (const candidate of FAMILY_MEMBER_PATTERNS) {
    if (candidate.pattern.test(text)) {
      return {
        relation: candidate.relation,
        side: candidate.side,
        generation: candidate.generation,
      };
    }
  }
  return null;
}

export function parseFamilyMemberEntry(
  raw: string,
  fallbackRelation?: string | null,
): FamilyNetworkMember | null {
  const text = raw.trim();
  if (!text) return null;
  const nameMatch = text.match(CHINESE_NAME_PATTERN);
  const name = normalizeFamilyName(nameMatch?.[1] || text);
  if (!name || name.length < 2) return null;

  const inferred = inferFamilyMemberRelation(text);
  return {
    name,
    relation: inferred?.relation || fallbackRelation || '家人',
    side: inferred?.side || 'unknown',
    generation: inferred?.generation || 'extended',
  };
}

export function parseFamilyNetworkText(raw: string, fallbackRelation?: string | null): FamilyNetworkMember[] {
  return raw
    .split(/[、，,；;]/)
    .map((item) => parseFamilyMemberEntry(item, fallbackRelation))
    .filter((item): item is FamilyNetworkMember => !!item);
}

export function parseFamilyNetworkEntries(
  entries: string[] | undefined,
  fallbackRelation?: string | null,
): FamilyNetworkMember[] {
  const members: FamilyNetworkMember[] = [];
  for (const entry of entries || []) {
    members.push(...parseFamilyNetworkText(entry, fallbackRelation));
  }
  return members;
}

export function mergeFamilyNetworkMembers(
  existing: FamilyNetworkMember[] | undefined,
  incoming: FamilyNetworkMember[] | undefined,
): FamilyNetworkMember[] | undefined {
  const merged: FamilyNetworkMember[] = [];
  const seen = new Set<string>();
  for (const member of [...(existing || []), ...(incoming || [])]) {
    const normalizedName = normalizeFamilyName(member.name);
    if (!normalizedName || normalizedName.length < 2) continue;
    const relation = member.relation || '家人';
    const key = `${relation}::${normalizedName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      name: normalizedName,
      relation,
      side: member.side || 'unknown',
      generation: member.generation || 'extended',
    });
  }
  return merged.length > 0 ? merged : undefined;
}

export function ensureStructuredFamilyNetwork(familyNetwork: FamilyNetworkLike): FamilyNetworkLike;
export function ensureStructuredFamilyNetwork(familyNetwork: undefined): undefined;
export function ensureStructuredFamilyNetwork(familyNetwork: FamilyNetworkLike | undefined): FamilyNetworkLike | undefined {
  if (!familyNetwork) return familyNetwork;
  const parsed = parseFamilyNetworkText(familyNetwork.extended || '');
  const merged = mergeFamilyNetworkMembers(familyNetwork.extendedMembers, parsed);
  if (merged === familyNetwork.extendedMembers) return familyNetwork;
  return {
    ...familyNetwork,
    extendedMembers: merged,
  };
}

export function extractFamilyMembersFromText(text: string, personName: string): FamilyNetworkMember[] {
  if (!text || !personName) return [];
  const members: FamilyNetworkMember[] = [];
  const directPattern = new RegExp(`${personName}(?:的|是)(妈妈|母亲|妈|爸爸|父亲|爸|姐姐|大姐|妹妹|哥哥|弟弟|堂姐|表姐|堂妹|表妹|堂哥|表哥|堂弟|表弟|阿姨|姨妈|姑姑|舅舅|叔叔|老婆|妻子|老公|丈夫|儿子|女儿|孩子|子女)([一-龥老小阿]{2,4}?)(?=的|是|在|也|又|就|今天|昨天|明天|来了|去了|来过|去过|和|跟|，|。|！|？|\\s|$)`, 'g');
  const reversePattern = new RegExp(`([一-龥老小阿]{2,4})是${personName}(?:的)?(妈妈|母亲|妈|爸爸|父亲|爸|姐姐|大姐|妹妹|哥哥|弟弟|堂姐|表姐|堂妹|表妹|堂哥|表哥|堂弟|表弟|阿姨|姨妈|姑姑|舅舅|叔叔|老婆|妻子|老公|丈夫|儿子|女儿|孩子|子女)`, 'g');

  for (const match of text.matchAll(directPattern)) {
    const relationWord = match[1];
    const name = normalizeFamilyName(match[2] || '');
    const inferred = inferFamilyMemberRelation(relationWord);
    if (!name || !inferred) continue;
    members.push({
      name,
      relation: inferred.relation,
      side: inferred.side,
      generation: inferred.generation,
    });
  }

  for (const match of text.matchAll(reversePattern)) {
    const name = normalizeFamilyName(match[1] || '');
    const relationWord = match[2];
    const inferred = inferFamilyMemberRelation(relationWord);
    if (!name || !inferred) continue;
    members.push({
      name,
      relation: inferred.relation,
      side: inferred.side,
      generation: inferred.generation,
    });
  }

  return mergeFamilyNetworkMembers(undefined, members) || [];
}
