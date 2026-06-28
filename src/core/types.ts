import type { SelfModelV1 } from '../m1/types/dna.js';
import type { RoleType } from '../app/role/RoleClassifier.js';

export type SelfRiskLevel = 'low' | 'medium' | 'high';

export interface SelfCurrentState {
  energy: number;
  focus: number;
  emotionalTone: string;
  riskLevel: SelfRiskLevel;
}

export interface SelfPolicy {
  safetyPolicy: string[];
  relationshipPolicy: {
    intimacyBias: number;
    trustBias: number;
    conflictTolerance: number;
  };
  memoryPolicy: {
    writeThreshold: number;
    promoteThreshold: number;
    decayBaseline: number;
  };
}

export interface SelfSnapshot {
  identityVersion: string;
  role: RoleType;
  identity: SelfModelV1['identity'];
  narrativeIdentity: string;
  coreTraits: string[];
  activeValues: string[];
  boundaries: string[];
  preferences: SelfModelV1['preferences'];
  safetyPolicy: string[];
  relationshipPolicy: SelfPolicy['relationshipPolicy'];
  memoryPolicy: SelfPolicy['memoryPolicy'];
  activeGoals: string[];
  currentState: SelfCurrentState;
  createdAt: string;
  source: 'txj-wen-007';
}
