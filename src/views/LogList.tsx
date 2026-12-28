// 虚拟日志列表（FR-004 / AC-2.1 / AC-2.2）
// 固定行高 + 绝对定位窗口渲染：DOM 中 .log-row 节点数恒定，不随总行数增长。
import { useEffect, useRef, useState } from 'react';
import { decodeMessage, LEVEL_LABELS, type ColumnStore } from '../data/columnar';
import { useDatasetStore } from '../store/datasetStore';
import { EmptyState } from './EmptyState';

const ROW_HEIGHT = 24;
/** 视口上下各多渲染的缓冲行数 */
const OVERSCAN = 12;

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

function formatTime(ts: number): string {
  if (Number.isNaN(ts)) return '—';
  const d = new Date(ts);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

export function LogList() {
  const status = useDatasetStore((s) => s.status);
  const store = useDatasetStore((s) => s.store);
  const error = useDatasetStore((s) => s.error);

  if (status === 'error') {
    return <EmptyState title="解析失败" hint={error ?? undefined} />;
  }
  if (status === 'parsing') {
    return <EmptyState title="正在解析…" hint="解析在 Web Worker 中进行，页面保持可交互" />;
  }
  if (status === 'cancelled') {
    return <EmptyState title="解析已取消" hint="重新选择文件即可继续" />;
  }
  if (!store) {
    return (
      <EmptyState
        title="尚未打开日志文件"
        hint="点击「打开日志文件」，或把 NDJSON / CSV 文件拖到页面任意位置"
      />
    );
  }
  if (store.count === 0) {
    return <EmptyState title="无日志" hint="文件中没有可解析的日志行" />;
  }

  return <VirtualList store={store} />;
}

function VirtualList({ store }: { store: ColumnStore }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight);
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 换文件后回到顶部，避免沿用上一个文件的滚动位置
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
  }, [store]);

  const total = store.count;
  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

  const rows = [];
  for (let i = start; i < end; i++) {
    const level = store.levels[i];
    const service = store.serviceNames[store.serviceIds[i]];
    rows.push(
      <div key={i} className="log-row" style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}>
        <span className="log-time">{formatTime(store.timestamps[i])}</span>
        <span className={`log-level log-level-${level}`}>{LEVEL_LABELS[level]}</span>
        <span className="log-service" title={service}>
          {service}
        </span>
        <span className="log-message">{decodeMessage(store, i)}</span>
      </div>,
    );
  }

  return (
    <div className="log-list">
      <div className="log-header">
        <span>时间</span>
        <span>级别</span>
        <span>服务</span>
        <span>消息</span>
      </div>
      <div
        ref={viewportRef}
        className="log-viewport"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="log-canvas" style={{ height: total * ROW_HEIGHT }}>
          {rows}
        </div>
      </div>
    </div>
  );
}
