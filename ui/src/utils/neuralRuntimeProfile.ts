export type BackgroundMode = 'auto' | 'lightweight' | 'interactive';
export type NeuralQualityTier = 'low' | 'medium' | 'high';

export interface NeuralRuntimeProfile {
  tier: NeuralQualityTier;
  nodeCount: number;
  maxConnectionsPerNode: number;
  renderConnections: boolean;
  dpr: [number, number];
  antialias: boolean;
  frameStride: number;
  pointSize: number;
  lineOpacityScale: number;
  powerPreference: WebGLPowerPreference;
}

type NavigatorWithMemory = Navigator & {
  deviceMemory?: number;
};

export function detectNeuralRuntimeProfile(): NeuralRuntimeProfile {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const usesCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const isCompactViewport = window.innerWidth < 960;
  const isWideViewport = window.innerWidth >= 1440;
  const deviceMemory = (navigator as NavigatorWithMemory).deviceMemory;
  const hardwareConcurrency = navigator.hardwareConcurrency ?? 8;

  if (
    prefersReducedMotion ||
    usesCoarsePointer ||
    isCompactViewport ||
    hardwareConcurrency <= 4 ||
    (typeof deviceMemory === 'number' && deviceMemory <= 4)
  ) {
    return {
      tier: 'low',
      nodeCount: 120,
      maxConnectionsPerNode: 3,
      renderConnections: false,
      dpr: [1, 1.2],
      antialias: false,
      frameStride: 3,
      pointSize: 0.18,
      lineOpacityScale: 0,
      powerPreference: 'low-power',
    };
  }

  if (
    hardwareConcurrency <= 8 ||
    !isWideViewport ||
    (typeof deviceMemory === 'number' && deviceMemory <= 8)
  ) {
    return {
      tier: 'medium',
      nodeCount: 220,
      maxConnectionsPerNode: 5,
      renderConnections: true,
      dpr: [1, 1.5],
      antialias: false,
      frameStride: 2,
      pointSize: 0.22,
      lineOpacityScale: 0.65,
      powerPreference: 'default',
    };
  }

  return {
    tier: 'high',
    nodeCount: 350,
    maxConnectionsPerNode: 8,
    renderConnections: true,
    dpr: [1, 2],
    antialias: true,
    frameStride: 1,
    pointSize: 0.25,
    lineOpacityScale: 1,
    powerPreference: 'high-performance',
  };
}

export function getBackgroundModeLabel(mode: BackgroundMode): string {
  switch (mode) {
    case 'lightweight':
      return '轻量';
    case 'interactive':
      return '3D';
    default:
      return '自动';
  }
}

export function getRuntimeTierLabel(tier: NeuralQualityTier): string {
  switch (tier) {
    case 'low':
      return '低';
    case 'medium':
      return '中';
    case 'high':
      return '高';
  }
}
