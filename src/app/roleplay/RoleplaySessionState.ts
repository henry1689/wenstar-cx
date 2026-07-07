export interface RoleplaySessionSnapshot {
  active: boolean;
  character: string | null;
  sessionId: string | null;
  justEntered: boolean;
  justExited: boolean;
  exitCharacter: string | null;
}

interface RoleplaySessionState {
  character: string | null;
  sessionId: string | null;
  justEntered: boolean;
  justExited: boolean;
  exitCharacter: string | null;
}

const state: RoleplaySessionState = {
  character: null,
  sessionId: null,
  justEntered: false,
  justExited: false,
  exitCharacter: null,
};

const ENTER_PATTERN = /(?:扮演(?:一下)?|模仿|演一下|cos)[了]?\s*([一-龥]{2,8})/;
const EXIT_PATTERN = /(?:退出角色(?:扮演)?|结束角色(?:扮演)?|结束扮演|停止扮演|别演了|不扮演了|恢复玉瑶|回到玉瑶|退出吧)/;

function createSessionId(character: string): string {
  return `rp_${character}_${Date.now().toString(36)}`;
}

function normalizeCharacter(raw: string): string {
  return raw.replace(/[吧呗了试试看看一下玩玩]$/, '').trim();
}

export function applyRoleplayTransition(message: string): RoleplaySessionSnapshot {
  state.justEntered = false;
  state.justExited = false;

  if (EXIT_PATTERN.test(message)) {
    const exitCharacter = state.character;
    state.character = null;
    state.sessionId = null;
    state.justExited = true;
    state.exitCharacter = exitCharacter;
    return getRoleplaySessionSnapshot();
  }

  const enterMatch = message.match(ENTER_PATTERN);
  if (enterMatch) {
    const normalized = normalizeCharacter(enterMatch[1] || '');
    if (normalized.length >= 2) {
      const shouldRenew = state.character !== normalized || !state.sessionId;
      state.character = normalized;
      if (shouldRenew) state.sessionId = createSessionId(normalized);
      state.justEntered = true;
      state.exitCharacter = null;
      return getRoleplaySessionSnapshot();
    }
  }

  state.exitCharacter = null;
  return getRoleplaySessionSnapshot();
}

export function getRoleplaySessionSnapshot(): RoleplaySessionSnapshot {
  return {
    active: Boolean(state.character && state.sessionId),
    character: state.character,
    sessionId: state.sessionId,
    justEntered: state.justEntered,
    justExited: state.justExited,
    exitCharacter: state.exitCharacter,
  };
}

export function resetRoleplaySessionState(): void {
  state.character = null;
  state.sessionId = null;
  state.justEntered = false;
  state.justExited = false;
  state.exitCharacter = null;
}
