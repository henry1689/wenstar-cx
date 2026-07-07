import { describe, expect, it, vi } from 'vitest';
import { buildDossierFromFlat } from '../FamilyGraphProfileHelpers.js';
import { extractProfileFromTextWithContext } from '../FamilyGraphProfileOrchestrationHelpers.js';
import {
  ensureStructuredFamilyNetwork,
  extractFamilyMembersFromText,
  parseFamilyNetworkText,
} from '../FamilyNetworkParser.js';

describe('[M4] FamilyNetworkParser', () => {
  it('会把 familyNetwork.extended 旧字符串规范化成 structured members', () => {
    const normalized = ensureStructuredFamilyNetwork({
      extended: '妈妈阿苏、姑姑徐敏、堂姐徐薇',
    });

    expect(normalized.extendedMembers).toEqual([
      { name: '阿苏', relation: '妈妈', side: 'unknown', generation: 'parent' },
      { name: '徐敏', relation: '姑姑', side: 'paternal', generation: 'extended' },
      { name: '徐薇', relation: '堂姐', side: 'paternal', generation: 'peer' },
    ]);
  });

  it('会从人物文本里抽取结构化家庭成员', () => {
    expect(extractFamilyMembersFromText('徐诗韵的妈妈阿苏今天来了，徐敏是徐诗韵的姑姑。', '徐诗韵')).toEqual([
      { name: '阿苏', relation: '妈妈', side: 'unknown', generation: 'parent' },
      { name: '徐敏', relation: '姑姑', side: 'paternal', generation: 'extended' },
    ]);
  });

  it('会把旧 familyNetwork 文本切成统一成员结构', () => {
    expect(parseFamilyNetworkText('舅舅徐刚、表妹徐茜')).toEqual([
      { name: '徐刚', relation: '舅舅', side: 'maternal', generation: 'extended' },
      { name: '徐茜', relation: '表妹', side: 'maternal', generation: 'peer' },
    ]);
  });

  it('会保留表系和堂系的原始亲属词，不把表姐压成堂姐', () => {
    expect(parseFamilyNetworkText('表姐张晴、堂弟林浩、表亲张远、堂亲林川')).toEqual([
      { name: '张晴', relation: '表姐', side: 'maternal', generation: 'peer' },
      { name: '林浩', relation: '堂弟', side: 'paternal', generation: 'peer' },
      { name: '张远', relation: '表亲', side: 'maternal', generation: 'peer' },
      { name: '林川', relation: '堂亲', side: 'paternal', generation: 'peer' },
    ]);
  });
});

describe('[M4] Profile family-network orchestration', () => {
  it('提取人物档案时会把家庭成员直接写入 dossier.familyNetwork.extendedMembers', async () => {
    const profile = {
      name: '徐诗韵',
      relation_to_user: '同事',
      last_mentioned: '',
      mention_count: 1,
      dossier: buildDossierFromFlat({
        name: '徐诗韵',
        relation_to_user: '同事',
        last_mentioned: '',
        mention_count: 1,
      }, {}),
    };

    const updatePersonProfile = vi.fn().mockResolvedValue(undefined);
    const addPendingItems = vi.fn().mockResolvedValue(undefined);

    const extracted = await extractProfileFromTextWithContext(
      {
        findFirstPersonNode: vi.fn().mockReturnValue(null),
        findPersonNodes: vi.fn().mockReturnValue([]),
        writeNodeProperties: vi.fn(),
        markDirty: vi.fn(),
        getPersonProfile: vi.fn().mockReturnValue(profile),
        getFullProfile: vi.fn().mockReturnValue(profile.dossier),
        updatePersonProfile,
        addPendingItems,
      },
      '徐诗韵',
      '徐诗韵的妈妈阿苏今天也来了，徐敏是徐诗韵的姑姑。',
    );

    expect(extracted).toBeGreaterThanOrEqual(2);
    expect(updatePersonProfile).toHaveBeenCalledOnce();
    expect(updatePersonProfile).toHaveBeenCalledWith('徐诗韵', expect.objectContaining({
      dossier: expect.objectContaining({
        familyNetwork: expect.objectContaining({
          extended: expect.stringContaining('妈妈阿苏'),
          extendedMembers: expect.arrayContaining([
            { name: '阿苏', relation: '妈妈', side: 'unknown', generation: 'parent' },
            { name: '徐敏', relation: '姑姑', side: 'paternal', generation: 'extended' },
          ]),
        }),
      }),
    }));
    expect(addPendingItems).toHaveBeenCalledWith('徐诗韵', expect.arrayContaining([
      expect.objectContaining({
        field: 'familyNetwork.extended',
      }),
    ]));
  });
});
