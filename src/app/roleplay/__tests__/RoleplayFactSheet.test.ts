import { describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { answerRoleplayRelationQuestion, buildRoleplayFactSheet } from '../RoleplayFactSheet.js';
import { FamilyGraph } from '../../../m4/FamilyGraph.js';
import { buildDossierFromFlat } from '../../../m4/FamilyGraphProfileHelpers.js';

describe('[Roleplay] fact sheet', () => {
  it('会从自身 familyNetwork 里提取多跳亲属', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '徐诗韵') {
          return {
            name: '徐诗韵',
            relation_to_user: '徐诗雨的妹妹',
            dossier: {
              familyNetwork: {
                siblings: ['徐诗雨（大姐，业务跟单员）'],
                extended: '妈妈阿苏、姑姑徐敏、堂姐徐薇、表妹徐茜',
              },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockReturnValue([]),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['徐诗韵']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '徐诗韵');
    expect(sheet.kinshipIndex['妈妈']).toContain('阿苏');
    expect(sheet.kinshipIndex['堂姐']).toContain('徐薇');
    expect(answerRoleplayRelationQuestion(sheet, '我堂姐是谁？')).toBe('我的堂姐是徐薇。');
  });

  it('会优先使用结构化 extendedMembers，而不是依赖扩展字符串猜测', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '徐诗韵') {
          return {
            name: '徐诗韵',
            relation_to_user: '徐诗雨的妹妹',
            dossier: {
              familyNetwork: {
                extended: '亲戚很多，但这里故意不写清',
                extendedMembers: [
                  { name: '阿苏', relation: '妈妈', generation: 'parent' as const, side: 'unknown' as const },
                  { name: '徐敏', relation: '姑姑', generation: 'extended' as const, side: 'paternal' as const },
                  { name: '徐薇', relation: '堂姐', generation: 'peer' as const, side: 'paternal' as const },
                ],
              },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockReturnValue([]),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['徐诗韵']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '徐诗韵');
    expect(sheet.kinshipIndex['妈妈']).toContain('阿苏');
    expect(sheet.kinshipIndex['姑姑']).toContain('徐敏');
    expect(sheet.kinshipIndex['堂姐']).toContain('徐薇');
    expect(answerRoleplayRelationQuestion(sheet, '我姑姑是谁？')).toBe('我的姑姑是徐敏。');
  });

  it('会从姐姐档案推导妹妹的妈妈和堂姐', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '徐诗韵') {
          return {
            name: '徐诗韵',
            relation_to_user: '徐诗雨的妹妹',
            dossier: {
              familyNetwork: {
                siblings: ['徐诗雨（大姐）'],
              },
            },
          };
        }
        if (name === '徐诗雨') {
          return {
            name: '徐诗雨',
            relation_to_user: '徐诗韵的姐姐',
            dossier: {
              familyNetwork: {
                extended: '妈妈阿苏、堂姐徐薇',
              },
            },
          };
        }
        if (name === '阿苏') {
          return {
            name: '阿苏',
            relation_to_user: '徐诗韵的妈妈',
          };
        }
        if (name === '徐薇') {
          return {
            name: '徐薇',
            relation_to_user: '徐诗韵的堂姐',
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn((name: string) => {
        if (name === '徐诗韵') return [{ name: '徐诗雨', relation: 'elder_sister', strength: 1 }];
        if (name === '徐诗雨') return [{ name: '阿苏', relation: 'mother_of', strength: 1 }];
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['徐诗韵', '徐诗雨', '阿苏', '徐薇']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '徐诗韵');
    expect(sheet.kinshipIndex['妈妈']).toContain('阿苏');
    expect(sheet.kinshipIndex['堂姐']).toContain('徐薇');
    expect(answerRoleplayRelationQuestion(sheet, '我妈妈是谁？')).toBe('我的妈妈是阿苏。');
  });

  it('会按优先级归并同一人的泛化和具体关系标签', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '张晴的表妹',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
              familyNetwork: {
                siblings: ['阿梅（姐姐）'],
                extendedMembers: [
                  { name: '张晴', relation: '表姐', generation: 'peer' as const, side: 'maternal' as const },
                ],
              },
            },
          };
        }
        if (name === '张晴') {
          return {
            name: '张晴',
            relation_to_user: '林小雨的表姐',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1998 },
            },
          };
        }
        if (name === '阿梅') {
          return {
            name: '阿梅',
            relation_to_user: '林小雨的姐姐',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1997 },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn((name: string) => {
        if (name === '林小雨') {
          return [
            { name: '张晴', relation: 'cousin_of', strength: 1 },
            { name: '阿梅', relation: 'sibling_of', strength: 1 },
          ];
        }
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '张晴', '阿梅']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
    expect(sheet.kinshipIndex['表姐']).toContain('张晴');
    expect(sheet.kinshipIndex['表亲'] || []).not.toContain('张晴');
    expect(sheet.kinshipIndex['姐姐']).toContain('阿梅');
    expect(sheet.kinshipIndex['兄弟姐妹'] || []).not.toContain('阿梅');
    expect(sheet.nameIndex['张晴']).toEqual(['表姐']);
    expect(sheet.nameIndex['阿梅']).toEqual(['姐姐']);
    expect(answerRoleplayRelationQuestion(sheet, '张晴跟你什么关系？')).toBe('张晴是我的表姐。');
  });

  it('会把 direct graph 的泛关系翻译成更贴近角色语义的标签', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '张伟的老婆',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
            },
          };
        }
        if (name === '张伟') {
          return {
            name: '张伟',
            relation_to_user: '林小雨的老公',
            dossier: {
              basicInfo: { gender: '男', birthYear: 1998 },
            },
          };
        }
        if (name === '阿梅') {
          return {
            name: '阿梅',
            relation_to_user: '林小雨的妈妈',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1975 },
            },
          };
        }
        if (name === '林小雪') {
          return {
            name: '林小雪',
            relation_to_user: '林小雨的女儿',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2025 },
            },
          };
        }
        if (name === '林小航') {
          return {
            name: '林小航',
            relation_to_user: '林小雨的晚辈',
            dossier: {
              basicInfo: { gender: '男', birthYear: 2026 },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn((name: string) => {
        if (name === '林小雨') {
          return [
            { name: '张伟', relation: 'spouse_of', strength: 1 },
            { name: '阿梅', relation: 'parent_of', strength: 1 },
            { name: '林小雪', relation: 'child_of', strength: 1 },
            { name: '林小航', relation: 'junior_relative', strength: 1 },
          ];
        }
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '张伟', '阿梅', '林小雪', '林小航']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
    expect(sheet.kinshipIndex['老公']).toContain('张伟');
    expect(sheet.kinshipIndex['妈妈']).toContain('阿梅');
    expect(sheet.kinshipIndex['女儿']).toContain('林小雪');
    expect(sheet.kinshipIndex['晚辈']).toContain('林小航');
    expect(sheet.kinshipIndex['配偶'] || []).not.toContain('张伟');
    expect(sheet.kinshipIndex['父母'] || []).not.toContain('阿梅');
    expect(sheet.kinshipIndex['孩子'] || []).not.toContain('林小雪');
    expect(sheet.kinshipIndex['junior_relative'] || []).not.toContain('林小航');
    expect(answerRoleplayRelationQuestion(sheet, '我老公是谁？')).toBe('我的老公是张伟。');
    expect(answerRoleplayRelationQuestion(sheet, '我女儿是谁？')).toBe('我的女儿是林小雪。');
  });

  it('会从父母的兄弟姐妹推导阿姨和表亲，并缓存推导结果', () => {
    const queryAll = vi.fn().mockReturnValue([]);
    const writeRaw = vi.fn();
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '阿梅的女儿',
            dossier: {
              familyNetwork: {
                parents: ['阿梅（妈妈）'],
              },
            },
          };
        }
        if (name === '阿梅') {
          return {
            name: '阿梅',
            relation_to_user: '林小雨的妈妈',
            dossier: {
              familyNetwork: {
                siblings: ['徐敏（妹妹）'],
              },
            },
          };
        }
        if (name === '徐敏') {
          return {
            name: '徐敏',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              familyNetwork: {
                children: ['徐薇（堂姐）'],
              },
            },
          };
        }
        if (name === '徐薇') {
          return {
            name: '徐薇',
            relation_to_user: '林小雨的堂姐',
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn((name: string) => {
        if (name === '林小雨') return [{ name: '阿梅', relation: 'mother_of', strength: 1 }];
        if (name === '阿梅') return [{ name: '徐敏', relation: 'younger_sister', strength: 1 }];
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '阿梅', '徐敏', '徐薇']),
    };

    const sheet = buildRoleplayFactSheet(graph, { queryAll, writeRaw }, '林小雨');
    expect(sheet.kinshipIndex['阿姨']).toContain('徐敏');
    expect(sheet.kinshipIndex['堂姐']).toContain('徐薇');
    expect(answerRoleplayRelationQuestion(sheet, '我阿姨是谁？')).toBe('我的阿姨是徐敏。');
    expect(writeRaw).toHaveBeenCalled();
  });

  it('会从长辈视角回答侄女关系', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '徐敏') {
          return {
            name: '徐敏',
            relation_to_user: '林小雨的姑姑',
            dossier: {
              familyNetwork: {
                extendedMembers: [
                  { name: '林小雨', relation: '侄女', generation: 'child' as const, side: 'paternal' as const },
                ],
              },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockReturnValue([]),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['徐敏']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '徐敏');
    expect(sheet.kinshipIndex['侄女']).toContain('林小雨');
    expect(answerRoleplayRelationQuestion(sheet, '我侄女是谁？')).toBe('我的侄女是林小雨。');
  });

  it('会从长辈视角回答外甥女关系', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '阿姨张岚') {
          return {
            name: '阿姨张岚',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              familyNetwork: {
                extendedMembers: [
                  { name: '林小雨', relation: '外甥女', generation: 'child' as const, side: 'maternal' as const },
                ],
              },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockReturnValue([]),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['阿姨张岚']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '阿姨张岚');
    expect(sheet.kinshipIndex['外甥女']).toContain('林小雨');
    expect(answerRoleplayRelationQuestion(sheet, '我外甥女是谁？')).toBe('我的外甥女是林小雨。');
  });

  it('会从晚辈反推长辈自己的兄弟姐妹，并补齐其他晚辈', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '张岚') {
          return {
            name: '张岚',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1978 },
              familyNetwork: {
                extendedMembers: [
                  { name: '林小雨', relation: '外甥女', generation: 'child' as const, side: 'maternal' as const },
                ],
              },
            },
          };
        }
        if (name === '徐敏') {
          return {
            name: '徐敏',
            relation_to_user: '林小雨的姑姑',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1976 },
              familyNetwork: {
                extendedMembers: [
                  { name: '林小雨', relation: '侄女', generation: 'child' as const, side: 'paternal' as const },
                ],
              },
            },
          };
        }
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '阿梅的女儿',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
              familyNetwork: {
                parents: ['阿梅（妈妈）', '林山（爸爸）'],
              },
            },
          };
        }
        if (name === '林小雪') {
          return {
            name: '林小雪',
            relation_to_user: '阿梅的女儿',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2004 },
            },
          };
        }
        if (name === '林小航') {
          return {
            name: '林小航',
            relation_to_user: '林山的儿子',
            dossier: {
              basicInfo: { gender: '男', birthYear: 2006 },
            },
          };
        }
        if (name === '阿梅') {
          return {
            name: '阿梅',
            relation_to_user: '张岚的姐姐',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1975 },
            },
          };
        }
        if (name === '林山') {
          return {
            name: '林山',
            relation_to_user: '徐敏的哥哥',
            dossier: {
              basicInfo: { gender: '男', birthYear: 1972 },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockImplementation((name: string) => {
        if (name === '林小雨') {
          return [
            { name: '阿梅', relation: 'mother_of', strength: 1 },
            { name: '林山', relation: 'father_of', strength: 1 },
          ];
        }
        if (name === '阿梅') {
          return [
            { name: '林小雨', relation: 'child_of', strength: 1 },
            { name: '林小雪', relation: 'child_of', strength: 1 },
          ];
        }
        if (name === '林山') {
          return [
            { name: '林小雨', relation: 'child_of', strength: 1 },
            { name: '林小航', relation: 'child_of', strength: 1 },
          ];
        }
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['张岚', '徐敏', '林小雨', '林小雪', '林小航', '阿梅', '林山']),
    };

    const auntSheet = buildRoleplayFactSheet(graph, null, '张岚');
    expect(auntSheet.kinshipIndex['姐姐']).toContain('阿梅');
    expect(auntSheet.kinshipIndex['外甥女']).toContain('林小雪');
    expect(answerRoleplayRelationQuestion(auntSheet, '我姐姐是谁？')).toBe('我的姐姐是阿梅。');

    const paternalSheet = buildRoleplayFactSheet(graph, null, '徐敏');
    expect(paternalSheet.kinshipIndex['哥哥']).toContain('林山');
    expect(paternalSheet.kinshipIndex['侄子']).toContain('林小航');
    expect(answerRoleplayRelationQuestion(paternalSheet, '我哥哥是谁？')).toBe('我的哥哥是林山。');
  });

  it('会用真实 FamilyGraph 关系方向生成长辈视角关系卡', async () => {
    const testDb = join(__dirname, '.roleplay-family-graph.db');
    const graph = new FamilyGraph(testDb);
    await graph.initialize();

    try {
      await graph.addNode({ id: 'roleplay-child', type: 'person', name: '林小雨' });
      await graph.updatePersonProfile('林小雨', {
        dossier: {
          ...buildDossierFromFlat({
            name: '林小雨',
            relation_to_user: '',
            last_mentioned: '',
            mention_count: 0,
          }, {}),
          basicInfo: {
            ...buildDossierFromFlat({
              name: '林小雨',
              relation_to_user: '',
              last_mentioned: '',
              mention_count: 0,
            }, {}).basicInfo,
            gender: '女',
          },
        },
      });
      await graph.addPersonRelation('徐敏', 'aunt_of', '林小雨', '姑姑');

      const sheet = buildRoleplayFactSheet(graph, null, '徐敏');
      expect(sheet.kinshipIndex['侄女'] || sheet.kinshipIndex['晚辈']).toContain('林小雨');
      expect(answerRoleplayRelationQuestion(sheet, '我侄女是谁？') || answerRoleplayRelationQuestion(sheet, '我晚辈是谁？')).toContain('林小雨');
    } finally {
      try { if (existsSync(testDb)) unlinkSync(testDb); } catch {}
    }
  });

  it('会从阿姨/叔叔及其孩子自动推导表姐和堂弟', async () => {
    const testDb = join(__dirname, '.roleplay-cousin-infer.db');
    const graph = new FamilyGraph(testDb);
    await graph.initialize();

    try {
      const makeDossier = (name: string, gender: '男' | '女', birthYear: number) => ({
        ...buildDossierFromFlat({
          name,
          relation_to_user: '',
          last_mentioned: '',
          mention_count: 0,
        }, {}),
        basicInfo: {
          ...buildDossierFromFlat({
            name,
            relation_to_user: '',
            last_mentioned: '',
            mention_count: 0,
          }, {}).basicInfo,
          gender,
          birthYear,
        },
      });

      await graph.addNode({ id: 'self-cousin-role', type: 'person', name: '林小雨' });
      await graph.updatePersonProfile('林小雨', { dossier: makeDossier('林小雨', '女', 2000) });
      await graph.addNode({ id: 'aunt-role', type: 'person', name: '张岚' });
      await graph.updatePersonProfile('张岚', { dossier: makeDossier('张岚', '女', 1975) });
      await graph.addNode({ id: 'uncle-role', type: 'person', name: '林叔' });
      await graph.updatePersonProfile('林叔', { dossier: makeDossier('林叔', '男', 1973) });
      await graph.addNode({ id: 'cousin-older-role', type: 'person', name: '张晴' });
      await graph.updatePersonProfile('张晴', { dossier: makeDossier('张晴', '女', 1998) });
      await graph.addNode({ id: 'cousin-younger-role', type: 'person', name: '林浩' });
      await graph.updatePersonProfile('林浩', { dossier: makeDossier('林浩', '男', 2003) });

      await graph.addPersonRelation('张岚', 'aunt_of', '林小雨', '阿姨');
      await graph.addPersonRelation('林叔', 'uncle_of', '林小雨', '叔叔');
      await graph.addPersonRelation('张岚', 'mother_of', '张晴', '妈妈');
      await graph.addPersonRelation('林叔', 'father_of', '林浩', '爸爸');

      const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
      expect(sheet.kinshipIndex['表姐']).toContain('张晴');
      expect(sheet.kinshipIndex['堂弟']).toContain('林浩');
      expect(answerRoleplayRelationQuestion(sheet, '我表姐是谁？')).toBe('我的表姐是张晴。');
      expect(answerRoleplayRelationQuestion(sheet, '我堂弟是谁？')).toBe('我的堂弟是林浩。');
    } finally {
      try { if (existsSync(testDb)) unlinkSync(testDb); } catch {}
    }
  });

  it('会在真实 FamilyGraph 中从外甥女反推姐姐和其他外甥女', async () => {
    const testDb = join(__dirname, '.roleplay-junior-relative-infer.db');
    const graph = new FamilyGraph(testDb);
    await graph.initialize();

    try {
      const makeDossier = (name: string, gender: '男' | '女', birthYear: number) => ({
        ...buildDossierFromFlat({
          name,
          relation_to_user: '',
          last_mentioned: '',
          mention_count: 0,
        }, {}),
        basicInfo: {
          ...buildDossierFromFlat({
            name,
            relation_to_user: '',
            last_mentioned: '',
            mention_count: 0,
          }, {}).basicInfo,
          gender,
          birthYear,
        },
      });

      await graph.addNode({ id: 'aunt-elder-side', type: 'person', name: '张岚' });
      await graph.updatePersonProfile('张岚', { dossier: makeDossier('张岚', '女', 1978) });
      await graph.addNode({ id: 'mother-elder-side', type: 'person', name: '阿梅' });
      await graph.updatePersonProfile('阿梅', { dossier: makeDossier('阿梅', '女', 1975) });
      await graph.addNode({ id: 'niece-main', type: 'person', name: '林小雨' });
      await graph.updatePersonProfile('林小雨', { dossier: makeDossier('林小雨', '女', 2000) });
      await graph.addNode({ id: 'niece-other', type: 'person', name: '林小雪' });
      await graph.updatePersonProfile('林小雪', { dossier: makeDossier('林小雪', '女', 2004) });

      await graph.addPersonRelation('张岚', 'aunt_of', '林小雨', '阿姨');
      await graph.addPersonRelation('阿梅', 'mother_of', '林小雨', '妈妈');
      await graph.addPersonRelation('阿梅', 'mother_of', '林小雪', '妈妈');

      const sheet = buildRoleplayFactSheet(graph, null, '张岚');
      expect(sheet.kinshipIndex['姐姐']).toContain('阿梅');
      expect(sheet.kinshipIndex['外甥女']).toContain('林小雨');
      expect(sheet.kinshipIndex['外甥女']).toContain('林小雪');
      expect(sheet.kinshipIndex['孩子'] || []).not.toContain('林小雨');
      expect(sheet.kinshipIndex['junior_relative'] || []).not.toContain('林小雨');
      expect(answerRoleplayRelationQuestion(sheet, '我姐姐是谁？')).toBe('我的姐姐是阿梅。');
    } finally {
      try { if (existsSync(testDb)) unlinkSync(testDb); } catch {}
    }
  });

  it('会从已知表姐和堂哥反推阿姨叔叔，并补齐同支表妹堂弟', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '张晴的表妹',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
              familyNetwork: {
                extendedMembers: [
                  { name: '张晴', relation: '表姐', generation: 'peer' as const, side: 'maternal' as const },
                  { name: '林峰', relation: '堂哥', generation: 'peer' as const, side: 'paternal' as const },
                ],
              },
            },
          };
        }
        if (name === '张晴') {
          return {
            name: '张晴',
            relation_to_user: '林小雨的表姐',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1998 },
              familyNetwork: {
                parents: ['张岚（妈妈）'],
              },
            },
          };
        }
        if (name === '林峰') {
          return {
            name: '林峰',
            relation_to_user: '林小雨的堂哥',
            dossier: {
              basicInfo: { gender: '男', birthYear: 1997 },
              familyNetwork: {
                parents: ['林叔（爸爸）'],
              },
            },
          };
        }
        if (name === '张岚') {
          return {
            name: '张岚',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1975 },
              familyNetwork: {
                children: ['张晴（女儿）', '张茜（女儿）'],
              },
            },
          };
        }
        if (name === '林叔') {
          return {
            name: '林叔',
            relation_to_user: '林小雨的叔叔',
            dossier: {
              basicInfo: { gender: '男', birthYear: 1973 },
              familyNetwork: {
                children: ['林峰（儿子）', '林浩（儿子）'],
              },
            },
          };
        }
        if (name === '张茜') {
          return {
            name: '张茜',
            relation_to_user: '',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2003 },
            },
          };
        }
        if (name === '林浩') {
          return {
            name: '林浩',
            relation_to_user: '',
            dossier: {
              basicInfo: { gender: '男', birthYear: 2004 },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockImplementation((name: string) => {
        if (name === '张晴') return [{ name: '张岚', relation: 'mother_of', strength: 1 }];
        if (name === '林峰') return [{ name: '林叔', relation: 'father_of', strength: 1 }];
        if (name === '张岚') {
          return [
            { name: '张晴', relation: 'child_of', strength: 1 },
            { name: '张茜', relation: 'child_of', strength: 1 },
          ];
        }
        if (name === '林叔') {
          return [
            { name: '林峰', relation: 'child_of', strength: 1 },
            { name: '林浩', relation: 'child_of', strength: 1 },
          ];
        }
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '张晴', '林峰', '张岚', '林叔', '张茜', '林浩']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
    expect(sheet.kinshipIndex['阿姨']).toContain('张岚');
    expect(sheet.kinshipIndex['叔叔']).toContain('林叔');
    expect(sheet.kinshipIndex['表妹']).toContain('张茜');
    expect(sheet.kinshipIndex['堂弟']).toContain('林浩');
    expect(answerRoleplayRelationQuestion(sheet, '我阿姨是谁？')).toBe('我的阿姨是张岚。');
    expect(answerRoleplayRelationQuestion(sheet, '我堂弟是谁？')).toBe('我的堂弟是林浩。');
  });

  it('会在母系与父系长辈标签冲突时优先保留高可信直接来源', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '张岚的外甥女',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
              familyNetwork: {
                extendedMembers: [
                  { name: '张岚', relation: '阿姨', generation: 'extended' as const, side: 'maternal' as const },
                  { name: '林山', relation: '爸爸', generation: 'parent' as const, side: 'unknown' as const },
                ],
              },
            },
          };
        }
        if (name === '张岚') {
          return {
            name: '张岚',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              basicInfo: { gender: '女', birthYear: 1976 },
              familyNetwork: {
                extendedMembers: [
                  { name: '林小雨', relation: '外甥女', generation: 'child' as const, side: 'maternal' as const },
                ],
              },
            },
          };
        }
        if (name === '林山') {
          return {
            name: '林山',
            relation_to_user: '林小雨的爸爸',
            dossier: {
              basicInfo: { gender: '男', birthYear: 1973 },
              familyNetwork: {
                siblings: ['张岚（姐姐）'],
              },
            },
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn((name: string) => {
        if (name === '林小雨') {
          return [{ name: '林山', relation: 'father_of', strength: 1 }];
        }
        if (name === '林山') {
          return [{ name: '张岚', relation: 'elder_sister', strength: 1 }];
        }
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '张岚', '林山']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
    expect(sheet.kinshipIndex['阿姨']).toContain('张岚');
    expect(sheet.kinshipIndex['姑姑'] || []).not.toContain('张岚');
    expect(sheet.nameIndex['张岚']).toEqual(['阿姨']);
    expect(answerRoleplayRelationQuestion(sheet, '张岚跟你什么关系？')).toBe('张岚是我的阿姨。');
  });

  it('会在真实 FamilyGraph 中从表姐反推阿姨并补齐其他表妹', async () => {
    const testDb = join(__dirname, '.roleplay-cousin-closure.db');
    const graph = new FamilyGraph(testDb);
    await graph.initialize();

    try {
      const makeDossier = (name: string, gender: '男' | '女', birthYear: number) => ({
        ...buildDossierFromFlat({
          name,
          relation_to_user: '',
          last_mentioned: '',
          mention_count: 0,
        }, {}),
        basicInfo: {
          ...buildDossierFromFlat({
            name,
            relation_to_user: '',
            last_mentioned: '',
            mention_count: 0,
          }, {}).basicInfo,
          gender,
          birthYear,
        },
      });

      await graph.addNode({ id: 'self-cousin-closure', type: 'person', name: '林小雨' });
      await graph.updatePersonProfile('林小雨', { dossier: makeDossier('林小雨', '女', 2000) });
      await graph.addNode({ id: 'aunt-cousin-closure', type: 'person', name: '张岚' });
      await graph.updatePersonProfile('张岚', { dossier: makeDossier('张岚', '女', 1975) });
      await graph.addNode({ id: 'older-cousin-closure', type: 'person', name: '张晴' });
      await graph.updatePersonProfile('张晴', { dossier: makeDossier('张晴', '女', 1998) });
      await graph.addNode({ id: 'younger-cousin-closure', type: 'person', name: '张茜' });
      await graph.updatePersonProfile('张茜', { dossier: makeDossier('张茜', '女', 2003) });

      await graph.addPersonRelation('张岚', 'aunt_of', '林小雨', '阿姨');
      await graph.addPersonRelation('张岚', 'mother_of', '张晴', '妈妈');
      await graph.addPersonRelation('张岚', 'mother_of', '张茜', '妈妈');

      const selfDossier = graph.getPersonProfile('林小雨')?.dossier!;
      await graph.updatePersonProfile('林小雨', {
        dossier: {
          ...selfDossier,
          basicInfo: selfDossier.basicInfo,
          familyNetwork: {
            ...selfDossier.familyNetwork,
            extendedMembers: [
              { name: '张晴', relation: '表姐', generation: 'peer' as const, side: 'maternal' as const },
            ],
          },
        },
      });

      const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
      expect(sheet.kinshipIndex['阿姨']).toContain('张岚');
      expect(sheet.kinshipIndex['表姐']).toContain('张晴');
      expect(sheet.kinshipIndex['表妹']).toContain('张茜');
      expect(answerRoleplayRelationQuestion(sheet, '我表妹是谁？')).toBe('我的表妹是张茜。');
    } finally {
      try { if (existsSync(testDb)) unlinkSync(testDb); } catch {}
    }
  });

  it('会在 cousin profile 不完整时，利用姨叔侧 relation hint 推导表妹和堂哥', () => {
    const graph = {
      getPersonProfile: vi.fn((name: string) => {
        if (name === '林小雨') {
          return {
            name: '林小雨',
            relation_to_user: '张岚的外甥女',
            dossier: {
              basicInfo: { gender: '女', birthYear: 2000 },
              familyNetwork: {
                extendedMembers: [
                  { name: '张岚', relation: '阿姨', generation: 'extended' as const, side: 'maternal' as const },
                  { name: '林叔', relation: '叔叔', generation: 'extended' as const, side: 'paternal' as const },
                ],
              },
            },
          };
        }
        if (name === '张岚') {
          return {
            name: '张岚',
            relation_to_user: '林小雨的阿姨',
            dossier: {
              familyNetwork: {
                extendedMembers: [
                  { name: '张茜', relation: '女儿', generation: 'child' as const, side: 'unknown' as const },
                ],
              },
            },
          };
        }
        if (name === '林叔') {
          return {
            name: '林叔',
            relation_to_user: '林小雨的叔叔',
            dossier: {
              familyNetwork: {
                extendedMembers: [
                  { name: '林峰', relation: '堂哥', generation: 'child' as const, side: 'unknown' as const },
                ],
              },
            },
          };
        }
        if (name === '张茜') {
          return {
            name: '张茜',
            relation_to_user: '',
            dossier: {
              basicInfo: { birthYear: 2003 },
            },
          };
        }
        if (name === '林峰') {
          return {
            name: '林峰',
            relation_to_user: '',
          };
        }
        return null;
      }),
      getRelatedPersons: vi.fn().mockImplementation((name: string) => {
        if (name === '张岚') return [{ name: '张茜', relation: 'child_of', strength: 1 }];
        if (name === '林叔') return [{ name: '林峰', relation: 'child_of', strength: 1 }];
        return [];
      }),
      getRelatedPersonsN: vi.fn().mockReturnValue([]),
      getAllPersonNames: vi.fn().mockReturnValue(['林小雨', '张岚', '林叔', '张茜', '林峰']),
    };

    const sheet = buildRoleplayFactSheet(graph, null, '林小雨');
    expect(sheet.kinshipIndex['表妹']).toContain('张茜');
    expect(sheet.kinshipIndex['堂哥']).toContain('林峰');
    expect(answerRoleplayRelationQuestion(sheet, '我表妹是谁？')).toBe('我的表妹是张茜。');
    expect(answerRoleplayRelationQuestion(sheet, '我堂哥是谁？')).toBe('我的堂哥是林峰。');
  });
});
