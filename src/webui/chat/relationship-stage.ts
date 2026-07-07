import { extractRelations, storeRelations, FAMILY_MAP, guessRelationOptions } from '../../app/knowledge/RelationshipExtractor.js';
import { upsertRoleplayFact, type RoleplayFactPredicate } from '../../app/roleplay/RoleplayFactStore.js';
import { getRoleplaySessionSnapshot } from '../../app/roleplay/RoleplaySessionState.js';

type RelationshipStageContext = {
  storage: {
    getSQLite: () => unknown;
  };
  m4: {
    getFamilyGraph: () => {
      promoteSocialToFamily: (personName: string, relation: string, context: string) => Promise<unknown>;
      integrateSocialRelation: (personName: string, socialType: string, message: string) => Promise<unknown>;
      addPersonRelation: (srcName: string, relation: string, tgtName: string, context?: string) => Promise<unknown>;
      getPersonProfile: (personName: string) => {
        relation_to_user?: string;
        occupation?: string;
        traits?: string[];
      } | null;
    };
  };
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
};

type RelationshipDNA = {
  entity_genes: Array<{ name?: string; type?: string }>;
};

export interface RelationshipStageInput {
  message: string;
  reply: string;
  ctx: RelationshipStageContext;
  dna: RelationshipDNA;
  knowledgeBaseText: string;
}

export interface RelationshipStageOutput {
  knowledgeBaseText: string;
}

export async function runRelationshipStage(input: RelationshipStageInput): Promise<RelationshipStageOutput> {
  const { message, reply, ctx, dna } = input;
  let knowledgeBaseText = input.knowledgeBaseText;
  const roleplayState = getRoleplaySessionSnapshot();
  const sqlite = ctx.storage.getSQLite() as {
    writeRaw: (sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => void;
    queryAll: <T = any>(sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => T[];
  };
  const toGraphFamilyRelation = (relation: string): string | null => {
    switch (relation) {
      case '父亲':
        return 'father_of';
      case '母亲':
        return 'mother_of';
      case '儿子':
      case '女儿':
      case '子女':
        return 'child_of';
      case '兄弟':
      case '姐妹':
        return 'sibling_of';
      case '姑姑':
      case '阿姨':
        return 'aunt_of';
      case '舅舅':
      case '叔叔':
        return 'uncle_of';
      case '堂姐':
      case '表姐':
      case '堂妹':
      case '表妹':
      case '堂哥':
      case '表哥':
      case '堂弟':
      case '表弟':
      case '表亲':
        return 'cousin_of';
      case '配偶':
      case '恋人':
        return 'spouse_of';
      case '祖父':
        return 'grandfather_of';
      case '祖母':
        return 'grandmother_of';
      case '公婆':
      case '岳父母':
        return 'parent_of';
      default:
        return null;
    }
  };

  const persistRoleplayFacts = (): void => {
    if (!roleplayState.active || !roleplayState.character || !roleplayState.sessionId) return;

    const kinshipMap: Array<{ pattern: RegExp; predicate: RoleplayFactPredicate }> = [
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
      { pattern: /(表亲)/, predicate: 'cousin' },
      { pattern: /(阿姨|姨妈)/, predicate: 'maternal_aunt' },
      { pattern: /(姑姑)/, predicate: 'paternal_aunt' },
      { pattern: /(舅舅)/, predicate: 'maternal_uncle' },
      { pattern: /(叔叔)/, predicate: 'paternal_uncle' },
      { pattern: /(老婆|妻子)/, predicate: 'wife' },
      { pattern: /(老公|丈夫)/, predicate: 'husband' },
      { pattern: /(同事)/, predicate: 'colleague' },
      { pattern: /(朋友)/, predicate: 'friend' },
    ];

    for (const item of kinshipMap) {
      if (!item.pattern.test(message)) continue;
      const direct = message.match(new RegExp(String.raw`(?:你|她|他)?(?:的)?${item.pattern.source}(?:是|叫|就是)?([一-龥老小阿]{2,4})`));
      const directObject = direct?.[direct.length - 1];
      if (directObject) {
        upsertRoleplayFact(sqlite, {
          sessionId: roleplayState.sessionId,
          roleplayName: roleplayState.character,
          subjectName: roleplayState.character,
          predicate: item.predicate,
          objectName: directObject,
          sourceMessage: message,
          scope: 'taixu_confirmed',
        });
        return;
      }
      const reverse = message.match(new RegExp(String.raw`([一-龥老小阿]{2,4})是你(?:的)?${item.pattern.source}`));
      if (reverse?.[1]) {
        upsertRoleplayFact(sqlite, {
          sessionId: roleplayState.sessionId,
          roleplayName: roleplayState.character,
          subjectName: roleplayState.character,
          predicate: item.predicate,
          objectName: reverse[1],
          sourceMessage: message,
          scope: 'taixu_confirmed',
        });
        return;
      }
    }
  };

  try {
    const relations = extractRelations(message);
    if (relations.length > 0) {
      const stored = storeRelations(sqlite, relations, message, ctx.m4?.getFamilyGraph());
      if (stored > 0 && reply) {
        console.log('[Relations] 已记住: ' + relations.map((relation) => relation.personName).join(', '));
      }

      try {
        const familyValues = new Set(['配偶', '恋人', '父亲', '母亲', '儿子', '女儿', '子女', '兄弟', '姐妹', '姑姑', '阿姨', '舅舅', '叔叔', '堂姐', '表姐', '堂妹', '表妹', '堂哥', '表哥', '堂弟', '表弟', '表亲', '祖父', '祖母', '公婆', '岳父母']);
        const familyKeys = new Set(Object.keys(FAMILY_MAP));
        const socialTypeMap: Record<string, string> = {
          '同事': 'colleague_of', '同学': 'classmate_of', '室友': 'roommate_of',
          '老板': 'boss_of', '上司': 'boss_of', '领导': 'boss_of',
          '下属': 'subordinate_of', '部下': 'subordinate_of',
          '客户': 'client_of', '朋友': 'friend_of',
          '合伙人': 'partner_of', '邻居': 'neighbor_of',
          '老师': 'teacher_of', '医生': 'doctor_of', '顾问': 'consultant_of',
        };

        for (const relation of relations) {
          if (relation.relatedTo) {
            const graphRelation = toGraphFamilyRelation(relation.relation);
            if (graphRelation) {
              try {
                await ctx.m4.getFamilyGraph().addPersonRelation(
                  relation.personName,
                  graphRelation,
                  relation.relatedTo,
                  relation.rawRelation || relation.context,
                );
                continue;
              } catch (err) {
                console.warn('[SocialGraph] 第三方家庭关系同步失败:', err);
              }
            }
          }

          if (familyValues.has(relation.relation) || familyKeys.has(relation.rawRelation)) {
            try {
              const graph = ctx.m4.getFamilyGraph();
              if (graph) {
                graph.promoteSocialToFamily(relation.personName, relation.relation, relation.context).catch(() => {});
              }
            } catch {}
            continue;
          }

          const socialType = (relation.rawRelation && socialTypeMap[relation.rawRelation]) || 'acquaintance_of';
          await ctx.m4.getFamilyGraph().integrateSocialRelation(relation.personName, socialType, message);
        }
      } catch (err) {
        console.warn('[SocialGraph] 社交图谱同步失败:', err);
      }

      try {
        const unclassified = relations.filter((relation) => relation.relation === '其他' && !relation.rawRelation);
        for (const relation of unclassified) {
          const personName = relation.personName;
          const alreadyAsked = ctx.conversationHistory.some(
            (turn) => turn.role === 'assistant' && turn.content && turn.content.includes(personName) && turn.content.includes('同事'),
          );
          if (!alreadyAsked) {
            guessRelationOptions(relation.context);
            break;
          }
        }
      } catch (err) {
        console.warn('[ClarifyRelation] 反问失败:', err);
      }
    }
  } catch (err) {
    console.warn('[Relations] 关系归档失败:', err);
  }

  try {
    persistRoleplayFacts();
  } catch (err) {
    console.warn('[RoleplayFacts] 角色关系归档失败:', err);
  }

  try {
    const personEntities = dna.entity_genes.filter(
      (gene): gene is { name: string; type?: string } =>
        gene.type === 'person'
        && !!gene.name
        && gene.name !== '我'
        && gene.name !== '有人'
        && gene.name !== '某人'
        && gene.name !== '大家',
    );
    if (personEntities.length > 0 && ctx.m4) {
      const graph = ctx.m4.getFamilyGraph();
      if (graph) {
        const personHints: string[] = [];
        for (const person of personEntities) {
          const profile = graph.getPersonProfile(person.name);
          if (profile) {
            const parts: string[] = [person.name];
            if (profile.relation_to_user && profile.relation_to_user !== '认识的人') parts.push(profile.relation_to_user);
            if (profile.occupation) parts.push('做' + profile.occupation);
            if (profile.traits && profile.traits.length > 0) parts.push('性格' + profile.traits.join('/'));
            if (parts.length > 1) {
              personHints.push('- ' + parts.join('，') + '（如果合适可以自然地聊聊他/她，但不要每轮都问）');
            } else {
              personHints.push('- ' + person.name + '：你刚才提到了，如果合适可以自然地问一句，但不要硬套公式');
            }
          }
        }
        if (personHints.length > 0) {
          knowledgeBaseText = '【人物关系】' + personHints.join('\n') + '\n\n' + knowledgeBaseText;
        }
      }
    }
  } catch (err) {
    console.warn('[ProfileCtx] 注入失败:', (err as Error).message);
  }

  return { knowledgeBaseText };
}
