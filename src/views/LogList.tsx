// 虚拟日志列表（FR-004 / AC-2.1 / AC-2.2 + T209 / AC-7.1）
// 固定行高 + 绝对定位窗口渲染：DOM 中 .log-row 节点数恒定，不随总行数增长。
// 列表只显示命中行，但保持原始序（hits.indices 已是升序）。
import { useEffect, useRef, useState } from 'react';
import { decodeMessage, LEVEL_LABELS, type ColumnStore } from '../data/columnar';
import { bucketIndex, type BucketLayout } from '../data/aggregate';
import type { HitResult } from '../data/filter';
import type { ViewData } from '../data/view-model';
import { useDatasetStore } from '../store/datasetStore';
import { useSelectionStore } from '../store/selectionStore';
import { EmptyState } from './EmptyState';
import { formatTime } from './format';

const ROW_HEIGHT = 24;
/** 视口上下各多渲染的缓冲行数 */
const OVERSCAN = 12;

export function LogList({ view }: { view: ViewData | null }) {
  const status = useDatasetStore((s) => s.status);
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
  if (!view) {
    return (
      <EmptyState
        title="尚未打开日志文件"
        hint="点击「打开日志文件」，或把 NDJSON / CSV 文件拖到页面任意位置"
      />
    );
  }
  if (view.store.count === 0) {
    return <EmptyState title="无日志" hint="文件中没有可解析的日志行" />;
  }
  if (view.stats.hitCount === 0) {
    return <EmptyState title="当前过滤条件下无匹配日志" hint="放宽或「重置全部」过滤条件试试" />;
  }

  return <VirtualList store={view.store} hits={view.hits} layout={view.layout} />;
}

function VirtualList({
  store,
  hits,
  layout,
}: {
  store: ColumnStore;
  hits: HitResult;
  layout: BucketLayout;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const selection = useSelectionStore((s) => s.selection);
  const select = useSelectionStore((s) => s.select);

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

  const total = hits.hitCount;
  // 过滤后总高变矮时，浏览器会收缩滚动范围，这里同步夹紧，避免算出空窗口
  const maxScroll = Math.max(0, total * ROW_HEIGHT - viewportHeight);
  const effectiveScrollTop = Math.min(scrollTop, maxScroll);
  const start = Math.max(0, Math.floor(effectiveScrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((effectiveScrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

  const rows = [];
  for (let i = start; i < end; i++) {
    const rowIndex = hits.indices[i];
    const level = store.levels[rowIndex];
    const service = store.serviceNames[store.serviceIds[rowIndex]];
    const isSelected = selection?.rowIndex === rowIndex;
    rows.push(
      <div
        key={i}
        className={`log-row${isSelected ? ' is-selected' : ''}`}
        style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}
        onClick={() =>
          select({ rowIndex, bucket: bucketIndex(store.timestamps[rowIndex], layout), service })
        }
      >
        <span className="log-time">{formatTime(store.timestamps[rowIndex])}</span>
        <span className={`log-level log-level-${level}`}>{LEVEL_LABELS[level]}</span>
        <span className="log-service" title={service}>
          {service}
        </span>
        <span className="log-message">{decodeMessage(store, rowIndex)}</span>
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
