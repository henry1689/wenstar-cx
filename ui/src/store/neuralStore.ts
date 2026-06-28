import { create } from 'zustand';
import type { NeuralData, NeuralNode, NeuralConnection } from '../types/neural';
import type { BackendHealthResponse } from '../types/backend';
import type { BackgroundMode } from '../utils/neuralRuntimeProfile';

const BACKGROUND_MODE_STORAGE_KEY = 'wenstar.background-mode';

function loadBackgroundMode(): BackgroundMode {
  if (typeof window === 'undefined') {
    return 'auto';
  }

  const saved = window.localStorage.getItem(BACKGROUND_MODE_STORAGE_KEY);
  return saved === 'lightweight' || saved === 'interactive' ? saved : 'auto';
}

function persistBackgroundMode(mode: BackgroundMode): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(BACKGROUND_MODE_STORAGE_KEY, mode);
}

/** 全局神经可视化状态 */
interface NeuralStore {
  // 数据
  neuralData: NeuralData | null;
  isLoading: boolean;
  error: string | null;

  // 交互
  mousePosition: { x: number; y: number };
  mouseInView: boolean;
  interactionRadius: number;

  // UI 状态
  fps: number;
  particleCount: number;
  connectionCount: number;
  somaticIntensity: number;
  backgroundMode: BackgroundMode;

  // 动作
  setNeuralData: (data: NeuralData) => void;
  setMousePosition: (x: number, y: number) => void;
  setMouseInView: (inView: boolean) => void;
  setSomaticIntensity: (val: number) => void;
  setFps: (fps: number) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setBackgroundMode: (mode: BackgroundMode) => void;

  // 后端健康
  backendHealth: BackendHealthResponse | null;
  setBackendHealth: (health: BackendHealthResponse) => void;

  // 生成模拟数据（离线回退）
  generateMockData: (count: number, maxConnectionsPerNode?: number) => NeuralData;
}

/** 生成随机节点 */
function randomNode(id: number): NeuralNode {
  const range = 12;
  return {
    id,
    x: (Math.random() - 0.5) * range * 2,
    y: (Math.random() - 0.5) * range * 2,
    z: (Math.random() - 0.5) * range * 2,
    energy: 0.3 + Math.random() * 0.7,
    group: Math.floor(Math.random() * 5),
  };
}

/** 计算节点间连接 */
function computeConnections(nodes: NeuralNode[], threshold = 5.5, maxConnectionsPerNode = Number.POSITIVE_INFINITY): NeuralConnection[] {
  const connections: NeuralConnection[] = [];
  const nodeDegrees = new Uint16Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (nodeDegrees[i] >= maxConnectionsPerNode || nodeDegrees[j] >= maxConnectionsPerNode) {
        continue;
      }
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dz = nodes[i].z - nodes[j].z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < threshold) {
        const strength = 1 - dist / threshold;
        connections.push({ source: i, target: j, strength });
        nodeDegrees[i]++;
        nodeDegrees[j]++;
      }
    }
  }
  return connections;
}

export const useNeuralStore = create<NeuralStore>((set) => ({
  neuralData: null,
  isLoading: true,
  error: null,

  mousePosition: { x: 0, y: 0 },
  mouseInView: false,
  interactionRadius: 4,

  fps: 0,
  particleCount: 0,
  connectionCount: 0,
  somaticIntensity: 0,
  backgroundMode: loadBackgroundMode(),

  backendHealth: null,
  setBackendHealth: (health) => set({ backendHealth: health }),

  setNeuralData: (data) =>
    set({
      neuralData: data,
      particleCount: data.nodes.length,
      connectionCount: data.connections.length,
      isLoading: false,
    }),

  setMousePosition: (x, y) => set({ mousePosition: { x, y } }),
  setMouseInView: (inView) => set({ mouseInView: inView }),
  setSomaticIntensity: (val) => set({ somaticIntensity: val }),
  setFps: (fps) => set({ fps }),
  setLoading: (loading) => set({ isLoading: loading }),
  setError: (error) => set({ error, isLoading: false }),
  setBackgroundMode: (mode) => {
    persistBackgroundMode(mode);
    set({ backgroundMode: mode });
  },

  generateMockData: (count: number, maxConnectionsPerNode = Number.POSITIVE_INFINITY) => {
    const nodes = Array.from({ length: count }, (_, i) => randomNode(i));
    const connections = computeConnections(nodes, 5.5, maxConnectionsPerNode);
    return { nodes, connections, timestamp: Date.now() };
  },
}));
