// 顶部工具栏（AC-1.1 / AC-1.5）：文件选择、解析进度、取消
// 基础统计（T203 / FR-009）：总行数 / 命中行数 / 错误率 / 时间跨度 + 未解析、无时间戳、未知级别计数
import { useRef } from 'react';
import { useDatasetStore } from '../store/datasetStore';
import type { ViewData } from '../data/view-model';
import { formatTime } from './format';

/** spec §7：超过该体积给出「可能较慢」提示，但仍尝试解析 */
const LARGE_FILE_BYTES = 200 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function Toolbar({ view }: { view: ViewData | null }) {
  const inputRef = useRef<HTMLInputElement>(null);

  const fileName = useDatasetStore((s) => s.fileName);
  const fileSize = useDatasetStore((s) => s.fileSize);
  const status = useDatasetStore((s) => s.status);
  const progress = useDatasetStore((s) => s.progress);
  const store = useDatasetStore((s) => s.store);
  const elapsedMs = useDatasetStore((s) => s.elapsedMs);
  const error = useDatasetStore((s) => s.error);
  const load = useDatasetStore((s) => s.load);
  const cancel = useDatasetStore((s) => s.cancel);

  const percent =
    progress && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.bytesRead / progress.totalBytes) * 100))
      : 0;

  return (
    <header className="toolbar">
      <button type="button" className="primary" onClick={() => inputRef.current?.click()}>
        打开日志文件
      </button>
      <input
        ref={inputRef}
        type="file"
        className="hidden-input"
        accept=".ndjson,.json,.csv,.log,.txt"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // 清空 value，保证连续选择同一个文件也能触发 change
          event.target.value = '';
          if (file) load(file);
        }}
      />

      {fileName ? (
        <span className="toolbar-file">
          {fileName} · {formatBytes(fileSize)}
        </span>
      ) : (
        <span className="toolbar-hint">或把文件拖到页面任意位置</span>
      )}

      {status === 'parsing' && progress ? (
        <>
          <span className="progress-track" aria-hidden>
            <span className="progress-bar" style={{ width: `${percent}%` }} />
          </span>
          <span className="toolbar-stat">
            解析中 {percent}% · {progress.rows.toLocaleString()} 行
          </span>
          <button type="button" onClick={cancel}>
            取消
          </button>
        </>
      ) : null}

      {store ? (
        <span className="toolbar-stat">
          共 {store.count.toLocaleString()} 行 · {store.serviceNames.length} 个服务 · 耗时{' '}
          {(elapsedMs / 1000).toFixed(2)}s
          {store.timeRange
            ? ` · 跨度 ${formatTime(store.timeRange.min)} ~ ${formatTime(store.timeRange.max)}`
            : ''}
          {store.unparsedCount > 0 ? ` · 未解析 ${store.unparsedCount.toLocaleString()}` : ''}
          {store.noTimestampCount > 0 ? ` · 无时间戳 ${store.noTimestampCount.toLocaleString()}` : ''}
          {store.unknownLevelCount > 0 ? ` · 未知级别 ${store.unknownLevelCount.toLocaleString()}` : ''}
        </span>
      ) : null}

      {view ? (
        <span className="toolbar-stat toolbar-stat-strong">
          命中 {view.stats.hitCount.toLocaleString()} 行 · 错误 {(view.stats.errorRate * 100).toFixed(2)}%
          （{view.stats.errorCount.toLocaleString()} 条）
        </span>
      ) : null}

      {status === 'error' && error ? <span className="toolbar-error">解析失败：{error}</span> : null}

      {fileSize > LARGE_FILE_BYTES ? (
        <span className="toolbar-warning">文件较大（{formatBytes(fileSize)}），解析可能较慢，可随时取消</span>
      ) : null}
    </header>
  );
}
