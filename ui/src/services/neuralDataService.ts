/**
 * 神经数据服务
 * 优先通过 Tauri invoke 调用 Rust 后端获取数据，
 * 回退到前端本地生成模拟数据。
 */
import type { NeuralData } from '../types/neural';
import { useNeuralStore } from '../store/neuralStore';
import {
  detectNeuralRuntimeProfile,
  type NeuralRuntimeProfile,
} from '../utils/neuralRuntimeProfile';

let tauriAvailable = true;

/** 尝试 Tauri invoke，失败时静默回退 */
async function tryTauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!tauriAvailable) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(command, args);
  } catch {
    // Tauri 后端不可用（纯前端 dev 模式）
    tauriAvailable = false;
    console.info('[NeuralData] Tauri backend unavailable, using local mock data');
    return null;
  }
}

function normalizeNeuralData(data: NeuralData, profile: NeuralRuntimeProfile): NeuralData {
  const nodes = data.nodes.slice(0, profile.nodeCount);
  const nodeDegrees = new Uint16Array(nodes.length);
  const connections = profile.renderConnections
    ? data.connections.filter((connection) => {
        if (connection.source >= nodes.length || connection.target >= nodes.length) {
          return false;
        }
        if (
          nodeDegrees[connection.source] >= profile.maxConnectionsPerNode ||
          nodeDegrees[connection.target] >= profile.maxConnectionsPerNode
        ) {
          return false;
        }

        nodeDegrees[connection.source]++;
        nodeDegrees[connection.target]++;
        return true;
      })
    : [];

  return {
    nodes,
    connections,
    timestamp: data.timestamp,
  };
}

/** 刷新神经数据 */
export async function refreshNeuralData(runtimeProfile?: NeuralRuntimeProfile): Promise<void> {
  const store = useNeuralStore.getState();
  const profile = runtimeProfile ?? detectNeuralRuntimeProfile();
  store.setLoading(true);

  try {
    // 优先从 Rust 后端获取
    const backendData = await tryTauriInvoke<NeuralData>('get_mock_neural_data', { count: profile.nodeCount });

    if (backendData && backendData.nodes?.length) {
      store.setNeuralData(normalizeNeuralData(backendData, profile));
      return;
    }

    // 回退：本地生成模拟数据
    const mockData = store.generateMockData(profile.nodeCount, profile.maxConnectionsPerNode);
    store.setNeuralData(mockData);
  } catch (err) {
    store.setError(err instanceof Error ? err.message : 'Failed to load neural data');
  }
}
