import { describe, expect, it, vi } from 'vitest';
import { M7Orchestrator } from '../M7Orchestrator.js';

describe('[M7行为] 人物复盘', () => {
  it('通过 FamilyGraph 读人物名单，而不是误查融合库 nodes 表', async () => {
    const search = vi.fn().mockResolvedValue([]);
    const add = vi.fn().mockResolvedValue(undefined);
    const updateNodeProperties = vi.fn().mockResolvedValue(undefined);
    const sqlite = {
      queryAll: vi.fn((sql: string) => {
        if (sql.includes('FROM nodes')) {
          throw new Error('should not query nodes from fusion sqlite');
        }
        if (sql.includes('FROM memories')) {
          return [
            { raw_input: '昨天和小雅聊项目', calcium_score: 0.6, created_at: '2026-06-28T00:00:00.000Z' },
            { raw_input: '小雅今天又提到合作方案', calcium_score: 0.4, created_at: '2026-06-27T00:00:00.000Z' },
          ];
        }
        return [];
      }),
    };

    const m7 = new M7Orchestrator({} as any, {
      knowledgeBase: { search, add } as any,
      familyGraph: {
        getAllPersonNames: () => ['我', '小雅'],
        updateNodeProperties,
      } as any,
      storageRef: {
        getSQLite: () => sqlite,
      },
    });

    const today = new Date().toISOString().substring(0, 10);
    (m7 as any)._lastRunDate = { m1: today, m3: today };

    await m7.processDreamAnalysis();

    expect(search).toHaveBeenCalledWith('人物梦境: 小雅', 1);
    expect(add).toHaveBeenCalledWith(expect.objectContaining({
      title: '人物梦境: 小雅',
      source_type: 'dream_person',
    }));
    expect(updateNodeProperties).toHaveBeenCalledWith(
      '小雅',
      expect.objectContaining({ 梦境备注: expect.stringContaining('小雅') }),
    );
  });
});
