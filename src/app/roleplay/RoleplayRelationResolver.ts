import type { FamilyNetworkMember } from '../../m4/FamilyGraphProfileHelpers.js';
import {
  listRoleplayFacts,
  upsertRoleplayFact,
  type RoleplayFactPredicate,
  type RoleplayFactRecord,
} from './RoleplayFactStore.js';
import {
  inferFamilyMemberRelation,
  normalizeFamilyName,
  parseFamilyMemberEntry,
  parseFamilyNetworkEntries,
  parseFamilyNetworkText,
} from '../../m4/FamilyNetworkParser.js';

export type RoleplayGraphProfile = {
  name?: string;
  relation_to_user?: string;
  occupation?: string;
  traits?: string[];
  description?: string;
  dossier?: {
    basicInfo?: {
      gender?: string;
      birthYear?: number;
    };
    familyNetwork?: {
      parents?: string[];
      spouse?: string;
      children?: string[];
      siblings?: string[];
      extended?: string;
      extendedMembers?: FamilyNetworkMember[];
    };
  };
} | null;

export type RoleplayGraphLike = {
  getPersonProfile: (name: string) => RoleplayGraphProfile;
  getRelatedPersons: (name: string) => Array<{ name: string; relation: string; strength: number }>;
  getRelatedPersonsN: (names: string[], maxHops?: 1 | 2 | 3, minStrength?: number) => Array<{ name: string; relation: string; strength: number; hop: number }>;
  getAllPersonNames: () => string[];
};

export type RoleplaySQLiteLike = {
  queryAll: <T = any>(sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => T[];
  writeRaw: (sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => void;
};

type RoleplayFamilyNetwork = NonNullable<NonNullable<NonNullable<RoleplayGraphProfile>['dossier']>['familyNetwork']>;

export interface ResolvedRoleplayRelations {
  kinshipIndex: Record<string, string[]>;
  nameIndex: Record<string, string[]>;
  selfHint: string;
}

type RelationEvidenceIndex = Record<string, Record<string, number>>;
let activeRelationEvidenceIndex: RelationEvidenceIndex | null = null;

type RelationCanonicalGroup =
  | 'parent'
  | 'sibling'
  | 'spouse'
  | 'child_generic'
  | 'cousin_any'
  | 'senior_any'
  | 'junior_any'
  | 'social'
  | 'other';

export const KINSHIP_LABELS: Record<string, string> = {
  mother_of: '妈妈',
  father_of: '爸爸',
  parent_of: '父母',
  spouse_of: '配偶',
  sibling_of: '兄弟姐妹',
  child_of: '孩子',
  junior_relative: '晚辈',
  aunt_of: '阿姨',
  uncle_of: '叔叔',
  cousin_of: '表亲',
  colleague_of: '同事',
  friend_of: '朋友',
  mother: '妈妈',
  father: '爸爸',
  elder_sister: '姐姐',
  younger_sister: '妹妹',
  elder_brother: '哥哥',
  younger_brother: '弟弟',
  older_male_cousin: '堂哥',
  younger_male_cousin: '堂弟',
  older_female_cousin: '堂姐',
  younger_female_cousin: '堂妹',
  cousin: '表亲',
  aunt: '阿姨',
  uncle: '叔叔',
  maternal_aunt: '阿姨',
  paternal_aunt: '姑姑',
  maternal_uncle: '舅舅',
  paternal_uncle: '叔叔',
  paternal_cousin: '堂亲',
  niece: '侄女',
  nephew: '侄子',
  paternal_junior_relative: '侄辈',
  maternal_niece: '外甥女',
  maternal_nephew: '外甥',
  maternal_junior_relative: '外甥辈',
  son: '儿子',
  daughter: '女儿',
  parent: '父母',
  wife: '老婆',
  husband: '老公',
  colleague: '同事',
  friend: '朋友',
};

export const SELF_RELATION_PATTERNS: Array<{ pattern: RegExp; predicate: keyof typeof KINSHIP_LABELS }> = [
  { pattern: /(妈妈|母亲|妈)/, predicate: 'mother' },
  { pattern: /(爸爸|父亲|爸)/, predicate: 'father' },
  { pattern: /(姐姐|大姐)/, predicate: 'elder_sister' },
  { pattern: /(妹妹)/, predicate: 'younger_sister' },
  { pattern: /(哥哥)/, predicate: 'elder_brother' },
  { pattern: /(弟弟)/, predicate: 'younger_brother' },
  { pattern: /(堂姐|表姐)/, predicate: 'older_female_cousin' },
  { pattern: /(堂妹|表妹)/, predicate: 'younger_female_cousin' },
  { pattern: /(堂哥|表哥)/, predicate: 'older_male_cousin' },
  { pattern: /(堂弟|表弟)/, predicate: 'younger_male_cousin' },
  { pattern: /(堂亲)/, predicate: 'paternal_cousin' },
  { pattern: /(表亲)/, predicate: 'cousin' },
  { pattern: /(阿姨|姨妈)/, predicate: 'maternal_aunt' },
  { pattern: /(姑姑)/, predicate: 'paternal_aunt' },
  { pattern: /(舅舅)/, predicate: 'maternal_uncle' },
  { pattern: /(叔叔)/, predicate: 'paternal_uncle' },
  { pattern: /(侄女)/, predicate: 'niece' },
  { pattern: /(侄子)/, predicate: 'nephew' },
  { pattern: /(侄辈)/, predicate: 'paternal_junior_relative' },
  { pattern: /(外甥女)/, predicate: 'maternal_niece' },
  { pattern: /(外甥)/, predicate: 'maternal_nephew' },
  { pattern: /(外甥辈)/, predicate: 'maternal_junior_relative' },
  { pattern: /(晚辈)/, predicate: 'junior_relative' },
  { pattern: /(儿子)/, predicate: 'son' },
  { pattern: /(女儿)/, predicate: 'daughter' },
  { pattern: /(父母|家长)/, predicate: 'parent' },
  { pattern: /(老婆|妻子)/, predicate: 'wife' },
  { pattern: /(老公|丈夫)/, predicate: 'husband' },
  { pattern: /(同事)/, predicate: 'colleague' },
  { pattern: /(朋友)/, predicate: 'friend' },
];

const DIRECT_PROPAGATION_MAP: Record<string, string> = {
  mother_of: '妈妈',
  father_of: '爸爸',
  elder_sister: '姐姐',
  younger_sister: '妹妹',
  elder_brother: '哥哥',
  younger_brother: '弟弟',
  sibling_of: '兄弟姐妹',
  aunt_of: '阿姨',
  uncle_of: '叔叔',
  cousin_of: '表亲',
};

const LABEL_TO_PREDICATE: Record<string, RoleplayFactPredicate> = {
  妈妈: 'mother',
  爸爸: 'father',
  姐姐: 'elder_sister',
  妹妹: 'younger_sister',
  哥哥: 'elder_brother',
  弟弟: 'younger_brother',
  堂哥: 'older_male_cousin',
  堂弟: 'younger_male_cousin',
  堂姐: 'older_female_cousin',
  堂妹: 'younger_female_cousin',
  堂亲: 'cousin',
  表亲: 'cousin',
  阿姨: 'maternal_aunt',
  姑姑: 'paternal_aunt',
  舅舅: 'maternal_uncle',
  叔叔: 'paternal_uncle',
  老婆: 'wife',
  老公: 'husband',
  同事: 'colleague',
  朋友: 'friend',
};

const RELATION_PRIORITY: Record<string, number> = {
  妈妈: 100,
  爸爸: 100,
  老婆: 100,
  老公: 100,
  姐姐: 95,
  妹妹: 95,
  哥哥: 95,
  弟弟: 95,
  兄弟姐妹: 40,
  阿姨: 90,
  舅舅: 90,
  姑姑: 90,
  叔叔: 90,
  表姐: 95,
  表妹: 95,
  表哥: 95,
  表弟: 95,
  表亲: 45,
  堂姐: 95,
  堂妹: 95,
  堂哥: 95,
  堂弟: 95,
  堂亲: 45,
  侄女: 95,
  侄子: 95,
  侄辈: 45,
  外甥女: 95,
  外甥: 95,
  外甥辈: 45,
  junior_relative: 20,
  同事: 70,
  朋友: 70,
  孩子: 30,
  配偶: 30,
  家人: 10,
};

function getRelationCanonicalGroup(label: string): RelationCanonicalGroup {
  if (['妈妈', '爸爸', '父母'].includes(label)) return 'parent';
  if (['姐姐', '妹妹', '哥哥', '弟弟', '兄弟姐妹'].includes(label)) return 'sibling';
  if (['老婆', '老公', '配偶'].includes(label)) return 'spouse';
  if (['孩子', '儿子', '女儿'].includes(label)) return 'child_generic';
  if (['阿姨', '舅舅', '姑姑', '叔叔'].includes(label)) return 'senior_any';
  if (['表姐', '表妹', '表哥', '表弟', '表亲', '堂姐', '堂妹', '堂哥', '堂弟', '堂亲'].includes(label)) return 'cousin_any';
  if (['外甥女', '外甥', '外甥辈', '侄女', '侄子', '侄辈', 'junior_relative'].includes(label)) return 'junior_any';
  if (['同事', '朋友'].includes(label)) return 'social';
  return 'other';
}

function getRelationConflictCluster(label: string): 'family_role' | null {
  const group = getRelationCanonicalGroup(label);
  if (['parent', 'sibling', 'child_generic', 'cousin_any', 'senior_any', 'junior_any'].includes(group)) return 'family_role';
  return null;
}

function normalizeRelationIndexes(
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
  evidenceIndex: RelationEvidenceIndex,
): { kinshipIndex: Record<string, string[]>; nameIndex: Record<string, string[]> } {
  const normalizedNameIndex: Record<string, string[]> = {};
  const normalizedKinshipIndex: Record<string, string[]> = {};

  for (const [name, labels] of Object.entries(nameIndex)) {
    const grouped = new Map<RelationCanonicalGroup, string>();
    const otherLabels: string[] = [];

    for (const label of labels) {
      const group = getRelationCanonicalGroup(label);
      if (group === 'other') {
        if (!otherLabels.includes(label)) otherLabels.push(label);
        continue;
      }
      const existing = grouped.get(group);
      if (!existing) {
        grouped.set(group, label);
        continue;
      }
      const currentEvidence = evidenceIndex[name]?.[label] || 0;
      const existingEvidence = evidenceIndex[name]?.[existing] || 0;
      if (currentEvidence > existingEvidence) {
        grouped.set(group, label);
        continue;
      }
      if (currentEvidence < existingEvidence) continue;
      const currentPriority = RELATION_PRIORITY[label] || 0;
      const existingPriority = RELATION_PRIORITY[existing] || 0;
      if (currentPriority > existingPriority) {
        grouped.set(group, label);
      }
    }

    const conflictResolved = new Map<string, string>();
    const nonConflictingLabels: string[] = [];
    for (const label of grouped.values()) {
      const cluster = getRelationConflictCluster(label);
      if (!cluster) {
        if (!nonConflictingLabels.includes(label)) nonConflictingLabels.push(label);
        continue;
      }
      const existing = conflictResolved.get(cluster);
      if (!existing) {
        conflictResolved.set(cluster, label);
        continue;
      }
      const currentEvidence = evidenceIndex[name]?.[label] || 0;
      const existingEvidence = evidenceIndex[name]?.[existing] || 0;
      if (currentEvidence > existingEvidence) {
        conflictResolved.set(cluster, label);
        continue;
      }
      if (currentEvidence < existingEvidence) continue;
      const currentPriority = RELATION_PRIORITY[label] || 0;
      const existingPriority = RELATION_PRIORITY[existing] || 0;
      if (currentPriority > existingPriority) {
        conflictResolved.set(cluster, label);
      }
    }

    const resolvedLabels = [...conflictResolved.values(), ...nonConflictingLabels, ...otherLabels];
    if (resolvedLabels.length === 0) continue;
    normalizedNameIndex[name] = resolvedLabels;
    for (const label of resolvedLabels) {
      pushIndex(normalizedKinshipIndex, label, name);
    }
  }

  for (const [label, names] of Object.entries(kinshipIndex)) {
    if (normalizedKinshipIndex[label]) continue;
    for (const name of names) {
      if (!normalizedNameIndex[name]) continue;
      if (normalizedNameIndex[name].includes(label)) {
        pushIndex(normalizedKinshipIndex, label, name);
      }
    }
  }

  return {
    kinshipIndex: normalizedKinshipIndex,
    nameIndex: normalizedNameIndex,
  };
}

function pushIndex(index: Record<string, string[]>, key: string, value: string): void {
  if (!key || !value) return;
  if (!index[key]) index[key] = [];
  if (!index[key].includes(value)) index[key].push(value);
}

function addNameRelation(nameIndex: Record<string, string[]>, name: string, relationLabel: string): void {
  if (!relationLabel || !name) return;
  if (!nameIndex[name]) nameIndex[name] = [];
  if (!nameIndex[name].includes(relationLabel)) nameIndex[name].push(relationLabel);
}

function addKnownRelation(
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
  relationLabel: string,
  name: string,
  score = 0.5,
): void {
  pushIndex(kinshipIndex, relationLabel, name);
  addNameRelation(nameIndex, name, relationLabel);
  if (!activeRelationEvidenceIndex) return;
  if (!activeRelationEvidenceIndex[name]) activeRelationEvidenceIndex[name] = {};
  const existingScore = activeRelationEvidenceIndex[name][relationLabel] || 0;
  if (score > existingScore) activeRelationEvidenceIndex[name][relationLabel] = score;
}

function normalizePersonName(raw: string): string {
  return normalizeFamilyName(raw);
}

function inferDossierRelationLabel(text: string): string | null {
  return inferFamilyMemberRelation(text)?.relation || null;
}

function normalizeGraphRelationLabel(relation: string): string {
  return KINSHIP_LABELS[relation] || relation;
}

function resolveGraphRelationLabel(
  relation: string,
  relatedProfile: RoleplayGraphProfile,
): string {
  const gender = getProfileGender(relatedProfile);
  switch (relation) {
    case 'spouse_of':
      if (gender === 'female') return '老婆';
      if (gender === 'male') return '老公';
      return '配偶';
    case 'parent_of':
      if (gender === 'female') return '妈妈';
      if (gender === 'male') return '爸爸';
      return '父母';
    case 'child_of':
      if (gender === 'female') return '女儿';
      if (gender === 'male') return '儿子';
      return '孩子';
    case 'junior_relative':
      return '晚辈';
    default:
      return normalizeGraphRelationLabel(relation);
  }
}

function extractProfileHint(profile: RoleplayGraphProfile): string {
  if (!profile) return '';
  const parts: string[] = [];
  if (profile.relation_to_user) parts.push(profile.relation_to_user);
  if (profile.occupation) parts.push(`做${profile.occupation}`);
  if (profile.traits?.length) parts.push(`性格${profile.traits.join('、')}`);
  return parts.join('，');
}

function inferRelationFromProfile(profile: RoleplayGraphProfile): string | null {
  if (!profile) return null;
  const text = `${profile.relation_to_user || ''} ${profile.description || ''}`;
  return inferDossierRelationLabel(text);
}

function seedFromDossierEntries(
  graph: RoleplayGraphLike,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
  entries: string[] | undefined,
  fallbackRelation: string | null = null,
  score = 0.98,
): void {
  for (const item of parseFamilyNetworkEntries(entries, fallbackRelation)) {
    const relationLabel = (item.relation && item.relation !== '家人' ? item.relation : null)
      || fallbackRelation
      || inferRelationFromProfile(graph.getPersonProfile(item.name))
      || '家人';
    addKnownRelation(kinshipIndex, nameIndex, relationLabel, item.name, score);
  }
}

function getRelatedPerspectiveMemberScore(relationLabel: string): number {
  if (['妈妈', '爸爸', '父母', '姐姐', '妹妹', '哥哥', '弟弟', '儿子', '女儿', '孩子', '老婆', '老公', '配偶'].includes(relationLabel)) {
    return 0.28;
  }
  return 0.72;
}

function getExtendedFamilyMembers(familyNetwork: RoleplayFamilyNetwork | undefined): FamilyNetworkMember[] {
  if (!familyNetwork) return [];
  if (familyNetwork.extendedMembers?.length) {
    return familyNetwork.extendedMembers
      .map((member: FamilyNetworkMember) => ({
        name: normalizePersonName(member.name),
        relation: member.relation || '家人',
        side: member.side || 'unknown',
        generation: member.generation || 'extended',
      }))
      .filter((member: FamilyNetworkMember) => member.name.length >= 2);
  }
  return parseFamilyNetworkText(familyNetwork.extended || '');
}

function seedFromProfileDossier(
  graph: RoleplayGraphLike,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
  profile: RoleplayGraphProfile,
  perspective: 'self' | 'related' = 'related',
): void {
  const familyNetwork = profile?.dossier?.familyNetwork;
  if (!familyNetwork) return;

  if (perspective === 'self') {
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.parents, null, 0.98);
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.siblings, null, 0.98);
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.children, '孩子', 0.98);
  } else {
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.parents, null, 0.34);
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.siblings, null, 0.34);
    seedFromDossierEntries(graph, kinshipIndex, nameIndex, familyNetwork.children, '孩子', 0.34);
  }

  if (familyNetwork.spouse && perspective === 'self') {
    const spouseMember = parseFamilyMemberEntry(familyNetwork.spouse, '配偶');
    if (spouseMember) {
      const spouseLabel = (spouseMember.relation && spouseMember.relation !== '家人' ? spouseMember.relation : null)
        || inferRelationFromProfile(graph.getPersonProfile(spouseMember.name))
        || '配偶';
      addKnownRelation(kinshipIndex, nameIndex, spouseLabel, spouseMember.name, 0.98);
    }
  }

  for (const member of getExtendedFamilyMembers(familyNetwork)) {
    const relationLabel = (member.relation && member.relation !== '家人' ? member.relation : null)
      || inferRelationFromProfile(graph.getPersonProfile(member.name))
      || '家人';
    addKnownRelation(
      kinshipIndex,
      nameIndex,
      relationLabel,
      member.name,
      perspective === 'self' ? 0.98 : getRelatedPerspectiveMemberScore(relationLabel),
    );
  }
}

function mergeFactRecord(
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
  roleplayName: string,
  fact: RoleplayFactRecord,
): void {
  if (fact.subject_name !== roleplayName || !fact.object_name) return;
  const label = normalizeGraphRelationLabel(fact.predicate);
  addKnownRelation(kinshipIndex, nameIndex, label, fact.object_name, 0.96);
}

function inferProfileReferences(
  graph: RoleplayGraphLike,
  roleplayName: string,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  for (const personName of graph.getAllPersonNames()) {
    if (!personName || personName === roleplayName) continue;
    const profile = graph.getPersonProfile(personName);
    if (!profile) continue;
    const refText = `${profile.relation_to_user || ''} ${profile.description || ''}`;
    if (!refText.includes(roleplayName)) continue;
    const explicitLabel = inferDossierRelationLabel(refText);

    for (const candidate of SELF_RELATION_PATTERNS) {
      if (!candidate.pattern.test(refText)) continue;
      const label = explicitLabel || normalizeGraphRelationLabel(candidate.predicate);
      addKnownRelation(kinshipIndex, nameIndex, label, personName, explicitLabel ? 0.94 : 0.88);
      break;
    }
  }
}

function inferParentSiblingLabel(
  parentLabel: string,
  siblingProfile: RoleplayGraphProfile,
): string {
  const text = `${siblingProfile?.relation_to_user || ''} ${siblingProfile?.description || ''}`;
  if (/姑姑/.test(text)) return '姑姑';
  if (/阿姨|姨妈/.test(text)) return '阿姨';
  if (/舅舅/.test(text)) return '舅舅';
  if (/叔叔/.test(text)) return '叔叔';
  if (parentLabel === '妈妈') {
    if (/姐|妹/.test(text)) return '阿姨';
    if (/哥|弟|兄/.test(text)) return '舅舅';
    return '阿姨';
  }
  if (/姐|妹/.test(text)) return '姑姑';
  if (/哥|弟|兄/.test(text)) return '叔叔';
  return '叔叔';
}

function getProfileGender(profile: RoleplayGraphProfile): 'male' | 'female' | 'unknown' {
  const gender = profile?.dossier?.basicInfo?.gender;
  if (gender === '男') return 'male';
  if (gender === '女') return 'female';
  return 'unknown';
}

function getProfileBirthYear(profile: RoleplayGraphProfile): number | null {
  return profile?.dossier?.basicInfo?.birthYear ?? null;
}

function inferGenderFromRelationHint(relationHint?: string): 'male' | 'female' | 'unknown' {
  if (!relationHint) return 'unknown';
  if (/(女儿|姐姐|妹妹|堂姐|表姐|堂妹|表妹)/.test(relationHint)) return 'female';
  if (/(儿子|哥哥|弟弟|堂哥|表哥|堂弟|表弟)/.test(relationHint)) return 'male';
  return 'unknown';
}

function inferCousinBranch(label: string): 'paternal' | 'maternal' | 'unknown' {
  if (['姑姑', '叔叔', '堂姐', '堂妹', '堂哥', '堂弟', '堂亲'].includes(label)) return 'paternal';
  if (['阿姨', '舅舅', '表姐', '表妹', '表哥', '表弟', '表亲'].includes(label)) return 'maternal';
  return 'unknown';
}

function inferSeniorRelativeLabel(
  profile: RoleplayGraphProfile,
  branch: 'paternal' | 'maternal',
  relationHint?: string,
): string {
  const text = `${relationHint || ''} ${profile?.relation_to_user || ''} ${profile?.description || ''}`;
  if (branch === 'maternal') {
    if (/阿姨|姨妈/.test(text)) return '阿姨';
    if (/舅舅/.test(text)) return '舅舅';
  } else if (branch === 'paternal') {
    if (/姑姑/.test(text)) return '姑姑';
    if (/叔叔/.test(text)) return '叔叔';
  }
  if (/(妈妈|母亲|妈)/.test(text)) return branch === 'maternal' ? '阿姨' : '姑姑';
  if (/(爸爸|父亲|爸)/.test(text)) return branch === 'maternal' ? '舅舅' : '叔叔';
  const gender = getProfileGender(profile) !== 'unknown'
    ? getProfileGender(profile)
    : inferGenderFromRelationHint(relationHint);
  if (branch === 'maternal') return gender === 'male' ? '舅舅' : '阿姨';
  return gender === 'female' ? '姑姑' : '叔叔';
}

function inferCousinLabel(
  profile: RoleplayGraphProfile,
  options?: { branch?: 'paternal' | 'maternal' | 'unknown'; selfProfile?: RoleplayGraphProfile; fallback?: string; relationHint?: string },
): string {
  const fallback = options?.fallback || (options?.branch === 'paternal' ? '堂亲' : '表亲');
  const relationHint = options?.relationHint || '';
  if (/堂姐|表姐/.test(relationHint)) return relationHint.match(/堂姐|表姐/)?.[0] || fallback;
  if (/堂妹|表妹/.test(relationHint)) return relationHint.match(/堂妹|表妹/)?.[0] || fallback;
  if (/堂哥|表哥/.test(relationHint)) return relationHint.match(/堂哥|表哥/)?.[0] || fallback;
  if (/堂弟|表弟/.test(relationHint)) return relationHint.match(/堂弟|表弟/)?.[0] || fallback;
  if (/堂亲|表亲/.test(relationHint)) return relationHint.match(/堂亲|表亲/)?.[0] || fallback;
  const text = `${profile?.relation_to_user || ''} ${profile?.description || ''}`;
  if (/堂姐|表姐/.test(text)) return '堂姐';
  if (/堂妹|表妹/.test(text)) return '堂妹';
  if (/堂哥|表哥/.test(text)) return '堂哥';
  if (/堂弟|表弟/.test(text)) return '堂弟';
  const branch = options?.branch || 'unknown';
  const gender = getProfileGender(profile) !== 'unknown'
    ? getProfileGender(profile)
    : inferGenderFromRelationHint(relationHint);
  const selfBirthYear = getProfileBirthYear(options?.selfProfile || null);
  const cousinBirthYear = getProfileBirthYear(profile);
  const prefix = branch === 'paternal' ? '堂' : branch === 'maternal' ? '表' : '';
  if (prefix && gender !== 'unknown' && selfBirthYear !== null && cousinBirthYear !== null) {
    const older = cousinBirthYear < selfBirthYear;
    if (gender === 'female') return `${prefix}${older ? '姐' : '妹'}`;
    return `${prefix}${older ? '哥' : '弟'}`;
  }
  return fallback;
}

function collectChildCandidates(
  familyNetwork: RoleplayFamilyNetwork | undefined,
): Array<{ name: string; relationHint?: string }> {
  if (!familyNetwork) return [];
  const candidates: Array<{ name: string; relationHint?: string }> = [];
  for (const item of parseFamilyNetworkEntries(familyNetwork.children, '孩子')) {
    candidates.push({ name: item.name, relationHint: item.relation });
  }
  for (const item of getExtendedFamilyMembers(familyNetwork)) {
    if (item.generation !== 'child' && !['儿子', '女儿', '孩子', '堂姐', '堂妹', '堂哥', '堂弟', '堂亲', '表姐', '表妹', '表哥', '表弟', '表亲'].includes(item.relation)) continue;
    candidates.push({ name: item.name, relationHint: item.relation });
  }
  return candidates;
}

function isGraphChildRelation(relation: string): boolean {
  return ['child_of', 'son', 'daughter'].includes(relation);
}

function collectParentCandidates(
  familyNetwork: RoleplayFamilyNetwork | undefined,
): Array<{ name: string; relationHint?: string }> {
  if (!familyNetwork) return [];
  const candidates: Array<{ name: string; relationHint?: string }> = [];
  for (const item of parseFamilyNetworkEntries(familyNetwork.parents)) {
    candidates.push({ name: item.name, relationHint: item.relation });
  }
  for (const item of getExtendedFamilyMembers(familyNetwork)) {
    if (item.generation !== 'parent' && !['妈妈', '爸爸', '母亲', '父亲', '妈', '爸'].includes(item.relation)) continue;
    candidates.push({ name: item.name, relationHint: item.relation });
  }
  return candidates;
}

function inferJuniorBranch(label: string): 'paternal' | 'maternal' | 'unknown' {
  if (['侄女', '侄子', '侄辈'].includes(label)) return 'paternal';
  if (['外甥女', '外甥', '外甥辈'].includes(label)) return 'maternal';
  return 'unknown';
}

function inferSiblingLabelFromJuniorRelative(
  selfProfile: RoleplayGraphProfile,
  siblingProfile: RoleplayGraphProfile,
  branch: 'paternal' | 'maternal',
  relationHint?: string,
): string {
  const text = `${relationHint || ''} ${siblingProfile?.relation_to_user || ''} ${siblingProfile?.description || ''}`;
  if (branch === 'maternal') {
    if (/姐姐/.test(text)) return '姐姐';
    if (/妹妹/.test(text)) return '妹妹';
    const selfBirthYear = getProfileBirthYear(selfProfile);
    const siblingBirthYear = getProfileBirthYear(siblingProfile);
    if (selfBirthYear !== null && siblingBirthYear !== null) {
      return siblingBirthYear < selfBirthYear ? '姐姐' : '妹妹';
    }
    return '兄弟姐妹';
  }
  if (/哥哥/.test(text)) return '哥哥';
  if (/弟弟/.test(text)) return '弟弟';
  const selfBirthYear = getProfileBirthYear(selfProfile);
  const siblingBirthYear = getProfileBirthYear(siblingProfile);
  if (selfBirthYear !== null && siblingBirthYear !== null) {
    return siblingBirthYear < selfBirthYear ? '哥哥' : '弟弟';
  }
  return '兄弟姐妹';
}

function inferJuniorRelativeLabel(
  profile: RoleplayGraphProfile,
  branch: 'paternal' | 'maternal',
  relationHint?: string,
): string {
  const hint = relationHint || '';
  if (branch === 'paternal') {
    if (/侄女/.test(hint)) return '侄女';
    if (/侄子/.test(hint)) return '侄子';
  } else {
    if (/外甥女/.test(hint)) return '外甥女';
    if (/外甥/.test(hint)) return '外甥';
  }
  const gender = getProfileGender(profile) !== 'unknown'
    ? getProfileGender(profile)
    : inferGenderFromRelationHint(hint);
  if (branch === 'paternal') {
    if (gender === 'female') return '侄女';
    if (gender === 'male') return '侄子';
    return '侄辈';
  }
  if (gender === 'female') return '外甥女';
  if (gender === 'male') return '外甥';
  return '外甥辈';
}

function propagateJuniorRelationsFromParent(
  graph: RoleplayGraphLike,
  roleplayName: string,
  parentName: string,
  branch: 'paternal' | 'maternal',
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  const parentProfile = graph.getPersonProfile(parentName);
  const parentFamily = parentProfile?.dossier?.familyNetwork;
  const childCandidates: Array<{ name: string; relationHint?: string }> = [
    ...(graph.getRelatedPersons(parentName) || [])
      .filter((edge) => isGraphChildRelation(edge.relation))
      .map((edge) => ({ name: edge.name })),
    ...collectChildCandidates(parentFamily),
  ];
  for (const candidate of childCandidates) {
    const juniorName = normalizePersonName(candidate.name);
    if (!juniorName || juniorName === roleplayName || juniorName === parentName) continue;
    const juniorProfile = graph.getPersonProfile(juniorName);
    addKnownRelation(
      kinshipIndex,
      nameIndex,
      inferJuniorRelativeLabel(juniorProfile, branch, candidate.relationHint),
      juniorName,
      0.58,
    );
  }
}

function propagateSeniorRelationsFromJuniorRelative(
  graph: RoleplayGraphLike,
  selfProfile: RoleplayGraphProfile,
  roleplayName: string,
  juniorName: string,
  juniorLabel: string,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  const branch = inferJuniorBranch(juniorLabel);
  if (branch === 'unknown') return;
  const juniorProfile = graph.getPersonProfile(juniorName);
  const juniorFamily = juniorProfile?.dossier?.familyNetwork;
  const rawParentCandidates: Array<{ name: string; relationHint?: string }> = [
    ...(graph.getRelatedPersons(juniorName) || [])
      .filter((edge) => branch === 'maternal'
        ? edge.relation === 'mother_of' || edge.relation === 'parent_of'
        : edge.relation === 'father_of' || edge.relation === 'parent_of')
      .map((edge) => ({ name: edge.name, relationHint: edge.relation })),
    ...collectParentCandidates(juniorFamily),
  ];
  const parentCandidates = rawParentCandidates.filter((candidate) => {
    const relationHint = candidate.relationHint || '';
    if (branch === 'maternal' && /(妈妈|母亲|妈|mother_of|parent_of)/.test(relationHint)) return true;
    if (branch === 'paternal' && /(爸爸|父亲|爸|father_of|parent_of)/.test(relationHint)) return true;
    const candidateProfile = graph.getPersonProfile(candidate.name);
    const candidateGender = getProfileGender(candidateProfile);
    return branch === 'maternal' ? candidateGender === 'female' : candidateGender === 'male';
  });

  for (const candidate of parentCandidates) {
    const parentName = normalizePersonName(candidate.name);
    if (!parentName || parentName === roleplayName || parentName === juniorName) continue;
    const parentProfile = graph.getPersonProfile(parentName);
    addKnownRelation(
      kinshipIndex,
      nameIndex,
      inferSiblingLabelFromJuniorRelative(selfProfile, parentProfile, branch, candidate.relationHint),
      parentName,
      0.86,
    );
    seedFromProfileDossier(graph, kinshipIndex, nameIndex, parentProfile);
    propagateJuniorRelationsFromParent(graph, roleplayName, parentName, branch, kinshipIndex, nameIndex);
  }
}

function propagateCousinRelationsFromRelative(
  graph: RoleplayGraphLike,
  selfProfile: RoleplayGraphProfile,
  roleplayName: string,
  relativeName: string,
  relativeLabel: string,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  const branch = inferCousinBranch(relativeLabel);
  if (branch === 'unknown') return;
  const relativeProfile = graph.getPersonProfile(relativeName);
  const relativeFamily = relativeProfile?.dossier?.familyNetwork;
  const childCandidates: Array<{ name: string; relationHint?: string }> = [
    ...(graph.getRelatedPersons(relativeName) || [])
      .filter((edge) => isGraphChildRelation(edge.relation))
      .map((edge) => ({ name: edge.name })),
    ...collectChildCandidates(relativeFamily),
  ];
  for (const candidate of childCandidates) {
    const cousinName = normalizePersonName(candidate.name);
    if (!cousinName || cousinName === roleplayName) continue;
    const cousinProfile = graph.getPersonProfile(cousinName);
    const cousinLabel = inferCousinLabel(cousinProfile, {
      branch,
      selfProfile,
      fallback: branch === 'paternal' ? '堂亲' : '表亲',
      relationHint: candidate.relationHint,
    });
    addKnownRelation(kinshipIndex, nameIndex, cousinLabel, cousinName, 0.6);
  }
}

function propagateSeniorRelationsFromCousin(
  graph: RoleplayGraphLike,
  selfProfile: RoleplayGraphProfile,
  roleplayName: string,
  cousinName: string,
  cousinLabel: string,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  const branch = inferCousinBranch(cousinLabel);
  if (branch === 'unknown') return;
  const cousinProfile = graph.getPersonProfile(cousinName);
  const cousinFamily = cousinProfile?.dossier?.familyNetwork;
  const parentCandidates: Array<{ name: string; relationHint?: string }> = [
    ...(graph.getRelatedPersons(cousinName) || [])
      .filter((edge) => edge.relation === 'mother_of' || edge.relation === 'father_of' || edge.relation === 'parent_of')
      .map((edge) => ({ name: edge.name, relationHint: edge.relation })),
    ...collectParentCandidates(cousinFamily),
  ];

  for (const candidate of parentCandidates) {
    const parentName = normalizePersonName(candidate.name);
    if (!parentName || parentName === roleplayName || parentName === cousinName) continue;
    const parentProfile = graph.getPersonProfile(parentName);
    const seniorLabel = inferSeniorRelativeLabel(parentProfile, branch, candidate.relationHint);
    addKnownRelation(kinshipIndex, nameIndex, seniorLabel, parentName, 0.62);
    seedFromProfileDossier(graph, kinshipIndex, nameIndex, parentProfile);
    propagateCousinRelationsFromRelative(
      graph,
      selfProfile,
      roleplayName,
      parentName,
      seniorLabel,
      kinshipIndex,
      nameIndex,
    );
  }
}

function propagateMultiHopRelations(
  graph: RoleplayGraphLike,
  roleplayName: string,
  kinshipIndex: Record<string, string[]>,
  nameIndex: Record<string, string[]>,
): void {
  const selfProfile = graph.getPersonProfile(roleplayName);
  const directLabels = new Map<string, string[]>();
  for (const [relationLabel, names] of Object.entries(kinshipIndex)) {
    for (const name of names) {
      if (!directLabels.has(name)) directLabels.set(name, []);
      const labels = directLabels.get(name)!;
      if (!labels.includes(relationLabel)) labels.push(relationLabel);
    }
  }

  for (const [relativeName, labels] of directLabels.entries()) {
    const relativeProfile = graph.getPersonProfile(relativeName);
    seedFromProfileDossier(graph, kinshipIndex, nameIndex, relativeProfile);
    for (const label of labels) {
      if (['阿姨', '姑姑', '舅舅', '叔叔'].includes(label)) {
        propagateCousinRelationsFromRelative(
          graph,
          selfProfile,
          roleplayName,
          relativeName,
          label,
          kinshipIndex,
          nameIndex,
        );
      }
      if (['堂姐', '堂妹', '堂哥', '堂弟', '堂亲', '表姐', '表妹', '表哥', '表弟', '表亲'].includes(label)) {
        propagateSeniorRelationsFromCousin(
          graph,
          selfProfile,
          roleplayName,
          relativeName,
          label,
          kinshipIndex,
          nameIndex,
        );
      }
      if (['侄女', '侄子', '侄辈', '外甥女', '外甥', '外甥辈'].includes(label)) {
        propagateSeniorRelationsFromJuniorRelative(
          graph,
          selfProfile,
          roleplayName,
          relativeName,
          label,
          kinshipIndex,
          nameIndex,
        );
      }
    }

    const relativeEdges = graph.getRelatedPersons(relativeName) || [];
    for (const edge of relativeEdges) {
      if (edge.name === roleplayName) continue;
      const propagated = DIRECT_PROPAGATION_MAP[edge.relation];
      if (!propagated) continue;
      if (labels.some((label) => ['姐姐', '妹妹', '哥哥', '弟弟', '兄弟姐妹'].includes(label))) {
        if (['妈妈', '爸爸', '阿姨', '舅舅', '姑姑', '叔叔', '表亲'].includes(propagated)) {
          addKnownRelation(kinshipIndex, nameIndex, propagated, edge.name, 0.66);
        }
      }
      if (labels.some((label) => label === '妈妈' || label === '爸爸')) {
        const edgeProfileLabel = inferRelationFromProfile(graph.getPersonProfile(edge.name));
        if (propagated === '兄弟姐妹' && edgeProfileLabel) {
          addKnownRelation(kinshipIndex, nameIndex, edgeProfileLabel, edge.name, 0.7);
        }
      }
    }

    if (labels.some((label) => label === '妈妈' || label === '爸爸')) {
      const parentLabel = labels.find((label) => label === '妈妈' || label === '爸爸')!;
      const parentSiblingNames = new Set<string>();

      for (const edge of relativeEdges) {
        if (edge.name === roleplayName) continue;
        if (!['sibling_of', 'elder_sister', 'younger_sister', 'elder_brother', 'younger_brother'].includes(edge.relation)) continue;
        parentSiblingNames.add(edge.name);
      }

      const parentFamily = relativeProfile?.dossier?.familyNetwork;
      for (const item of parseFamilyNetworkEntries(parentFamily?.siblings)) {
        if (item.name !== roleplayName) parentSiblingNames.add(item.name);
      }
      for (const item of getExtendedFamilyMembers(parentFamily)) {
        const itemLabel = item.relation || inferRelationFromProfile(graph.getPersonProfile(item.name));
        if (['阿姨', '姑姑', '舅舅', '叔叔'].includes(itemLabel || '')) parentSiblingNames.add(item.name);
      }

      for (const parentSiblingName of parentSiblingNames) {
        if (parentSiblingName === roleplayName) continue;
        const parentSiblingProfile = graph.getPersonProfile(parentSiblingName);
        const parentSiblingLabel = inferParentSiblingLabel(parentLabel, parentSiblingProfile);
        addKnownRelation(kinshipIndex, nameIndex, parentSiblingLabel, parentSiblingName, 0.72);
        seedFromProfileDossier(graph, kinshipIndex, nameIndex, parentSiblingProfile);
        propagateCousinRelationsFromRelative(
          graph,
          selfProfile,
          roleplayName,
          parentSiblingName,
          parentSiblingLabel,
          kinshipIndex,
          nameIndex,
        );
      }
    }
  }
}

function cacheDerivedFacts(
  sqlite: RoleplaySQLiteLike | null | undefined,
  roleplayName: string,
  kinshipIndex: Record<string, string[]>,
): void {
  if (!sqlite) return;
  for (const [label, names] of Object.entries(kinshipIndex)) {
    const predicate = LABEL_TO_PREDICATE[label];
    if (!predicate) continue;
    for (const name of names) {
      upsertRoleplayFact(sqlite, {
        sessionId: `derived_${roleplayName}`,
        roleplayName,
        subjectName: roleplayName,
        predicate,
        objectName: name,
        sourceMessage: '[roleplay-fact-sheet-derived]',
        scope: 'taixu_confirmed',
        confidence: 0.72,
      });
    }
  }
}

export function resolveRoleplayRelations(
  graph: RoleplayGraphLike,
  sqlite: RoleplaySQLiteLike | null | undefined,
  roleplayName: string,
): ResolvedRoleplayRelations {
  const kinshipIndex: Record<string, string[]> = {};
  const nameIndex: Record<string, string[]> = {};
  const evidenceIndex: RelationEvidenceIndex = {};
  const selfProfile = graph.getPersonProfile(roleplayName);
  const selfHint = extractProfileHint(selfProfile);
  activeRelationEvidenceIndex = evidenceIndex;

  try {
    seedFromProfileDossier(graph, kinshipIndex, nameIndex, selfProfile, 'self');

    for (const relation of graph.getRelatedPersons(roleplayName) || []) {
      addKnownRelation(
        kinshipIndex,
        nameIndex,
        resolveGraphRelationLabel(relation.relation, graph.getPersonProfile(relation.name)),
        relation.name,
        0.82,
      );
    }
    for (const relation of graph.getRelatedPersonsN([roleplayName], 2, 0.3) || []) {
      addKnownRelation(
        kinshipIndex,
        nameIndex,
        resolveGraphRelationLabel(relation.relation, graph.getPersonProfile(relation.name)),
        relation.name,
        0.45,
      );
    }
    if (sqlite) {
      for (const fact of listRoleplayFacts(sqlite, roleplayName)) {
        mergeFactRecord(kinshipIndex, nameIndex, roleplayName, fact);
      }
    }

    inferProfileReferences(graph, roleplayName, kinshipIndex, nameIndex);
    propagateMultiHopRelations(graph, roleplayName, kinshipIndex, nameIndex);
    const normalized = normalizeRelationIndexes(kinshipIndex, nameIndex, evidenceIndex);
    cacheDerivedFacts(sqlite, roleplayName, normalized.kinshipIndex);

    return { kinshipIndex: normalized.kinshipIndex, nameIndex: normalized.nameIndex, selfHint };
  } finally {
    activeRelationEvidenceIndex = null;
  }
}
