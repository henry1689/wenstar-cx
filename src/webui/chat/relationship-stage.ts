import { extractRelations, storeRelations, FAMILY_MAP, guessRelationOptions } from '../../app/knowledge/RelationshipExtractor.js';

type RelationshipStageContext = {
  storage: {
    getSQLite: () => unknown;
  };
  m4: {
    getFamilyGraph: () => {
      promoteSocialToFamily: (personName: string, relation: string, context: string) => Promise<unknown>;
      integrateSocialRelation: (personName: string, socialType: string, message: string) => Promise<unknown>;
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

  try {
    const relations = extractRelations(message);
    if (relations.length > 0) {
      const sqlite = ctx.storage.getSQLite();
      const stored = storeRelations(sqlite, relations, message, ctx.m4?.getFamilyGraph());
      if (stored > 0 && reply) {
        console.log('[Relations] 已记住: ' + relations.map((relation) => relation.personName).join(', '));
      }

      try {
        const familyValues = new Set(['配偶', '恋人', '父亲', '母亲', '儿子', '女儿', '子女', '兄弟', '姐妹', '祖父', '祖母', '公婆', '岳父母']);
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
