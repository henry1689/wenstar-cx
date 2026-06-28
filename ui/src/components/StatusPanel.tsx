/**
 * StatusPanel — 玉瑶 · 心智流 (MindStream)
 *
 * 不是监控面板，是她灵魂的窗户。
 * 四个模块：情绪脉搏 → 心智雷达 → 记忆深海 → 工作记忆流
 */
import { useEffect, useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { useNeuralStore } from '../store/neuralStore';
import { useThoughtStore } from '../store/thoughtStore';
import { useChatStore } from '../store/chatStore';
import { fetchHealth } from '../services/chatService';
import type { ChatM3Dimension } from '../types/chat';
import {
  detectNeuralRuntimeProfile,
  getBackgroundModeLabel,
  getRuntimeTierLabel,
} from '../utils/neuralRuntimeProfile';
import EmotionalPulse from './EmotionalPulse';
import CognitiveRadar from './CognitiveRadar';
import MemoryOcean from './MemoryOcean';
import WorkingMemoryTicker from './WorkingMemoryTicker';

function getRuntimeOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

export default function StatusPanel() {
  const fps = useNeuralStore((s) => s.fps);
  const isLoading = useNeuralStore((s) => s.isLoading);
  const backendHealth = useNeuralStore((s) => s.backendHealth);
  const backgroundMode = useNeuralStore((s) => s.backgroundMode);
  const emotionalFlash = useChatStore((s) => s.emotionalFlash);
  const setBackendHealth = useNeuralStore((s) => s.setBackendHealth);

  const latestThoughts = useThoughtStore((s) => s.latestModules);

  /** 从 M3 数据中提取当前愉悦度和唤醒度 */
  const [pleasure, setPleasure] = useState(0);
  const [arousal, setArousal] = useState(0);
  const [perception, setPerception] = useState<Record<string, number>>({});
  const [runtimeTier] = useState(() => detectNeuralRuntimeProfile().tier);
  const runtimeOrigin = getRuntimeOrigin();

  // 从思维流数据更新情绪指标
  const updateEmotion = useCallback(() => {
    const m3 = latestThoughts.m3;
    if (m3?.quadrant1) {
      const p = m3.quadrant1.find((dimension) => dimension.key === 'pleasure');
      const a = m3.quadrant1.find((dimension) => dimension.key === 'arousal');
      if (p) setPleasure(p.value);
      if (a) setArousal(a.value);

      // 收集所有维度用于雷达图
      const all: Record<string, number> = {};
      for (const quadrant of ['quadrant1', 'quadrant2', 'quadrant3', 'quadrant4'] as const) {
        for (const dimension of (m3[quadrant] ?? []) as ChatM3Dimension[]) {
          all[dimension.key] = dimension.value;
        }
      }
      setPerception((prev) => ({ ...prev, ...all }));
    }
  }, [latestThoughts]);

  useEffect(() => {
    updateEmotion();
  }, [updateEmotion]);

  // 心跳轮询后端健康
  useEffect(() => {
    const poll = async () => {
      try {
        const h = await fetchHealth();
        setBackendHealth(h);
      } catch {
        setBackendHealth({
          status: 'error',
          connected: false,
          lastCheck: Date.now(),
          storageRecords: 0,
          maintenance: { compaction: null, gc: null },
        });
      }
    };
    poll();
    const timer = setInterval(poll, 15_000);
    return () => clearInterval(timer);
  }, [setBackendHealth]);

  const healthStatus = backendHealth?.status ?? (backendHealth?.connected === false ? 'error' : 'ok');
  const isHealthy = healthStatus === 'ok' || healthStatus === 'running';
  const isDegraded = healthStatus === 'degraded';
  const decay = backendHealth?.memory?.decay;
  const landmarks = backendHealth?.memory?.landmarks ?? 0;
  const totalRecords = backendHealth?.storage?.totalRecords ?? backendHealth?.storageRecords ?? 0;
  const conversationCount = typeof backendHealth?.conversations === 'number'
    ? backendHealth.conversations
    : backendHealth?.conversations?.total ?? 0;
  const selfModelHealth = backendHealth?.self_model;
  const selfModelStatus = selfModelHealth?.status ?? 'unknown';
  const hasSelfModelAttention = selfModelStatus === 'attention';
  const bionicStatus = backendHealth?.dependencies?.bionic?.status;

  function fmtTime(ts?: string | null): string {
    if (!ts) return '暂无';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '暂无';
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }

  const container = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { staggerChildren: 0.15 } },
  };

  const itemAnim = {
    hidden: { opacity: 0, y: 15 },
    show: { opacity: 1, y: 0 },
  };

  return (
    <motion.div
      className="panel status-panel mindstream"
      variants={container}
      initial="hidden"
      animate="show"
    >
      {/* ── 顶部：状态标题 ── */}
      <motion.div className="mindstream-header" variants={itemAnim}>
        <div className="ms-title">
          <span className="ms-avatar">💠</span>
          <div>
            <div className="ms-name">玉瑶</div>
            <div className="ms-subtitle">
              <span
                className="ms-status-dot"
                style={{ background: isHealthy ? '#00ff88' : isDegraded ? '#ffb020' : '#ff4444' }}
              />
              {isHealthy ? '心智活跃' : isDegraded ? '降级运行' : '离线'}
            </div>
          </div>
        </div>
        <div className="ms-fps">{isLoading ? '--' : fps}<span className="ms-fps-unit">FPS</span></div>
      </motion.div>

      {/* ── 手机网络访问提示 ── */}
      <motion.div className="network-hint" variants={itemAnim}>
        📱 当前入口：<a href={runtimeOrigin} target="_blank" rel="noopener">{runtimeOrigin || '当前页面'}</a>
        <div className="network-hint-sub">📞电话模式→键盘🎤说话→5秒自动发送</div>
        <div className="network-hint-sub">📶 后端状态：{healthStatus}{bionicStatus ? ` · bionic=${bionicStatus}` : ''}</div>
      </motion.div>

      {/* ── ① 情绪脉搏 ── */}
      <motion.div variants={itemAnim}>
        <EmotionalPulse
          pleasure={pleasure}
          arousal={arousal}
          active={isHealthy}
        />
      </motion.div>

      <div className="divider" />

      {/* ── ② 心智雷达 ── */}
      <motion.div variants={itemAnim}>
        <CognitiveRadar perception={perception} />
      </motion.div>

      <div className="divider" />

      {/* ── ③ 记忆深海 ── */}
      <motion.div variants={itemAnim}>
        <MemoryOcean
          decayStats={decay ? {
            avgStrength: decay.avgStrength ?? 0,
            strongCount: decay.strongCount ?? 0,
            weakCount: decay.weakCount ?? 0,
          } : undefined}
          landmarkCount={landmarks}
          totalRecords={totalRecords}
          flash={emotionalFlash}
        />
      </motion.div>

      <div className="divider" />

      {/* ── ③.5 自我模型治理 ── */}
      <motion.div className="self-model-governance" variants={itemAnim}>
        <div className="governance-header">
          <div className="pulse-label">
            <span
              className="pulse-dot"
              style={{ background: hasSelfModelAttention ? '#ff9f43' : '#00ff88' }}
            />
            自我模型治理
          </div>
          <div className={`governance-badge ${hasSelfModelAttention ? 'attention' : 'stable'}`}>
            {hasSelfModelAttention ? '需留意' : '稳定'}
          </div>
        </div>
        <div className="governance-grid">
          <div className="governance-cell">
            <span className="governance-label">偏好</span>
            <span className="governance-value">{selfModelHealth?.preferenceCount ?? 0}</span>
          </div>
          <div className="governance-cell">
            <span className="governance-label">隔离</span>
            <span className={`governance-value ${hasSelfModelAttention ? 'warning' : ''}`}>
              {selfModelHealth?.quarantinedPreferenceCount ?? 0}
            </span>
          </div>
          <div className="governance-cell">
            <span className="governance-label">审计</span>
            <span className="governance-value">{selfModelHealth?.mutationAuditCount ?? 0}</span>
          </div>
          <div className="governance-cell">
            <span className="governance-label">快照</span>
            <span className="governance-value">{selfModelHealth?.rollbackSnapshotCount ?? 0}</span>
          </div>
        </div>
        <div className="governance-meta">
          最近变更：{fmtTime(selfModelHealth?.latestMutation)}
        </div>
      </motion.div>

      <div className="divider" />

      {/* ── 连接状态（极简指标行） ── */}
      <motion.div className="ms-metrics" variants={itemAnim}>
        <span style={{ color: '#888' }}>
          {totalRecords} 记忆 · {conversationCount} 对话
        </span>
        <span style={{ color: isHealthy ? '#00ff88' : isDegraded ? '#ffb020' : '#ff4444', fontSize: 10 }}>
          {isHealthy ? '● 在线' : isDegraded ? '● 降级' : '● 离线'}
        </span>
      </motion.div>

      <motion.div className="ms-metrics" variants={itemAnim}>
        <span style={{ color: '#6f7c89', fontSize: 10 }}>
          背景 {getBackgroundModeLabel(backgroundMode)} · 档位 {getRuntimeTierLabel(runtimeTier)}
        </span>
        <span style={{ color: '#6f7c89', fontSize: 10 }}>
          {backgroundMode === 'lightweight' ? 'CSS' : 'Auto/R3F'}
        </span>
      </motion.div>

      <div className="divider" />

      {/* ── ④ 工作记忆流 ── */}
      <motion.div variants={itemAnim}>
        <WorkingMemoryTicker active={isHealthy} />
      </motion.div>
    </motion.div>
  );
}
