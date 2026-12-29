// benchmark 入口页（T402，仅开发用）
//
// 只在 `npm run dev` 下访问，被 bench.html 引用；生产构建只打包 index.html，
// 因此本文件与 harness.ts 都不会进入主包（不影响 T405 的主包体积）。
//
// 用法：npm run dev → 打开 http://localhost:5173/bench.html → 选择 fixture → 运行 benchmark。
import { StrictMode, useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useDatasetStore } from '../store/datasetStore';
import { useViewData } from '../data/view-model';
import { LogList } from '../views/LogList';
import {
  benchFilters,
  benchParse,
  benchScroll,
  buildFilterCases,
  formatBytes,
  formatReport,
  type BenchReport,
} from './harness';
import '../styles/app.css';

const FIXTURES = [
  { name: 'sample-10k.ndjson', label: 'NDJSON 10k 行（1 MB）' },
  { name: 'sample-100k.ndjson', label: 'NDJSON 100k 行（10 MB）' },
  { name: 'sample-1m.ndjson', label: 'NDJSON 1M 行（104 MB）' },
  { name: 'sample-100k.csv', label: 'CSV 100k 行（7 MB）' },
];

/** 过滤响应采样次数（取最快一次作为稳态耗时） */
const FILTER_ITERATIONS = 5;
/** 滚动采样时长 */
const SCROLL_DURATION_MS = 3000;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function BenchPage() {
  const [fixture, setFixture] = useState(FIXTURES[2].name);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('选择 fixture 后点「运行 benchmark」');
  const [report, setReport] = useState('');
  const runningRef = useRef(false);

  const view = useViewData();

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setReport('');

    try {
      setStatus(`下载 fixture ${fixture} …`);
      const response = await fetch(`/fixtures/${fixture}`);
      if (!response.ok) throw new Error(`拉取 fixture 失败：HTTP ${response.status}`);
      const blob = await response.blob();
      const file = new File([blob], fixture);

      setStatus('解析中（1/3）…');
      const parsed = await benchParse(file, (progress) => {
        const percent = Math.round((progress.bytesRead / progress.totalBytes) * 100);
        setStatus(`解析中（1/3）${percent}% · ${progress.rows.toLocaleString()} 行`);
      });

      // 直接把解析结果放进数据集仓库，避免为渲染再解析一遍 104MB
      useDatasetStore.setState({
        fileName: fixture,
        fileSize: file.size,
        status: 'ready',
        store: parsed.store,
        elapsedMs: parsed.result.elapsedMs,
        progress: { bytesRead: file.size, totalBytes: file.size, rows: parsed.store.count },
        error: null,
      });

      // 等列表挂载后再测过滤与滚动
      await nextFrame();
      await nextFrame();
      const viewport = document.querySelector<HTMLElement>('.log-viewport');
      if (!viewport) throw new Error('找不到 .log-viewport，日志列表未挂载');

      setStatus('过滤响应（2/3）…');
      const filters = benchFilters(parsed.store, buildFilterCases(parsed.store), FILTER_ITERATIONS);

      setStatus('滚动帧率（3/3）…');
      const scroll = await benchScroll(viewport, { durationMs: SCROLL_DURATION_MS });

      const full: BenchReport = {
        generatedAt: new Date().toISOString(),
        fixture: { name: fixture, bytes: file.size },
        userAgent: navigator.userAgent,
        parse: parsed.result,
        filterIterations: FILTER_ITERATIONS,
        filters,
        scroll,
      };
      setReport(formatReport(full));
      setStatus(`完成 · ${formatBytes(file.size)}`);
    } catch (error) {
      setStatus(`失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [fixture]);

  return (
    <div className="app">
      <header className="toolbar">
        <strong>sharp-log-lens · benchmark</strong>
        <select value={fixture} onChange={(event) => setFixture(event.target.value)} disabled={running}>
          {FIXTURES.map((item) => (
            <option key={item.name} value={item.name}>
              {item.label}
            </option>
          ))}
        </select>
        <button type="button" className="primary" onClick={run} disabled={running}>
          {running ? '运行中…' : '运行 benchmark'}
        </button>
        <span className="toolbar-stat">{status}</span>
        {report ? (
          <button type="button" onClick={() => void navigator.clipboard.writeText(report)}>
            复制报告
          </button>
        ) : null}
      </header>

      <div className="workspace">
        <aside className="diagnostics">
          <pre
            style={{
              margin: 0,
              padding: '12px',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: '12px',
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap',
              color: '#cfd6e4',
            }}
          >
            {report || '（尚未运行）'}
          </pre>
        </aside>
        <main className="log-area">
          <LogList view={view} />
        </main>
      </div>
    </div>
  );
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('找不到 #root 挂载点');

createRoot(rootEl).render(
  <StrictMode>
    <BenchPage />
  </StrictMode>,
);
