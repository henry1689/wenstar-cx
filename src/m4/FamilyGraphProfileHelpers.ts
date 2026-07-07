export interface PersonProfile {
  name: string;
  relation_to_user: string;
  first_mentioned?: string;
  last_mentioned: string;
  mention_count: number;
  appearance?: string;
  body_features?: string;
  style?: string;
  traits?: string[];
  personality?: string;
  occupation?: string;
  interests?: string[];
  habits?: string;
  psychology?: string;
  voice?: string;
  description?: string;
  timeline?: Array<{
    date: string;
    summary: string;
    emotion?: string;
  }>;
  asked_questions?: string[];
  completeness?: number;
  dossier?: PersonDossier;
  pendingItems?: PendingItem[];
  conflicts?: Array<{ field: string; oldValue: string; newValue: string; timestamp: string }>;
  conflict?: boolean;
}

export type PersonProfileConflict = NonNullable<PersonProfile['conflicts']>[number];

export type LegacyProfileFields = {
  备注?: string;
  note?: string;
  context?: string;
  description?: string;
};

export interface FamilyNetworkMember {
  name: string;
  relation: string;
  side?: 'maternal' | 'paternal' | 'unknown';
  generation?: 'parent' | 'peer' | 'child' | 'extended';
}

export interface PersonDossier {
  basicInfo: {
    gender?: string;
    birthYear?: number;
    birthPlace?: string;
    education?: string;
    maritalStatus?: string;
    zodiac?: string;
    ethnicity?: string;
  };
  contact: {
    phone?: string;
    wechat?: string;
    address?: string;
    email?: string;
    workplace?: string;
  };
  lifeResume: {
    timeline: Array<{ date: string; summary: string; emotion?: string }>;
    careerHistory?: string;
    notableEvents?: string[];
  };
  imageTraits: {
    looks?: string;
    bodyFeatures?: string;
    style?: string;
    voice?: string;
    distinguishingMarks?: string;
    scent?: string;
    feminineDetails?: {
      firstImpression?: string;
      stature?: string;
      measurements?: string;
      breasts?: string;
      buttocks?: string;
      waist?: string;
      legs?: string;
      skin?: string;
      hands?: string;
      lips?: string;
      eyes?: string;
      hair?: string;
      allure?: string;
      bodyScent?: string;
      touch?: string;
      intimateReaction?: string;
      memorableTraits?: string;
    };
  };
  personalityPrefs: {
    traits: string[];
    description?: string;
    interests: string[];
    habits?: string;
    psychology?: string;
  };
  relationMap: {
    relationToUser: string;
    intersections?: {
      metWhen?: string;
      workTogether?: string;
      lifeIntersection?: string;
      emotionalAssessment?: string;
      interestRelation?: string;
      sharedEvents?: Array<{
        date: string;
        event: string;
        type: 'work' | 'life' | 'family' | 'business';
      }>;
    };
    notes?: string;
  };
  familyNetwork: {
    parents?: string[];
    spouse?: string;
    children?: string[];
    siblings?: string[];
    extended?: string;
    extendedMembers?: FamilyNetworkMember[];
  };
  health: {
    condition?: string;
    medicalHistory?: string;
    allergies?: string;
    lifestyle?: string;
  };
  lifeMilestones: Array<{
    date: string;
    event: string;
    type: 'birth' | 'marriage' | 'childbirth' | 'death' | 'career' | 'education' | 'other';
    detail?: string;
  }>;
  socialCapital: {
    colleagues?: string[];
    friends?: string[];
    clients?: string[];
    description?: string;
  };
  memoryAnchors: {
    diamondIds: string[];
  };
}

export interface PendingItem {
  field: string;
  value: string;
  source: string;
  timestamp: string;
  confirmed: boolean;
}

export const PROFILE_CONFLICT_PAIRS: Array<[RegExp, RegExp]> = [
  [/高(?!中)/, /矮/], [/瘦/, /胖/], [/长发/, /短发/], [/大胸|丰满/, /平胸|飞机场|贫乳/],
  [/白/, /黑/], [/大眼睛/, /小眼睛/], [/瓜子脸|圆脸/, /方脸|长脸/], [/双眼皮/, /单眼皮/],
  [/长发/, /短发/], [/卷发/, /直发/], [/戴眼镜/, /不戴眼镜/],
  [/外向|开朗|活泼/, /内向|安静|腼腆/], [/急脾气|暴躁/, /温和|慢性子|温柔/],
  [/大方/, /小气|抠门/], [/勤快|勤奋|勤劳/, /懒|懒惰|懒散/],
  [/乐观/, /悲观|消极/], [/细心|细致/, /粗心|马虎|大大咧咧/],
  [/创业|老板|ceo|创始人|总经理/, /员工|打工|上班族|基层/],
  [/全职/, /兼职|临时/],
  [/已婚|有家室/, /未婚|单身/], [/有孩子|有小孩/, /没孩子|丁克/],
  [/本地人/, /外地人/],
];

export function calcProfileCompleteness(profile: PersonProfile): number {
  let score = 0;
  if (profile.relation_to_user && profile.relation_to_user !== '认识的人') score += 0.2;
  else if (profile.relation_to_user) score += 0.08;
  if (profile.traits && profile.traits.length > 0) score += 0.1;
  if (profile.occupation) score += 0.08;
  if (profile.interests && profile.interests.length > 0) score += 0.08;
  if (profile.timeline && profile.timeline.length > 0) score += 0.08;
  if (profile.description || profile.personality) score += 0.04;
  if (profile.appearance) score += 0.05;
  if (profile.body_features) score += 0.03;
  if (profile.dossier) {
    const d = profile.dossier;
    if (d.basicInfo?.gender) score += 0.03;
    if (d.basicInfo?.birthYear) score += 0.03;
    if (d.basicInfo?.birthPlace) score += 0.02;
    if (d.imageTraits?.looks) score += 0.04;
    if (d.imageTraits?.voice) score += 0.02;
    if (d.imageTraits?.distinguishingMarks) score += 0.02;
    if (d.imageTraits?.scent) score += 0.02;
    if (d.imageTraits?.feminineDetails?.firstImpression) score += 0.02;
    if (d.imageTraits?.feminineDetails?.stature || d.imageTraits?.feminineDetails?.measurements) score += 0.03;
    if (d.imageTraits?.feminineDetails?.breasts) score += 0.03;
    if (d.imageTraits?.feminineDetails?.skin) score += 0.02;
    if (d.imageTraits?.feminineDetails?.allure) score += 0.02;
    if (d.imageTraits?.feminineDetails?.bodyScent) score += 0.02;
    if (d.imageTraits?.feminineDetails?.intimateReaction || d.imageTraits?.feminineDetails?.memorableTraits) score += 0.03;
    if (d.personalityPrefs?.habits) score += 0.03;
    if (d.imageTraits?.scent) score += 0.02;
    if (d.relationMap?.intersections?.metWhen) score += 0.03;
    if (d.relationMap?.intersections?.workTogether) score += 0.04;
    if (d.relationMap?.intersections?.lifeIntersection) score += 0.03;
    if (d.relationMap?.intersections?.emotionalAssessment) score += 0.03;
    if (d.relationMap?.intersections?.interestRelation) score += 0.03;
    if ((d.relationMap?.intersections?.sharedEvents || []).length > 0) score += 0.04;
    if (d.personalityPrefs?.psychology) score += 0.03;
    if (d.contact?.phone || d.contact?.wechat || d.contact?.address) score += 0.03;
    if (d.familyNetwork?.parents?.length || d.familyNetwork?.spouse || d.familyNetwork?.children?.length) score += 0.05;
    if (d.health?.condition || d.health?.medicalHistory) score += 0.03;
    if (d.lifeMilestones && d.lifeMilestones.length > 0) score += 0.05;
    if (d.memoryAnchors?.diamondIds?.length > 0) score += 0.04;
  }
  return Math.round(Math.min(1, score) * 100) / 100;
}

export function buildDossierFromFlat(
  profile: Partial<PersonProfile>,
  existing: (Partial<PersonProfile> & LegacyProfileFields) = {},
): PersonDossier {
  return {
    basicInfo: {
      gender: undefined, birthYear: undefined, birthPlace: undefined,
      education: profile.occupation || undefined, maritalStatus: undefined,
      zodiac: undefined, ethnicity: undefined,
    },
    contact: {
      phone: undefined, wechat: undefined, address: undefined, email: undefined, workplace: undefined,
    },
    lifeResume: {
      timeline: profile.timeline || [],
      careerHistory: profile.occupation || undefined,
      notableEvents: undefined,
    },
    imageTraits: {
      looks: profile.appearance || undefined,
      bodyFeatures: profile.body_features || undefined,
      style: profile.style || undefined,
      voice: profile.voice || undefined,
      distinguishingMarks: undefined,
      scent: undefined,
      feminineDetails: undefined,
    },
    personalityPrefs: {
      traits: profile.traits || [],
      description: profile.personality || undefined,
      interests: profile.interests || [],
      habits: profile.habits || undefined,
      psychology: profile.psychology || undefined,
    },
    relationMap: {
      relationToUser: profile.relation_to_user || '',
      intersections: undefined,
      notes: existing.备注 || existing.note || existing.context || existing.description || undefined,
    },
    familyNetwork: {
      parents: undefined, spouse: undefined, children: undefined,
      siblings: undefined, extended: undefined, extendedMembers: undefined,
    },
    health: {
      condition: undefined, medicalHistory: undefined, allergies: undefined, lifestyle: undefined,
    },
    lifeMilestones: [],
    socialCapital: {
      colleagues: undefined, friends: undefined, clients: undefined, description: undefined,
    },
    memoryAnchors: { diamondIds: [] },
  };
}
