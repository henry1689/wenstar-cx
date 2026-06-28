#!/usr/bin/env tsx
/**
 * Hermes WebUI Server — 玉瑶 · 太虚境
 *
 * 支持 M1-M8 完整观测数据 API + 持久化对话记忆。
 * 运行: npm run webui  |  访问: http://localhost:3000
 */

// 加载 .env 文件（启动时最先执行）
import { readFileSync as _readFile, existsSync as _exists } from 'node:fs';
try {
  if (_exists('./.env')) {
    const _envContent = _readFile('./.env', 'utf-8');
    for (const _line of _envContent.split('\n')) {
      const _trimmed = _line.trim();
      if (!_trimmed || _trimmed.startsWith('#')) continue;
      const _eqIdx = _trimmed.indexOf('=');
      if (_eqIdx < 0) continue;
      const _key = _trimmed.substring(0, _eqIdx).trim();
      const _value = _trimmed.substring(_eqIdx + 1).trim();
      if (_key && !process.env[_key]) process.env[_key] = _value;
    }
    console.log('[Config] .env 已加载');
  }
} catch (_e) { /* .env not required */ }

import http from 'node:http';
import fs, { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DNAEncoder } from '../m1/DNAEncoder.js';
import { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';
import { M3LogicOrchestrator } from '../m3/M3LogicOrchestrator.js';
import { M4Orchestrator } from '../m4/M4Orchestrator.js';
import { M5Orchestrator } from '../m5/M5Orchestrator.js';
import { DeepSeekLLMProvider, isAvailable as deepseekAvailable } from '../m5/DeepSeekLLMProvider.js';
import { MockLLMProvider } from '../m5/MockLLMProvider.js';
import type { LLMProvider } from '../m5/types/index.js';
import { FamilyGraph } from '../m4/FamilyGraph.js';
import { MaintenanceService } from './maintenance.js';
import { InductionScheduler } from '../m7/InductionScheduler.js';
import { ConsolidationQueue } from '../m7/ConsolidationQueue.js';
import { M7Orchestrator, startM7Interval } from '../m7/M7Orchestrator.js';
import { M8FusionAdapter } from '../m8/M8FusionAdapter.js';
import { MasterProfileService } from '../app/profile/MasterProfileService.js';
import { rerank } from '../m4/Reranker.js';
import { decompose, mergeDecomposedResults } from '../m4/QueryDecomposer.js';
import { WorkingMemory } from '../m9/WorkingMemory.js';
import { PersonaRegistry } from '../app/persona/PersonaRegistry.js';
import { yuyaoPersona } from '../app/persona/built-in/yuyao/index.js';
import { secretaryPersona } from '../app/persona/built-in/secretary/index.js';
import { mentorPersona } from '../app/persona/built-in/mentor/index.js';
import { counselorPersona } from '../app/persona/built-in/counselor/index.js';
import { celebrityPersona } from '../app/persona/built-in/celebrity/index.js';
import { colleaguePersona } from '../app/persona/built-in/colleague/index.js';
import { customPersona } from '../app/persona/built-in/custom/index.js';
import { extractRelations, storeRelations } from '../app/knowledge/RelationshipExtractor.js';
import { TopicTracker } from '../app/knowledge/TopicTracker.js';
import { M6Orchestrator } from '../m6/M6Orchestrator.js';
import { KnowledgeBase } from '../m2/KnowledgeBase.js';
import { M5ClueAssistant } from '../m5/clue/M5ClueAssistant.js';
import { ClueTracker } from '../m7/ClueTracker.js';
import { TaskAgentEngine, ToolRegistry } from '../app/task-agent/index.js';
import { YuyaoMemoryService } from '../app/yuyao-memory/YuyaoMemoryService.js';
import { getKeyValue } from '../app/shared/ApiKeyStorage.js';
import { SomaticMemory } from '../app/somatic/SomaticMemory.js';
import { MemoryVault } from '../app/memory-vault/MemoryVault.js';
import { assertRequiredLexiconAssets } from '../m1/LexiconLoader.js';
import type { ScoredMemory } from '../m2/types/index.js';
import type { SelfModelV1 } from '../m1/types/dna.js';
import type { ConversationTurn } from '../m5/types/index.js';
import type { M3Decision } from '../m3/types/perception.js';
import { processChat as processChatNew, resetVadStatus } from './chat.js';
import {
  ensureYuyaoSelfProfile,
  initializeTaskAgentBootstrap,
  startAqcTimers,
  startDreamResearchTimer,
  startUnifiedBackupScheduler,
} from './server-bootstrap-helpers.js';
import { handleChatRoutes } from './server-chat-routes.js';
import { handleShellRoutes } from './server-shell-routes.js';
import { handleKnowledgeRoutes } from './server-knowledge-routes.js';
import { handleChatUtilityRoutes } from './server-chat-utility-routes.js';
import { handleAdminSearchRoutes } from './server-admin-search-routes.js';
import { handleFamilyRoutes } from './server-family-routes.js';
import { handleMemoryRoutes } from './server-memory-routes.js';
import { handleObservabilityRoutes } from './server-observability-routes.js';
import { handleOpsRoutes } from './server-ops-routes.js';
import { handlePersonaSecretaryRoutes } from './server-persona-secretary-routes.js';
import type { ChatContext, ChatResponse } from './chat.js';
import type { KnowledgeHealthReport } from '../app/knowledge/KnowledgeMonitor.js';
import type { VectorStore } from '../app/knowledge/VectorStore.js';

// ── 路径 ──
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(PROJECT_ROOT, 'data', 'webui');
const DB_PATH = path.join(DATA_DIR, 'knowledge', 'family_graph.db');
const HTML_PATH = path.join(__dirname, 'index.html');
const PORT = parseInt(process.env.PORT || '3000', 10);
const TTS_URL = process.env.TTS_URL || 'http://localhost:8765';

/** 统一错误输出 */
function writeErr(res: http.ServerResponse, code: number, msg: string) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: msg }));
}

/** 定时器统一管理 */
const _timers: Array<NodeJS.Timeout> = [];
function addTimer(t: NodeJS.Timeout) { _timers.push(t); return t; }
function clearAllTimers() { for (const t of _timers) { try { clearInterval(t); clearTimeout(t); } catch {} } _timers.length = 0; }

type ConversationHistoryEntry = ConversationTurn & {
  id?: string;
  isTest?: boolean;
};


// M6 自我模型（延迟初始化，在 initPipeline 中赋值）
let m6: M6Orchestrator;

/** 从 M6 自我模型动态构建 SelfModelV1 */
function getSelfModel(): SelfModelV1 {
  if (!m6) {
    return {
      identity: { name: '玉瑶', persona: '温柔深情的陪伴者', birth_date: '2026-06-02T00:00:00.000Z' },
      traits: { openness: 0.7, conscientiousness: 0.6, extraversion: 0.4, agreeableness: 0.8, neuroticism: 0.3 },
      boundaries: [], preferences: { likes: [], dislikes: [] },
      narrative_identity: '我是玉瑶',
    };
  }
  const model = m6.manager.getModel();
  return {
    identity: { name: '玉瑶', persona: '温柔深情的陪伴者', birth_date: '2026-06-02T00:00:00.000Z' },
    traits: { ...model.traits },
    boundaries: model.boundaries.map(b => b.rule),
    preferences: {
      likes: model.preferences.filter(p => p.type === 'like').map(p => p.name),
      dislikes: model.preferences.filter(p => p.type === 'dislike').map(p => p.name),
    },
    narrative_identity: model.narrative_layers.length > 0
      ? model.narrative_layers[model.narrative_layers.length - 1].text
      : '我是玉瑶',
  };
}

// ── 对话记忆（砂金库驱动 — SQLite 即时落盘） ──
let conversationHistory: ConversationHistoryEntry[] = [];
const MAX_SAVED_TURNS = 500;
function loadConversationHistory(): void {
  try {
    if (conversationDB) {
      // 尝试从独立的 conversations.db 加载
      const recent = conversationDB.getRecentConversations(30);
      if (recent.length > 0) {
        conversationHistory = recent.map(r => ({ role: r.role as 'user' | 'assistant', content: r.content, timestamp: r.timestamp }));
        console.log('  从融合库加载了 ' + conversationHistory.length + ' 条对话记忆 ✓');
        return;
      }
    }
    // 后备: 从旧的 fusion_memory.db 加载（conversationDB修复前的存量数据）
    if (storage && storage.getSQLite) {
      try {
        const oldRecent = storage.getSQLite().getRecentConversations(30);
        if (oldRecent.length > 0) {
          conversationHistory = oldRecent.map(r => ({ role: r.role as 'user' | 'assistant', content: r.content, timestamp: r.timestamp }));
          console.log('  从fusion_memory.db(旧库)加载了 ' + conversationHistory.length + ' 条对话记忆 ✓');
          // 尝试迁移到新库
          if (conversationDB) {
            for (const conv of oldRecent.reverse()) {
              try { conversationDB.insertConversation(conv.role, conv.content, { seqPos: 0 }); } catch {}
            }
            console.log('  已将旧对话迁移到conversations.db');
          }
          return;
        }
      } catch {}
    }
    if (conversationHistory.length === 0) {
      console.log('  无历史对话记忆');
    }

  } catch (err) { console.error('[Conv] 砂金库加载失败:', err); conversationHistory = []; }

  // 三段自检：输出关联率（无论是否有历史，都执行）
  try {
    const sqlite = storage?.getSQLite();
    if (sqlite && conversationDB) {
      const totalConv = sqlite.queryAll('SELECT COUNT(*) as cnt FROM conversations');
      const withDna = sqlite.queryAll('SELECT COUNT(*) as cnt FROM conversations WHERE dna_root_id IS NOT NULL');
      const goldCount = sqlite.queryAll('SELECT COUNT(*) as cnt FROM memories');
      const bdCount = sqlite.queryAll('SELECT COUNT(*) as cnt FROM black_diamond');
      const total = totalConv[0]?.cnt || 0;
      const dnaPct = total ? Math.round(((Number(withDna[0]?.cnt) || 0) / Number(total)) * 100) : 0;
      console.log(`[三段自检] 砂金:${total}条(${dnaPct}%关联DNA) | 金库:${goldCount[0]?.cnt||0}条 | 黑钻:${bdCount[0]?.cnt||0}条`);
    }
  } catch (_e) { /* 自检不阻塞启动 */ }
}
function saveConversationHistory(): void { /* 不再需要 — SQLite 已即时落盘 */ }
function flushConversationHistory(): void { /* 不再需要 */ }
function resetConversationHistory(): void {
  conversationHistory = [];
}



// ── 维护引擎 ──
const maintenance = new MaintenanceService();
maintenance.injectDeps({
  conversationHistory,
  getConversationHistory: () => conversationHistory,
  setConversationHistory: (h) => { conversationHistory = h; },
  saveConversationHistory,
  // 惰性 getter — storage 在 initPipeline() 中才赋值
  storage: () => storage,
  // 衰减维护（惰性）
  runDecay: () => storage?.runDecayMaintenance() ?? { total: 0, archived: 0 },
  // 知识库过期未分类条目清理（90天—铁律，惰性）
  runKnowledgeGc: () => knowledgeBase?.deleteExpiredUnclassified(90) ?? 0,
  // 砂金库→金库关联：压缩时查 M2
  _sqliteGetter: () => storage?.getSQLite?.() ?? null,
  // 家族图谱主库（双写人名抢救用，惰性）
  familyGraph: () => familyGraph,
});

// ── 管道 ──
let encoder: DNAEncoder;
let storage: FusionStorageAdapter;
let conversationDB: import("../m2/ConversationDB.js").ConversationDB | undefined;
let m3: M3LogicOrchestrator;
let familyGraph: FamilyGraph;
let m4: M4Orchestrator;
let m5: M5Orchestrator;

// 备份统计（统一备份引擎写入，健康检查读取）
interface BackupStats { lastBackupTime: string | null; backupCount: number; successCount: number; totalAttempts: number; }
let backupStats: BackupStats = { lastBackupTime: null, backupCount: 0, successCount: 0, totalAttempts: 0 };
let inductionScheduler: InductionScheduler;
let consolidationQueue: ConsolidationQueue;
let m7: M7Orchestrator;
let m7Timer: ReturnType<typeof setInterval> | null = null;
let m6Timer: ReturnType<typeof setInterval> | null = null;
let workingMemory: WorkingMemory;
let knowledgeBase: KnowledgeBase;
let masterProfile: MasterProfileService;
let clueTracker: ClueTracker;
let llmProvider: LLMProvider;
let clueAssistant: M5ClueAssistant;
let topicTracker: TopicTracker;
let m8: M8FusionAdapter;
let somaticMemory: SomaticMemory;
let taskAgent: TaskAgentEngine;
let yuyaoMemory: YuyaoMemoryService;
let memoryVault: MemoryVault;
/** 计算下一次重复提醒时间 */
function calcNextRepeat(currentRemindAt: string, rule: string): string | null {
  const d = new Date(currentRemindAt);
  switch (rule) {
    case 'daily': d.setDate(d.getDate() + 1); break;
    case 'weekly': d.setDate(d.getDate() + 7); break;
    case 'monthly': d.setMonth(d.getMonth() + 1); break;
    default: return null;
  }
  return d.toISOString();
}

async function initPipeline(): Promise<void> {
  for (const d of [DATA_DIR, path.join(DATA_DIR, 'uploads'), path.join(DATA_DIR, 'audio')]) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    try { fs.accessSync(d, fs.constants.W_OK); } catch { console.warn('[Server] 目录不可写:', d); }
  }
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  const strictLexiconMode = process.env.NODE_ENV === 'production' || process.env.STRICT_LEXICON_ASSETS === '1';
  const lexiconStatus = assertRequiredLexiconAssets(strictLexiconMode);
  console.log(`  词表资产: ${lexiconStatus.missing.length === 0 ? '完整' : '缺失 ' + lexiconStatus.missing.join(', ')} ✓`);
  encoder = new DNAEncoder(getSelfModel());
  storage = new FusionStorageAdapter(DATA_DIR);
  await storage.initialize();
  knowledgeBase = new KnowledgeBase(storage.getSQLite());
  yuyaoMemory = new YuyaoMemoryService(storage.getSQLite());
  memoryVault = new MemoryVault();
  await memoryVault.initialize();
  familyGraph = new FamilyGraph(DB_PATH);
  await familyGraph.initialize();
  m4 = new M4Orchestrator(storage, familyGraph, knowledgeBase);
  await m4.initialize();
  // 使用与 FusionStorageAdapter 共享的 ConversationDB（三段存储③砂金库）
  conversationDB = storage.getConversationDB();
  if (conversationDB) console.log('  对话存储库已启动 ✓（共享 fusion_memory.db）');
  else console.warn('  ⚠️ 对话存储库未就绪');
  // 双库统一：将 FamilyGraph 注入 storage 适配层（读取路由用）
  storage.setFamilyGraph(familyGraph);
  // 启动时反向边补全
  try {
    const { completed } = familyGraph.completeReverseEdges();
    if (completed > 0) console.log(`  FG 反向边补全: ${completed} 条 ✓`);
    else console.log('  FG 反向边完整性检查: 通过 ✓');
  } catch (e) { console.warn('  FG 反向边补全失败:', e); }
  m3 = new M3LogicOrchestrator();
  llmProvider = deepseekAvailable() ? new DeepSeekLLMProvider() : new MockLLMProvider();
  console.log(`  LLM: ${deepseekAvailable() ? 'DeepSeek (API)' : 'MockLLM (无API Key, 模板降级)'} ✓`);
  // 注册默认角色
  PersonaRegistry.register(yuyaoPersona);
  PersonaRegistry.register(secretaryPersona);
  PersonaRegistry.register(mentorPersona);
  PersonaRegistry.register(counselorPersona);
  PersonaRegistry.register(celebrityPersona);
  PersonaRegistry.register(colleaguePersona);
  PersonaRegistry.register(customPersona);
  PersonaRegistry.setActive('yuyao');
  const activePersona = PersonaRegistry.getActive();
  if (activePersona && llmProvider instanceof DeepSeekLLMProvider) llmProvider.setPersona(activePersona);
  m5 = new M5Orchestrator(llmProvider);
  loadConversationHistory();
  maintenance.start(); // 启动维护引擎
  console.log('  维护引擎已启动 ✓');

  // 先创建 M8+M7（使 DreamQueue 可供 CQ/IS 联动注入）
  m8 = new M8FusionAdapter(storage);
  m7 = new M7Orchestrator(m8, {
    knowledgeBase,
    familyGraph,
    topicTracker,
    storageRef: storage,
  });

  inductionScheduler = new InductionScheduler(storage, m7.queue);
  inductionScheduler.start();
  console.log('  归纳调度器已启动 ✓');
  consolidationQueue = new ConsolidationQueue(storage, m7.queue);
  consolidationQueue.start();
  console.log('  巩固队列已启动 ✓');

  m7Timer = startM7Interval(m7);
  console.log('  梦境引擎已启动 ✓');

  m6 = new M6Orchestrator();
  // 延迟注入 M6 到 M7（修复梦境→演化链路）
  if (m7) m7.setM6(m6);
  // 注入 M8 到 M6（疤痕冲突检查）
  m6.setM8(m8);

  // P0: 角色切换广播 — 系统级隔离
  PersonaRegistry.onSwitch(function(personaId) {
    try {
      // M6 切换对应人格特质
      if (m6) {
        var traitMap: Record<string, SelfModelV1['traits']> = {
          yuyao: { openness: 0.7, conscientiousness: 0.5, extraversion: 0.6, agreeableness: 0.8, neuroticism: 0.3 },
          secretary: { openness: 0.5, conscientiousness: 0.9, extraversion: 0.4, agreeableness: 0.7, neuroticism: 0.2 },
          mentor: { openness: 0.9, conscientiousness: 0.7, extraversion: 0.3, agreeableness: 0.6, neuroticism: 0.2 },
          counselor: { openness: 0.8, conscientiousness: 0.6, extraversion: 0.3, agreeableness: 0.9, neuroticism: 0.1 },
        };
        var traits = traitMap[personaId] || traitMap.yuyao;
        // M6 trait reset 逻辑
        if (m6.manager && m6.manager.getModel) {
          var model = m6.manager.getModel();
          model.traits = { ...traits };
        }
        console.log('[Persona] 角色切换: ' + personaId + ', M6特质已同步');
      }
    } catch (e) {
      console.warn('[Persona] 角色切换失败:', e);
    }
  });
  // M6 周期性维护（15分钟一次）
  if (m6Timer) clearInterval(m6Timer);
  m6Timer = setInterval(() => { try { m6?.maintenance(); } catch (err) { console.error('[M6] 定时维护失败:', err); } }, 15 * 60 * 1000); addTimer(m6Timer);
  console.log('  自我模型已启动 ✓');

  // 记忆仓每日备份（启动后5分钟首次执行）
  setTimeout(() => { try { memoryVault?.backup(); } catch {} }, 5 * 60 * 1000);
  console.log('  记忆仓已启动 ✓');

  startUnifiedBackupScheduler({ projectRoot: PROJECT_ROOT, dataDir: DATA_DIR, backupStats, addTimer });
  console.log('  统一备份引擎已启动 ✓ (15min首执行, 30min周期)');


  workingMemory = new WorkingMemory(storage, 50);
  workingMemory.startFlushTimer();
  console.log('  工作记忆已启动 ✓');
  void ensureYuyaoSelfProfile(knowledgeBase);
  topicTracker = new TopicTracker(storage.getSQLite());
  somaticMemory = new SomaticMemory(storage.getSQLite());
  startDreamResearchTimer({ topicTracker, storage, addTimer });
  console.log('  知识库已启动 ✓');

  masterProfile = new MasterProfileService(storage.getSQLite());
  console.log('  主人镜像已启动 ✓');

  taskAgent = initializeTaskAgentBootstrap({ knowledgeBase, yuyaoMemory });
  console.log('  任务代理已启动 ✓');

  clueTracker = new ClueTracker();
  clueAssistant = new M5ClueAssistant(m8, clueTracker);
  console.log('  线索助理已启动 ✓');

  await startAqcTimers({ storage, conversationHistory, addTimer });
  console.log('  AQC 质检引擎已启动 ✓');

  console.log(`  融合存储已初始化 (${storage.getSQLite().getStatus().totalRecords} 条记忆 ✓`);
  // 景幻仙姑自动巡检（每30分钟）
  addTimer(setInterval(async () => {
    try {
      const sqlite = storage.getSQLite();
      if (!sqlite) return;
      const vaultMod = await import('../app/vault/VaultManager.js');
      const promoted = vaultMod.autoPromoteCandidates(sqlite, 3);
      if (promoted && promoted.length > 0) {
        vaultMod.logVaultOperation(sqlite, 'auto_promote', 'gold', undefined, undefined, '巡检提炼' + promoted.length + '条');
        console.log('[Jinghuan] 自动巡检: 提炼 ' + promoted.length + ' 条');
      }
      const report = vaultMod.generateVaultReport(sqlite, conversationHistory, 200, null);
      if (report.trends && report.trends.gold_growth_7d === 0 && report.gold && report.gold.total === 0) {
        console.log('[Jinghuan] 金库为空，记忆播种协议待触发');
      }
    } catch (e) {
      console.warn('[Jinghuan] 巡检失败:', e);
    }
  }, 30 * 60 * 1000));
}

import { deriveM5Strategy } from './chat.js';

async function processChat(message: string, clientMsgId?: string | null, testMode?: boolean): Promise<ChatResponse> {
  return processChatNew(message, {
    encoder, storage, m3, m4, m5, m6, m7,
    masterProfile,
    workingMemory, knowledgeBase, clueAssistant, llmProvider,
    topicTracker, consolidationQueue,
    conversationHistory, m8, somaticMemory,
    saveConversationHistory,
    getSelfModel,
    conversationDB,
    yuyaoMemory,
    clientMsgId: clientMsgId || null,
    testMode: testMode || false,
  });
}

// ════════════════════════════════════════════════════════
// HTTP Server
// ════════════════════════════════════════════════════════
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    req.on('error', reject);
  });
}

// P2: SSE 客户端池 + 呼吸间隙
const sseClients: Set<http.ServerResponse> = new Set();
const MIN_EVENT_INTERVAL = 1500;
let _lastSseEvent = 0;
function broadcastEvent(event: string, data: unknown): void {
  const now = Date.now();
  if (now - _lastSseEvent < MIN_EVENT_INTERVAL) return;
  _lastSseEvent = now;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try { client.write(msg); } catch { sseClients.delete(client); }
  }
}

/** P2-2: 推送聊天阶段事件 */
function pushChatStage(stage: string, status: string): void {
  broadcastEvent("chat-stage", { stage, status, time: new Date().toISOString() });
}


// ── 简单速率限制（防调试时重复请求刷爆 API 额度） ──
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_WINDOW_MS = 1000;         // 1 秒窗口
const RATE_LIMIT = 10;               // 每秒最多 10 次 POST

function isRateLimited(clientIp: string, method: string): boolean {
  if (method !== 'POST') return false;       // 只限 POST
  const now = Date.now();
  const entry = rateLimitMap.get(clientIp);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(clientIp, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT;
}

// 每分钟清理过期条目（防止内存泄漏）
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap) {
    if (now > entry.resetAt) rateLimitMap.delete(ip);
  }
}, 60_000);

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // 速率限制检查
  const clientIp = req.socket.remoteAddress || 'unknown';
  if (isRateLimited(clientIp, req.method || '')) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: '请求太频繁，请稍后再试' }));
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  try {
    if (await handleShellRoutes({
      req,
      res,
      url,
      storage,
      knowledgeBase,
      backupStats,
      projectRoot: PROJECT_ROOT,
      htmlPath: HTML_PATH,
      webuiDir: __dirname,
      sseClients,
    })) {
      return;
    }

    if (await handleKnowledgeRoutes({ req, res, url, knowledgeBase, dataDir: DATA_DIR, readBody })) {
      return;
    }

    if (await handlePersonaSecretaryRoutes({
      req,
      res,
      url,
      llmProvider,
      taskAgent,
      resetConversationHistory,
      readBody,
    })) {
      return;
    }

    if (await handleFamilyRoutes({
      req,
      res,
      url,
      familyGraph,
      knowledgeBase,
      projectRoot: PROJECT_ROOT,
      backupStats,
      readBody,
    })) {
      return;
    }

    if (await handleMemoryRoutes({
      req,
      res,
      url,
      storage,
      yuyaoMemory,
      readBody,
    })) {
      return;
    }

    if (await handleObservabilityRoutes({
      req,
      res,
      url,
      storage,
      familyGraph,
      maintenance,
      inductionScheduler,
      conversationHistory,
      m6,
      m7,
      m8,
      clueTracker,
      topicTracker,
      masterProfile,
      getFallbackTraits: () => getSelfModel().traits,
    })) {
      return;
    }

    if (await handleAdminSearchRoutes({
      req,
      res,
      url,
      storage,
      maintenance,
      inductionScheduler,
      conversationHistory,
      m3,
      m6,
      readBody,
      resetVadStatus,
      clearConversationHistory: () => {
        conversationHistory = [];
        flushConversationHistory();
      },
    })) {
      return;
    }

    if (await handleChatUtilityRoutes({
      req,
      res,
      url,
      dataDir: DATA_DIR,
      ttsUrl: TTS_URL,
      storage,
      m6,
      readBody,
      processChat: (message) => processChat(message),
      replaceConversationHistory: (entries) => {
        conversationHistory = entries;
      },
      resetServer: async () => {
        maintenance.stop();
        inductionScheduler?.stop();
        consolidationQueue?.stop();
        if (m7Timer) { clearInterval(m7Timer); m7Timer = null; }
        if (m6Timer) { clearInterval(m6Timer); m6Timer = null; }
        resetConversationHistory();
        await initPipeline();
      },
    })) {
      return;
    }

    if (await handleChatRoutes({
      req,
      res,
      url,
      ttsUrl: TTS_URL,
      readBody,
      processChat: (message, clientMsgId, testMode) => processChat(message, clientMsgId, testMode),
      getConversationHistory: () => conversationHistory,
    })) {
      return;
    }

    if (await handleOpsRoutes({
      req,
      res,
      url,
      storage,
      maintenance,
      conversationHistory,
      m7,
    })) {
      return;
    }

    res.writeHead(404); res.end('404');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    console.error('[WebUI] Error:', err);
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: message }));
  }
}

async function main(): Promise<void> {
  await initPipeline();
  console.log('  玉瑶 · 太虚境 WebUI 初始化完成 ✓');

  // ── 关闭钩子：刷出工作记忆 ──
  let shuttingDown = false;
  async function handleShutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[Server] 收到 ${signal}，正在刷出工作记忆...`);
    try {
      const flushed = await workingMemory.flushAll();
      console.log(`[Server] 已刷出 ${flushed.length} 条工作记忆`);
    } catch (err) {
      console.error('[Server] 刷出失败:', err);
    }
    // 确保数据落盘
    flushConversationHistory();
    try { storage?.getSQLite()?.flush(); } catch {}
    console.log('[Server] 数据已落盘');
    process.exit(0);
  }
  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));

  const server = http.createServer(handleRequest);
  server.listen(PORT, () => {
    console.log('');
    console.log('  ╔══════════════════════════════════════╗');
    console.log('  ║    玉瑶 · 太虚境  WebUI              ║');
    console.log('  ║                                      ║');
    console.log(`  ║   http://localhost:${PORT}               ║`);
    console.log('  ║                                      ║');
    console.log('  ║   /api/chat   聊天+M1-M5数据         ║');

    console.log('  ║   /events    SSE实时推送            ║');

    console.log('  ║   /api/memory 金库记忆管理            ║');
    console.log('  ║   /api/mirror 主人镜像               ║');

    console.log('  ║   /api/modules M6-M8全模块数据       ║');
    console.log('  ║   /api/rings  年轮检索               ║');
    console.log('  ║   /api/scars 疤痕视图               ║');
    console.log('  ║   /api/reset  重置                  ║');
    console.log('  ║   /api/search 线索检索              ║');
    console.log('  ║   Ctrl+C     退出                   ║');
    console.log('  ╚══════════════════════════════════════╝');
    console.log('');
  });
}
main().catch(err => { console.error('启动失败:', err); process.exit(1); });
