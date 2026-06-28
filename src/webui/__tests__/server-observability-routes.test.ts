import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { handleObservabilityRoutes } from '../server-observability-routes.js';
import type { FusionStorageAdapter } from '../../m2/FusionStorageAdapter.js';
import type { FamilyGraph } from '../../m4/FamilyGraph.js';
import type { MaintenanceService } from '../maintenance.js';
import type { M8FusionAdapter } from '../../m8/M8FusionAdapter.js';
import type { MasterProfileService } from '../../app/profile/MasterProfileService.js';

type CapturedResponse = {
  statusCode: number | null;
  headers: Record<string, string> | null;
  body: unknown;
};

function createReq(method: string): http.IncomingMessage {
  return { method } as unknown as http.IncomingMessage;
}

function createRes(captured: CapturedResponse): http.ServerResponse {
  return {
    writeHead(statusCode: number, headers?: http.OutgoingHttpHeaders | http.OutgoingHttpHeader[]) {
      captured.statusCode = statusCode;
      if (headers && !Array.isArray(headers)) {
        captured.headers = Object.fromEntries(
          Object.entries(headers).map(([key, value]) => [key, String(value)]),
        );
      }
      return this as unknown as http.ServerResponse;
    },
    end(chunk?: string | Uint8Array) {
      captured.body = chunk ? JSON.parse(String(chunk)) : null;
      return this as unknown as http.ServerResponse;
    },
  } as unknown as http.ServerResponse;
}

function createBaseDeps() {
  const captured: CapturedResponse = {
    statusCode: null,
    headers: null,
    body: null,
  };

  return {
    captured,
    req: createReq('GET'),
    res: createRes(captured),
    storage: {
      getStatus: async () => ({
        totalRecords: 12,
        zoneCounts: { language_semantic_zone: 9, emotion_valence_zone: 3 },
        currentSeqPos: 12,
        storagePath: '/tmp/wenstar-test',
      }),
      getDecayStats: () => ({ avgStrength: 0.44, strongCount: 2, weakCount: 1 }),
      getSQLite: () => ({
        getStatus: () => ({ totalRecords: 12, landmarks: 1, totalEntities: 4 }),
      }),
    } as unknown as FusionStorageAdapter,
    familyGraph: {
      getFamilySummary: async () => ({
        members: [{ name: '妈妈', relation_to_user: 'mother' }],
        locations: [],
      }),
    } as unknown as FamilyGraph,
    maintenance: {
      getHealth: () => ({
        status: 'ok' as const,
        uptime: 10,
        memory: { heapUsedMB: 1, heapTotalMB: 2, rssMB: 3 },
        conversations: { total: 4, oldestAgeHours: 1 },
        storage: { totalRecords: 0, totalSizeKB: 0 },
        lastMaintenance: { compaction: null, gc: null },
        eventLoopLag: 5,
      }),
    } as unknown as MaintenanceService,
    conversationHistory: [
      { role: 'user' as const, content: 'a' },
      { role: 'assistant' as const, content: 'b' },
    ],
    m8: {} as M8FusionAdapter,
    masterProfile: {} as MasterProfileService,
    getFallbackTraits: () => ({
      openness: 0.5,
      conscientiousness: 0.5,
      extraversion: 0.5,
      agreeableness: 0.5,
      neuroticism: 0.5,
    }),
    probeBionicHealth: async () => true,
  };
}

describe('handleObservabilityRoutes', () => {
  it('/api/status 在 storage 故障时不再伪装为 running', async () => {
    const deps = createBaseDeps();
    deps.storage = {
      ...deps.storage,
      getStatus: async () => {
        throw new Error('db offline');
      },
    } as unknown as FusionStorageAdapter;

    const handled = await handleObservabilityRoutes({
      ...deps,
      url: new URL('http://localhost/api/status'),
    });

    expect(handled).toBe(true);
    expect(deps.captured.statusCode).toBe(200);
    expect(deps.captured.body).toMatchObject({
      status: 'error',
      dependencies: {
        storage: { status: 'error', detail: 'db offline' },
        family_graph: { status: 'ok' },
        bionic: { status: 'ok' },
      },
      storage: null,
    });
  });

  it('/api/health 在 familyGraph 探针失败时降级，而不是继续报 ok', async () => {
    const deps = createBaseDeps();
    deps.familyGraph = {
      getFamilySummary: async () => {
        throw new Error('family graph unavailable');
      },
    } as unknown as FamilyGraph;

    const handled = await handleObservabilityRoutes({
      ...deps,
      url: new URL('http://localhost/api/health'),
    });

    expect(handled).toBe(true);
    expect(deps.captured.statusCode).toBe(200);
    expect(deps.captured.body).toMatchObject({
      status: 'degraded',
      dependencies: {
        storage: { status: 'ok' },
        family_graph: { status: 'degraded', detail: 'family graph unavailable' },
        bionic: { status: 'ok' },
      },
      storage: { totalRecords: 12, totalSizeKB: 0 },
      memory: {
        decay: { avgStrength: 0.44, strongCount: 2, weakCount: 1 },
        landmarks: 1,
        entities: 4,
      },
    });
  });

  it('/api/status 在 bionic 离线时标记 degraded，但不误报 error', async () => {
    const deps = createBaseDeps();
    deps.probeBionicHealth = async () => false;

    const handled = await handleObservabilityRoutes({
      ...deps,
      url: new URL('http://localhost/api/status'),
    });

    expect(handled).toBe(true);
    expect(deps.captured.statusCode).toBe(200);
    expect(deps.captured.body).toMatchObject({
      status: 'degraded',
      dependencies: {
        storage: { status: 'ok' },
        family_graph: { status: 'ok' },
        bionic: { status: 'degraded', detail: 'bionic adapter offline' },
      },
    });
  });
});
