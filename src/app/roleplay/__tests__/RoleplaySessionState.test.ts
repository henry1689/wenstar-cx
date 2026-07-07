import { describe, expect, it } from 'vitest';
import { applyRoleplayTransition, getRoleplaySessionSnapshot, resetRoleplaySessionState } from '../RoleplaySessionState.js';

describe('[Roleplay] session state', () => {
  it('进入后会保持角色，退出后会清空状态', () => {
    resetRoleplaySessionState();
    const enter = applyRoleplayTransition('扮演徐诗韵');
    expect(enter.active).toBe(true);
    expect(enter.character).toBe('徐诗韵');
    expect(enter.justEntered).toBe(true);

    const stay = applyRoleplayTransition('我妈妈是谁？');
    expect(stay.active).toBe(true);
    expect(stay.character).toBe('徐诗韵');
    expect(stay.justEntered).toBe(false);

    const exit = applyRoleplayTransition('退出角色扮演');
    expect(exit.active).toBe(false);
    expect(exit.justExited).toBe(true);
    expect(exit.exitCharacter).toBe('徐诗韵');

    const snapshot = getRoleplaySessionSnapshot();
    expect(snapshot.active).toBe(false);
    expect(snapshot.character).toBeNull();
  });
});
