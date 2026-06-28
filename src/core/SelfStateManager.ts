import type { SelfModelV1 } from '../m1/types/dna.js';
import type { RoleType } from '../app/role/RoleClassifier.js';
import type { SelfSnapshot } from './types.js';
import { buildSelfSnapshot } from './SelfModel.js';

export class SelfStateManager {
  private lastSnapshot: SelfSnapshot | null = null;

  createSnapshot(params: {
    selfModel: SelfModelV1;
    role: RoleType;
    activeGoals?: string[];
    perception?: Parameters<typeof buildSelfSnapshot>[0]['perception'];
    now?: string;
  }): SelfSnapshot {
    this.lastSnapshot = buildSelfSnapshot(params);
    return this.lastSnapshot;
  }

  getLastSnapshot(): SelfSnapshot | null {
    return this.lastSnapshot;
  }
}
