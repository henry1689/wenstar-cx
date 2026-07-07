import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FamilyGraph } from '../FamilyGraph.js';
import { buildDossierFromFlat } from '../FamilyGraphProfileHelpers.js';

const TEST_DB = join(__dirname, '.test-family-graph.db');

describe('FamilyGraph — 基础操作', () => {
  let graph: FamilyGraph;

  beforeEach(async () => {
    graph = new FamilyGraph(TEST_DB);
    await graph.initialize();
  });

  afterEach(() => {
    try { if (existsSync(TEST_DB)) unlinkSync(TEST_DB); } catch {}
  });

  it('添加节点并查询', async () => {
    await graph.addNode({ id: 'n1', type: 'person', name: '李华' });
    const result = await graph.findRelated('李华');
    expect(result.length).toBe(1);
    expect(result[0].node.name).toBe('李华');
  });

  it('添加边并查询关系', async () => {
    await graph.addNode({ id: 'u1', type: 'person', name: '我' });
    await graph.addNode({ id: 'p1', type: 'person', name: '李华' });
    await graph.addEdge({ source_id: 'u1', target_id: 'p1', relation: 'mother_of' });
    const result = await graph.findRelated('李华');
    expect(result.length).toBe(1);
    expect(result[0].relationships.length).toBeGreaterThanOrEqual(1);
  });
});

describe('FamilyGraph — 自动推断', () => {
  let graph: FamilyGraph;

  beforeEach(async () => {
    graph = new FamilyGraph(TEST_DB);
    await graph.initialize();
  });

  afterEach(() => {
    try { if (existsSync(TEST_DB)) unlinkSync(TEST_DB); } catch {}
  });

  it('妈妈+人名 → 自动创建 mother_of 边', async () => {
    const result = await graph.integrateFromEntity(
      [{ name: '妈妈', type: 'person', allele: '妈妈', phenotype: 'neutral', knowledge_type: 'family' }],
      '我妈妈叫李华'
    );
    expect(result.nodes_created).toBeGreaterThanOrEqual(1);
    expect(result.edges_created).toBeGreaterThanOrEqual(1);
    expect(result.details.some(d => d.includes('mother_of'))).toBe(true);
  });

  it('老公+人名 → 自动创建 spouse_of 边', async () => {
    const result = await graph.integrateFromEntity(
      [{ name: '老公', type: 'person', allele: '老公', phenotype: 'neutral', knowledge_type: 'family' }],
      '我老公叫张伟'
    );
    expect(result.edges_created).toBeGreaterThanOrEqual(1);
    expect(result.details.some(d => d.includes('spouse_of'))).toBe(true);
  });

  it('家庭成员+地点 → 自动创建 lives_in 边', async () => {
    const result = await graph.integrateFromEntity(
      [
        { name: '妈妈', type: 'person', allele: '妈妈', phenotype: 'neutral', knowledge_type: 'family' },
        { name: '深圳', type: 'place', allele: '深圳', phenotype: 'neutral', knowledge_type: 'world' },
      ],
      '我妈妈在深圳'
    );
    expect(result.details.some(d => d.includes('lives_in'))).toBe(true);
  });

  it('家庭摘要应包含成员', async () => {
    await graph.integrateFromEntity(
      [{ name: '妈妈', type: 'person', allele: '妈妈', phenotype: 'neutral', knowledge_type: 'family' }],
      '我妈妈叫李华'
    );
    const summary = await graph.getFamilySummary();
    expect(summary.members.length).toBeGreaterThanOrEqual(1);
  });

  it('第三方家庭关系会同步写入结构化 dossier', async () => {
    await graph.addPersonRelation('阿梅', 'mother_of', '林小雨', '妈妈');

    const childProfile = graph.getFullProfile('林小雨');
    const motherProfile = graph.getFullProfile('阿梅');

    expect(childProfile?.familyNetwork.parents).toContain('妈妈阿梅');
    expect(childProfile?.familyNetwork.extendedMembers).toEqual(expect.arrayContaining([
      { name: '阿梅', relation: '妈妈', side: 'unknown', generation: 'parent' },
    ]));
    expect(motherProfile?.familyNetwork.children).toContain('孩子林小雨');
  });

  it('细亲属关系会同步写入 aunt/cousin 结构化 dossier', async () => {
    await graph.addNode({ id: 'female-child', type: 'person', name: '林小雨' });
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
    await graph.addPersonRelation('徐薇', 'cousin_of', '林小雨', '表姐');

    const auntProfile = graph.getFullProfile('徐敏');
    const childProfile = graph.getFullProfile('林小雨');
    const cousinProfile = graph.getFullProfile('徐薇');

    expect(auntProfile?.familyNetwork.extendedMembers).toEqual(expect.arrayContaining([
      { name: '林小雨', relation: '侄女', side: 'paternal', generation: 'child' },
    ]));
    expect(auntProfile?.familyNetwork.extended).toContain('侄女林小雨');
    expect(childProfile?.familyNetwork.extendedMembers).toEqual(expect.arrayContaining([
      { name: '徐敏', relation: '姑姑', side: 'paternal', generation: 'extended' },
      { name: '徐薇', relation: '表姐', side: 'unknown', generation: 'peer' },
    ]));
    expect(childProfile?.familyNetwork.extended).toContain('姑姑徐敏');
    expect(childProfile?.familyNetwork.extended).toContain('表姐徐薇');
    expect(cousinProfile?.familyNetwork.extendedMembers).toEqual(expect.arrayContaining([
      { name: '林小雨', relation: '表姐', side: 'unknown', generation: 'peer' },
    ]));
  });

  it('getRelatedPersons 会按当前人物视角归一关系并去重', async () => {
    await graph.addNode({ id: 'child-perspective', type: 'person', name: '林小雨' });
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
    await graph.addPersonRelation('阿梅', 'mother_of', '林小雨', '妈妈');
    await graph.addPersonRelation('徐敏', 'aunt_of', '林小雨', '姑姑');

    const childRelations = graph.getRelatedPersons('林小雨');
    const motherRelations = graph.getRelatedPersons('阿梅');
    const auntRelations = graph.getRelatedPersons('徐敏');

    expect(childRelations.filter((item) => item.name === '阿梅')).toEqual([
      { name: '阿梅', relation: 'mother_of', strength: 1 },
    ]);
    expect(childRelations.filter((item) => item.name === '徐敏')).toEqual([
      { name: '徐敏', relation: 'aunt_of', strength: 1 },
    ]);
    expect(motherRelations.filter((item) => item.name === '林小雨')).toEqual([
      { name: '林小雨', relation: 'daughter', strength: 1 },
    ]);
    expect(auntRelations.filter((item) => item.name === '林小雨')).toEqual([
      { name: '林小雨', relation: 'junior_relative', strength: 1 },
    ]);
  });

  it('getRelatedPersons 会把 spouse_of 和 parent_of 细化成角色化关系', async () => {
    await graph.addNode({ id: 'self-role-facing', type: 'person', name: '林小雨' });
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
    await graph.addNode({ id: 'spouse-role-facing', type: 'person', name: '张伟' });
    await graph.updatePersonProfile('张伟', {
      dossier: {
        ...buildDossierFromFlat({
          name: '张伟',
          relation_to_user: '',
          last_mentioned: '',
          mention_count: 0,
        }, {}),
        basicInfo: {
          ...buildDossierFromFlat({
            name: '张伟',
            relation_to_user: '',
            last_mentioned: '',
            mention_count: 0,
          }, {}).basicInfo,
          gender: '男',
        },
      },
    });
    await graph.addNode({ id: 'parent-unknown-role-facing', type: 'person', name: '家长甲' });

    await graph.addPersonRelation('林小雨', 'spouse_of', '张伟', '老公');
    await graph.addPersonRelation('家长甲', 'parent_of', '林小雨', '家长');

    const selfRelations = graph.getRelatedPersons('林小雨');

    expect(selfRelations.filter((item) => item.name === '张伟')).toEqual([
      { name: '张伟', relation: 'husband', strength: 1 },
    ]);
    expect(selfRelations.filter((item) => item.name === '家长甲')).toEqual([
      { name: '家长甲', relation: 'parent_of', strength: 1 },
    ]);
  });
});
