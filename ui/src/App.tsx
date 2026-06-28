/**
 * App — 文曲星 CX · 全息交互终端
 *
 * 非对称布局：左侧灵魂控制台(25%) + 右侧沉浸交互区(75%)
 * 背景 #050505，邻近色切割：青碧(左侧) + 冰银(右侧) + 暖金(Logo)
 */
import { Suspense, lazy, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useState } from 'react';
import StatusPanel from './components/StatusPanel';
import ThoughtStream from './components/ThoughtStream';
import ChatPanel from './components/ChatPanel';
import SettingsDock from './components/SettingsDock';
import { refreshNeuralData } from './services/neuralDataService';
import { useNeuralStore } from './store/neuralStore';
import { useChatStore } from './store/chatStore';
import { fetchSomaticState } from './services/somaticService';
import {
  detectNeuralRuntimeProfile,
  type NeuralRuntimeProfile,
} from './utils/neuralRuntimeProfile';
import './App.css';

const ENABLE_NEURAL_3D_BUILD = import.meta.env.VITE_ENABLE_NEURAL_3D !== 'false';
const DisabledNeuralCore = () => null;
const NeuralCore = ENABLE_NEURAL_3D_BUILD
  ? lazy(() => import('./components/NeuralCore'))
  : DisabledNeuralCore;
const KnowledgeBase = lazy(() => import('./components/KnowledgeBase'));

type IdleWindow = Window & {
  requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export default function App() {
  const setMousePosition = useNeuralStore((s) => s.setMousePosition);
  const setMouseInView = useNeuralStore((s) => s.setMouseInView);
  const backgroundMode = useNeuralStore((s) => s.backgroundMode);
  const fps = useNeuralStore((s) => s.fps);
  const emotionalFlash = useChatStore((s) => s.emotionalFlash);
  const [runtimeProfile] = useState<NeuralRuntimeProfile>(() => detectNeuralRuntimeProfile());
  const [loadNeuralCore, setLoadNeuralCore] = useState(false);
  const [loadKnowledgeBase, setLoadKnowledgeBase] = useState(false);
  const [hasPreparedNeuralData, setHasPreparedNeuralData] = useState(false);
  const [performanceFallbackLocked, setPerformanceFallbackLocked] = useState(false);

  const allowInteractiveNeuralCore =
    ENABLE_NEURAL_3D_BUILD &&
    !performanceFallbackLocked &&
    (backgroundMode === 'interactive' || (backgroundMode === 'auto' && runtimeProfile.tier !== 'low'));
  const shouldRenderFallbackBackground = !allowInteractiveNeuralCore || !loadNeuralCore;

  const isNeuralCoreEligible = () => allowInteractiveNeuralCore;

  const activateNeuralCore = () => {
    if (loadNeuralCore || !isNeuralCoreEligible()) {
      return false;
    }

    if (!hasPreparedNeuralData) {
      void refreshNeuralData(runtimeProfile);
      setHasPreparedNeuralData(true);
    }

    setLoadNeuralCore(true);
    return true;
  };

  useEffect(() => {
    const idleWindow = window as IdleWindow;

    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let idleHandle: number | null = null;

    const scheduleKnowledgeBase = () => {
      setLoadKnowledgeBase(true);
    };

    if (typeof idleWindow.requestIdleCallback === 'function') {
      idleHandle = idleWindow.requestIdleCallback(scheduleKnowledgeBase, { timeout: 1500 });
    } else {
      fallbackTimer = setTimeout(scheduleKnowledgeBase, 900);
    }

    return () => {
      if (idleHandle !== null && typeof idleWindow.cancelIdleCallback === 'function') {
        idleWindow.cancelIdleCallback(idleHandle);
      }
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, []);

  useEffect(() => {
    if (!loadNeuralCore && isNeuralCoreEligible()) {
      activateNeuralCore();
    }
  }, [loadNeuralCore, backgroundMode, runtimeProfile.tier, performanceFallbackLocked]);

  useEffect(() => {
    if (backgroundMode !== 'auto') {
      setPerformanceFallbackLocked(false);
      return;
    }

    if (!loadNeuralCore || runtimeProfile.tier === 'low' || fps === 0 || fps >= 18) {
      return;
    }

    const timer = window.setTimeout(() => {
      setPerformanceFallbackLocked(true);
      setLoadNeuralCore(false);
      setMouseInView(false);
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [backgroundMode, fps, loadNeuralCore, runtimeProfile.tier, setMouseInView]);

  useEffect(() => {
    if (backgroundMode !== 'lightweight') {
      return;
    }

    setLoadNeuralCore(false);
    setMouseInView(false);
  }, [backgroundMode, setMouseInView]);

  // 躯体记忆轮询（每 5 秒更新粒子强度）
  const setSomaticIntensity = useNeuralStore((s) => s.setSomaticIntensity);
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const state = await fetchSomaticState();
        setSomaticIntensity(state.intensity);
      } catch {}
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const handleMouseMove = (e: React.MouseEvent) => {
    const shouldTrackPointer = loadNeuralCore || activateNeuralCore();
    if (!shouldTrackPointer) {
      return;
    }

    setMouseInView(true);
    setMousePosition(e.clientX, e.clientY);
  };

  return (
    <div
      className="app-root"
      onMouseMove={handleMouseMove}
      onClick={activateNeuralCore}
      onTouchStart={activateNeuralCore}
      onMouseEnter={() => {
        if (loadNeuralCore) {
          setMouseInView(true);
        }
      }}
      onMouseLeave={() => {
        if (loadNeuralCore) {
          setMouseInView(false);
        }
      }}
    >
      {/* ===== 3D 全屏背景 ===== */}
      <div className={`canvas-layer${shouldRenderFallbackBackground ? ' canvas-layer-fallback' : ''}`}>
        {shouldRenderFallbackBackground && (
          <>
            <div className="fallback-orbit fallback-orbit-a" />
            <div className="fallback-orbit fallback-orbit-b" />
            <div className="fallback-grid" />
            <div className="fallback-glow fallback-glow-left" />
            <div className="fallback-glow fallback-glow-right" />
          </>
        )}
        {loadNeuralCore && (
          <Suspense fallback={null}>
            <NeuralCore />
          </Suspense>
        )}
      </div>

      {/* ===== 左区：灵魂控制台 (25%) ===== */}
      <motion.aside
        className={`console-left${emotionalFlash ? ' emotional-warm' : ''}`}
        initial={{ opacity: 0, x: -30 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.2, duration: 0.6 }}
      >
        {/* 顶部：Logo */}
        <div className="console-logo">
          <span className="logo-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#F5D76E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2l1.5 6.5L20 10l-6.5 1.5L12 18l-1.5-6.5L4 10l6.5-1.5z" fill="rgba(245,215,110,0.15)" />
              <path d="M12 8v8" strokeWidth="1" opacity="0.4" />
              <path d="M8 12h8" strokeWidth="1" opacity="0.4" />
            </svg>
          </span>
          <h1 className="logo-text">
            <span className="logo-cn">文曲星 CX</span>
            <span className="logo-en">.WenStar-CX</span>
          </h1>
        </div>

        {/* 中部：心智流 */}
        <div className="console-main">
          <StatusPanel />
        </div>

        {/* 底部：设置舱 */}
        <SettingsDock />
      </motion.aside>

      {/* ===== 右区：沉浸交互区 (75%) ===== */}
      <div className="zone-right">
        {/* 上半：思维流 */}
        <motion.div
          className="zone-thoughts"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 0.6 }}
        >
          <ThoughtStream />
        </motion.div>

        {/* 下半：对话窗口 */}
        <motion.div
          className="zone-chat"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5, duration: 0.6 }}
        >
          <ChatPanel inline />
        </motion.div>
      </div>

      {/* 知识库浮层 */}
      {loadKnowledgeBase && (
        <Suspense fallback={null}>
          <KnowledgeBase />
        </Suspense>
      )}

      {/* 中心水印 */}
      <div className="center-hint">
        <span>
          {!ENABLE_NEURAL_3D_BUILD
            ? '当前为轻量构建，已禁用 3D 背景'
            : backgroundMode === 'lightweight' || !allowInteractiveNeuralCore
            ? performanceFallbackLocked
              ? '性能保护已切换到轻量星图背景'
              : '当前设备使用轻量星图背景'
            : loadNeuralCore
              ? '移动鼠标与神经节点交互'
              : '移动鼠标或轻触屏幕激活神经背景'}
        </span>
      </div>
    </div>
  );
}
