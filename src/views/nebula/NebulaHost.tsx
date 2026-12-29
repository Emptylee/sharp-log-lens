// 星云导航器入口（T301 / T305 / FR-016、FR-017 / AC-8.2、AC-8.5）
// 职责：WebGL 能力探测、按需懒加载 three.js、未加载态、不可用时回退 2D 面板。
import { useEffect, useRef, useState } from 'react';
import type { HeatmapData } from '../../data/aggregate';
import { useFilterStore } from '../../store/filterStore';
import type { NebulaHandle, NebulaMode, NebulaPreset } from './nebula';

const PRESETS: { key: NebulaPreset; label: string }[] = [
  { key: 'time', label: '时间视角' },
  { key: 'service', label: '服务视角' },
  { key: 'severity', label: '严重度视角' },
  { key: 'reset', label: '重置' },
];

// 交互模式互斥：旋转交给 OrbitControls，框选由场景自己接管指针（AC-8.4）
const MODES: { key: NebulaMode; label: string }[] = [
  { key: 'orbit', label: '旋转' },
  { key: 'box', label: '框选' },
];

// WebGL 能力在会话内不变，探测一次即可（plan §7）
let webglSupport: boolean | null = null;

function supportsWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    const canvas = document.createElement('canvas');
    webglSupport = Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}

// 守门人：无 WebGL 时只给说明，不加载 three，保持 2D 面板可用且页面不报错（AC-8.5 / C-07）
export function NebulaHost({ heatmap }: { heatmap: HeatmapData }) {
  if (!supportsWebGL()) {
    return (
      <section className="panel">
        <h2 className="panel-title">星云导航器</h2>
        <p className="panel-hint">当前环境不支持 WebGL，已回退到 2D 诊断面板，功能不受影响。</p>
      </section>
    );
  }
  return <NebulaPanel heatmap={heatmap} />;
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

function NebulaPanel({ heatmap }: { heatmap: HeatmapData }) {
  const setService = useFilterStore((s) => s.setService);
  const setTimeRange = useFilterStore((s) => s.setTimeRange);
  const [state, setState] = useState<LoadState>('idle');
  const [mode, setMode] = useState<NebulaMode>('orbit');
  const [fullscreen, setFullscreen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<NebulaHandle | null>(null);
  const heatmapRef = useRef(heatmap);
  heatmapRef.current = heatmap;

  // 点击才加载：`import('./nebula')` 命中独立 chunk，不进首屏主包（FR-016 / AC-8.2）
  async function load(): Promise<void> {
    if (state === 'loading' || state === 'ready') return;
    setState('loading');
    try {
      const stage = stageRef.current;
      if (!stage) {
        setState('idle');
        return;
      }
      const { createNebula } = await import('./nebula');
      const handle = createNebula(stage, (pick) => {
        // 写回全局过滤状态：星云不持有自己的过滤副本（FR-014 / AC-8.4）
        setService(pick.service);
        setTimeRange(pick.from, pick.to);
      });
      handle.setData(heatmapRef.current);
      handle.setPreset('reset');
      handleRef.current = handle;
      setState('ready');
    } catch {
      setState('error');
    }
  }

  // 过滤条件变化 → 只更新点云数据，不重建场景
  useEffect(() => {
    if (state === 'ready') handleRef.current?.setData(heatmap);
  }, [heatmap, state]);

  // 模式切换 → 同步给场景（旋转/框选互斥）
  useEffect(() => {
    if (state === 'ready') handleRef.current?.setMode(mode);
  }, [mode, state]);

  // 覆盖式全屏：不依赖浏览器 Fullscreen API（IDE 内嵌预览里会被拒），Esc 退出
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  // 卸载时释放 WebGL 资源
  useEffect(
    () => () => {
      handleRef.current?.dispose();
      handleRef.current = null;
    },
    [],
  );

  return (
    <section className={`panel nebula-panel${fullscreen ? ' is-fullscreen' : ''}`}>
      <div className="panel-head">
        <h2 className="panel-title">星云导航器</h2>
        {state === 'ready' ? (
          <button type="button" className="nebula-icon-button" onClick={() => setFullscreen((value) => !value)}>
            {fullscreen ? '退出全屏 (Esc)' : '全屏'}
          </button>
        ) : null}
      </div>

      {state === 'ready' ? (
        <div className="nebula-toolbar">
          <div className="nebula-group" role="group" aria-label="交互模式">
            {MODES.map((item) => (
              <button
                key={item.key}
                type="button"
                className={mode === item.key ? 'is-active' : undefined}
                aria-pressed={mode === item.key}
                onClick={() => setMode(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="nebula-presets">
            {PRESETS.map((preset) => (
              <button key={preset.key} type="button" onClick={() => handleRef.current?.setPreset(preset.key)}>
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="nebula-stage" data-mode={mode} ref={stageRef}>
        {state === 'ready' ? null : (
          <div className="nebula-cover">
            {state === 'error' ? (
              <p className="panel-hint">星云加载失败，请继续使用 2D 诊断面板。</p>
            ) : (
              <>
                <button type="button" onClick={() => void load()} disabled={state === 'loading'}>
                  {state === 'loading' ? '星云加载中…' : '加载星云导航器'}
                </button>
                <p className="panel-hint">按需下载 3D 组件，不影响首屏体积</p>
              </>
            )}
          </div>
        )}
      </div>

      {state === 'ready' ? (
        <p className="nebula-legend">
          <span>X 时间</span>
          <span>Y 严重度（错误率）</span>
          <span>Z 服务</span>
          <span>点越大 ＝ 日志量越多</span>
        </p>
      ) : null}

      <p className="panel-hint">
        {state === 'ready'
          ? heatmap.cells.length === 0
            ? '当前过滤条件下无日志'
            : mode === 'orbit'
              ? '左键拖拽旋转，滚轮缩放；悬停点位看详情，切到「框选」可点选服务或刷选时间'
              : '单击点选「服务 + 时间」，左键拖拽框选，滚轮仍可缩放；悬停点位看详情'
          : '点云为「服务 × 时间桶」聚合，不是单条日志'}
      </p>
    </section>
  );
}
