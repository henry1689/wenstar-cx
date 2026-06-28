export type PendingExtraction = {
  field: string;
  value: string;
};

type PendingRule = {
  field: string;
  template: (escapedPersonName: string) => string;
  valueFrom: 'full' | 'group1';
  limit: number;
};

const TRAIT_HINTS = [
  { regex: /开朗|外向|活泼/, value: '开朗' },
  { regex: /内向|安静|腼腆/, value: '内向' },
  { regex: /温柔|温和|脾气好/, value: '温柔' },
  { regex: /急脾气|暴躁|火爆/, value: '急躁' },
  { regex: /幽默|风趣|搞笑/, value: '幽默' },
  { regex: /细心|细致|心细/, value: '细心' },
  { regex: /大方|豪爽/, value: '大方' },
  { regex: /勤快|勤奋/, value: '勤奋' },
  { regex: /懒惰|懒散/, value: '懒散' },
  { regex: /乐观/, value: '乐观' },
  { regex: /悲观/, value: '悲观' },
  { regex: /热心|乐于助人/, value: '热心' },
  { regex: /固执|要强/, value: '固执' },
  { regex: /贤惠|体贴|顾家/, value: '顾家' },
  { regex: /善良|心软/, value: '善良' },
  { regex: /成熟|稳重/, value: '稳重' },
  { regex: /大方|不小气/, value: '大方' },
];

const INTEREST_HINTS = [
  /喜欢|爱好|爱看|爱听|爱玩|爱打|爱去|爱做/,
  /热爱|酷爱|迷恋/,
];

const PENDING_RULES: PendingRule[] = [
  {
    field: 'health.condition',
    template: (name) => `${name}.*?(?:身体|健康|生病|住院|吃药|手术|过敏|毛病)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 40,
  },
  {
    field: 'contact.workplace',
    template: (name) => `${name}.*?(?:在|任职于|工作于|在.*上班)([^，。！？]{2,20})`,
    valueFrom: 'group1',
    limit: 20,
  },
  {
    field: 'lifeMilestones',
    template: (name) => `${name}.*?(?:结婚|生子|毕业|考上|入职|退休|去世|生病|住院|创业|开店)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 40,
  },
  {
    field: 'familyNetwork.extended',
    template: (name) => `${name}(?:的|是)(?:爸爸|妈妈|父亲|母亲|老公|老婆|丈夫|妻子|儿子|女儿|孩子|哥哥|弟弟|姐姐|妹妹|兄弟|姐妹|爷爷|奶奶|外公|外婆)`,
    valueFrom: 'full',
    limit: 20,
  },
  {
    field: 'relationMap.intersections.metWhen',
    template: (name) => `(?:我和|我和|与)${name}(?:是在|是在|是)([^，。！？]{2,30})(?:认识的|认识的|认识的|见面|相遇|碰到的)`,
    valueFrom: 'group1',
    limit: 30,
  },
  {
    field: 'relationMap.intersections.workTogether',
    template: (name) => `${name}(?:和我|同我|跟我)?(?:一起|一同|合作|共事|搭档|合伙|共同)(?:做|搞|负责|参与|创业|经营|管理)([^，。！？]{2,40})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'relationMap.intersections.lifeIntersection',
    template: (name) => `${name}(?:和我|同我|跟我)?(?:一起|经常|偶尔|有时)(?:去|来|吃|喝|玩|聚|见|约|住|走)([^，。！？]{2,30})`,
    valueFrom: 'full',
    limit: 40,
  },
  {
    field: 'relationMap.intersections.emotionalAssessment',
    template: (name) => `对${name}(?:很|非常|挺|特别|有点|有些|一向)(?:信赖|信任|看重|欣赏|佩服|尊敬|感恩|感激|讨厌|反感|不满|失望|嫌弃|依赖|依靠|忌惮|防备)`,
    valueFrom: 'full',
    limit: 30,
  },
  {
    field: 'relationMap.intersections.interestRelation',
    template: (name) => `${name}(?:是|算|属于)我的(?:客户|供应商|合伙人|合作伙伴|老板|上级|下属|员工|同事|搭档|乙方|甲方|代理商|渠道商|股东|投资人)`,
    valueFrom: 'full',
    limit: 20,
  },
  {
    field: 'imageTraits.feminineDetails.firstImpression',
    template: (name) => `${name}.*?(?:第一印象|给人的感觉|气质|那种|一看就是|看起来)([^。！？]{3,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.stature',
    template: (name) => `${name}.*?(?:身高|一米[五六七八九]|身材|个子|体型|三围|胸围|腰围|臀围|匀称|苗条|丰满|娇小|高挑|修长|性感|火辣)([^。！？]{3,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.breasts',
    template: (name) => `${name}.*?(?:胸|乳房|乳沟|奶子|胸部|乳晕|乳头|胸型|罩杯|丰满|平胸|微乳|大胸|巨乳|椒乳|酥胸|双峰)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.buttocks',
    template: (name) => `${name}.*?(?:臀|屁股|翘臀|蜜桃臀|圆润|腰|细腰|小蛮腰|水蛇腰|蜜桃|美腿|大腿|长腿|玉腿|腿型|小腿|修长|笔直|性感)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.skin',
    template: (name) => `${name}.*?(?:皮肤|肌肤|肤质|雪白|白皙|嫩滑|光滑|细腻|吹弹可破|冰肌玉骨|小麦色|古铜|白嫩|弹性|体温|温热|冰凉)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.lips',
    template: (name) => `${name}.*?(?:嘴唇|双唇|红唇|性感|丰唇|薄唇|眼睛|眼神|双眸|眼眸|瞳孔|桃花眼|丹凤眼|睫毛|秀发|长发|青丝|发丝|发质|马尾|披肩发|短发|卷发|直发|发香)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.bodyScent',
    template: (name) => `${name}.*?(?:体味|体香|香水|味道|气味|香|气息|芬芳|幽香|清香|淡香|浓郁|奶香|花|栀子|玫瑰|茉莉|檀香|麝香)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.allure',
    template: (name) => `${name}.*?(?:性感|魅惑|妩媚|妖娆|撩人|迷人|勾人|摄魂|风骚|骚|浪|淫荡|风情|韵味|诱惑|挑逗|销魂|让人受不了|把持不住|欲火)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.touch',
    template: (name) => `${name}.*?(?:手感|触感|抚摸|接触|温软|柔软|柔滑|细腻|紧致|弹性|炙热|滚烫|冰凉|润滑|湿润|嫩滑)([^。！？]{2,30})`,
    valueFrom: 'full',
    limit: 50,
  },
  {
    field: 'imageTraits.feminineDetails.memorableTraits',
    template: (name) => `${name}.*?(?:最让人|最令我|印象最深|忘不了|怀念|想念|回味|魂牵梦萦|念念不忘|挥之不去)([^。！？]{3,40})`,
    valueFrom: 'full',
    limit: 60,
  },
];

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractOccupation(text: string, personName: string): string | null {
  const match = text.match(new RegExp(`${escapeRegExp(personName)}(?:是|做|从事|在.+?担任)([^，。！？]{2,20}(?:工作|一职|岗位|职位|老师|医生|工程师|经理|主管|员)?)`));
  return match?.[1]?.substring(0, 30) ?? null;
}

export function extractNewTraits(text: string, existingTraits: string[] = []): string[] {
  const newTraits: string[] = [];
  for (const hint of TRAIT_HINTS) {
    if (hint.regex.test(text) && !existingTraits.includes(hint.value) && !newTraits.includes(hint.value)) {
      newTraits.push(hint.value);
    }
  }
  return newTraits;
}

export function extractRelationNote(text: string, personName: string): string | null {
  const match = text.match(new RegExp(`${escapeRegExp(personName)}(?:是|算|属于)(?:我的|我)?([^，。！？]{2,20}(?:朋友|同学|同事|亲戚|邻居|合伙人|搭档|合作伙伴))`));
  return match?.[1]?.substring(0, 30) ?? null;
}

export function extractInterestCandidates(text: string, existingInterests: string[] = []): string[] {
  const extracted: string[] = [];
  for (const hint of INTEREST_HINTS) {
    const interestMatch = text.match(hint);
    if (!interestMatch) continue;
    const detailMatch = text.match(new RegExp(`${escapeRegExp(interestMatch[0])}([^，。！？]{2,20})`));
    const interest = detailMatch?.[1]?.substring(0, 15);
    if (!interest || interest.length < 2) continue;
    if (existingInterests.includes(interest) || extracted.includes(interest)) continue;
    extracted.push(interest);
  }
  return extracted;
}

export function extractAppearance(text: string, personName: string): string | null {
  const match = text.match(new RegExp(`${escapeRegExp(personName)}(?:长?得?|长相|样子|看起来)([^，。！？]{3,30})`));
  const desc = match?.[1]?.substring(0, 40) ?? null;
  return desc && desc.length >= 3 ? desc : null;
}

export function extractPhoneNumber(text: string): string | null {
  return text.match(/(?:电话|手机|打给我|联系)(?:\s*[:：]?\s*)(1[3-9]\d{9})/)?.[1] ?? null;
}

export function extractBirthYearFromAge(text: string, currentYear: number): number | null {
  const ageText = text.match(/(?:今年|现在)(\d{1,2})岁/)?.[1];
  if (!ageText) return null;
  return currentYear - parseInt(ageText, 10);
}

export function extractPendingProfileItems(text: string, personName: string): PendingExtraction[] {
  const escapedName = escapeRegExp(personName);
  const results: PendingExtraction[] = [];
  for (const rule of PENDING_RULES) {
    const match = text.match(new RegExp(rule.template(escapedName)));
    if (!match) continue;
    const rawValue = rule.valueFrom === 'group1' ? match[1] : match[0];
    if (!rawValue) continue;
    results.push({
      field: rule.field,
      value: rawValue.substring(0, rule.limit),
    });
  }
  return results;
}
