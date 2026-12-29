// 浏览器内 benchmark harness（T402 / FR-019 / AC-9.2）
//
// 量三类指标，且全部走与 UI 相同的代码路径，避免「测的和用的不是一回事」：
//   1. 解析吞吐：parseFile（Worker 流式解析）端到端耗时 → MB/s、行/s；
//   2. 过滤响应：computeViewData（命中 + 统计 + 三图 + 波形）单次耗时；
//   3. 滚动帧率：在真实 .log-viewport 上驱动 scrollTop，采 rAF 帧间隔，并同时观测
//      .log-row 节点数是否恒定（AC-2.1）。
//
// 本模块仅在开发页 bench.html（/bench.html）使用，不进入生产构建产物。

import { computeViewData } from '../data/view-model';
import { parseFile } from '../data/loader';
import type { ColumnStore } from '../data/columnar';
import type { FilterState, Level } from '../store/filterStore';
import type { ParseProgress } from '../worker/protocol';

// ---------------------------------------------------------------------------
// ① 解析吞吐
// ---------------------------------------------------------------------------

export interface ParseBenchResult {
  fileBytes: number;
  rows: number;
  elapsedMs: number;
  mbPerSecond: number;
  rowsPerSecond: number;
}

export async function benchParse(
  file: File,
  onProgress?: (progress: ParseProgress) => void,
): Promise<{ result: ParseBenchResult; store: ColumnStore }> {
  const handle = parseFile(file, (progress) => onProgress?.(progress));
  const done = await handle.done;
  if (!done) throw new Error('解析在完成前被取消');

  const seconds = done.elapsedMs / 1000;
  return {
    store: done.store,
    result: {
      fileBytes: file.size,
      rows: done.store.count,
      elapsedMs: done.elapsedMs,
      mbPerSecond: seconds > 0 ? file.size / 1e6 / seconds : 0,
      rowsPerSecond: seconds > 0 ? done.store.count / seconds : 0,
    },
  };
}

// ---------------------------------------------------------------------------
// ② 过滤响应
// ---------------------------------------------------------------------------

export interface FilterCase {
  label: string;
  filter: FilterState;
}

export interface FilterBenchRow {
  label: string;
  ms: number;
  hitCount: number;
  errorCount: number;
}

const ALL_LEVELS: Level[] = ['ERROR', 'WARN', 'INFO', 'DEBUG'];

/** 除显式覆盖外，其余条件取「不限制」，与用户点「重置」后的初始状态一致 */
function baseFilter(overrides: Partial<FilterState>): FilterState {
  return {
    levels: new Set(ALL_LEVELS),
    keyword: '',
    caseSensitive: false,
    timeFrom: null,
    timeTo: null,
    service: null,
    ...overrides,
  };
}

/** 覆盖四类过滤与一种组合，代表真实使用中最常触发的路径 */
export function buildFilterCases(store: ColumnStore): FilterCase[] {
  const cases: FilterCase[] = [
    { label: '无过滤（全命中）', filter: baseFilter({}) },
    { label: '仅 ERROR 级别', filter: baseFilter({ levels: new Set<Level>(['ERROR']) }) },
    // 关键词是唯一需要解码每条消息的路径（filter.ts），代表最坏情况
    { label: '关键词 "timeout"', filter: baseFilter({ keyword: 'timeout' }) },
  ];

  const first = store.serviceNames[0];
  if (first !== undefined) {
    cases.push({ label: `服务 = ${first}`, filter: baseFilter({ service: first }) });
  }

  if (store.timeRange) {
    const mid = store.timeRange.min + (store.timeRange.max - store.timeRange.min) / 2;
    cases.push({ label: '时间：前半段', filter: baseFilter({ timeFrom: store.timeRange.min, timeTo: mid }) });
    cases.push({
      label: '组合：前半段 ∩ ERROR ∩ 首个服务',
      filter: baseFilter({
        levels: new Set<Level>(['ERROR']),
        timeFrom: store.timeRange.min,
        timeTo: mid,
        service: first ?? null,
      }),
    });
  }

  return cases;
}

/** 每个用例取 N 次中最快的一次：代表稳态下的过滤响应（对应 spec §6 的 ≤200ms 判据） */
export function benchFilters(store: ColumnStore, cases: FilterCase[], iterations = 5): FilterBenchRow[] {
  const rows: FilterBenchRow[] = [];
  for (const item of cases) {
    computeViewData(store, item.filter); // 预热，让 JIT / 缓存进入稳态
    let best = Infinity;
    let hitCount = 0;
    let errorCount = 0;
    for (let k = 0; k < iterations; k++) {
      const startedAt = performance.now();
      const view = computeViewData(store, item.filter);
      const elapsed = performance.now() - startedAt;
      if (elapsed < best) best = elapsed;
      hitCount = view.stats.hitCount;
      errorCount = view.stats.errorCount;
    }
    rows.push({ label: item.label, ms: best, hitCount, errorCount });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// ③ 滚动帧率
// ---------------------------------------------------------------------------

export interface ScrollBenchResult {
  frames: number;
  durationMs: number;
  fps: number;
  minFps: number;
  p95FrameMs: number;
  maxFrameMs: number;
  domRowsMin: number;
  domRowsMax: number;
}

export interface ScrollBenchOptions {
  durationMs?: number;
}

/**
 * 在给定滚动容器上以恒定速度持续滚动，采样每帧间隔。
 * 滚动经容器 scrollTop 驱动，与用户操作走同一条渲染路径（触发 onScroll → 重渲染窗口行）。
 */
export function benchScroll(
  viewport: HTMLElement,
  options: ScrollBenchOptions = {},
): Promise<ScrollBenchResult> {
  const durationMs = options.durationMs ?? 3000;
  const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  // 期望在时长内滚完整个列表两遍左右，速度与文件规模无关
  const pixelsPerFrame = maxScroll > 0 ? Math.max(1, maxScroll / ((durationMs / 1000) * 60)) : 0;

  return new Promise((resolve) => {
    const frameDeltas: number[] = [];
    let start = 0;
    let previous = 0;
    let domRowsMin = Infinity;
    let domRowsMax = 0;
    let position = 0;

    const step = (now: number): void => {
      if (start === 0) {
        start = now;
      } else {
        frameDeltas.push(now - previous);
      }
      previous = now;

      const rows = document.querySelectorAll('.log-row').length;
      if (rows < domRowsMin) domRowsMin = rows;
      if (rows > domRowsMax) domRowsMax = rows;

      if (maxScroll > 0) {
        position += pixelsPerFrame;
        if (position > maxScroll) position = 0; // 到底回卷，保持持续滚动
        viewport.scrollTop = position;
      }

      if (now - start < durationMs) {
        requestAnimationFrame(step);
        return;
      }

      const totalMs = now - start;
      const frames = frameDeltas.length;
      const sorted = [...frameDeltas].sort((a, b) => a - b);
      const maxFrame = sorted.length > 0 ? sorted[sorted.length - 1] : 0;
      const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
      const p95 = sorted.length > 0 ? sorted[p95Index] : 0;

      resolve({
        frames,
        durationMs: totalMs,
        fps: totalMs > 0 ? (frames / totalMs) * 1000 : 0,
        minFps: maxFrame > 0 ? 1000 / maxFrame : 0,
        p95FrameMs: p95,
        maxFrameMs: maxFrame,
        domRowsMin: domRowsMin === Infinity ? 0 : domRowsMin,
        domRowsMax,
      });
    };

    requestAnimationFrame(step);
  });
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

export interface BenchReport {
  generatedAt: string;
  fixture: { name: string; bytes: number };
  userAgent: string;
  parse: ParseBenchResult;
  filterIterations: number;
  filters: FilterBenchRow[];
  scroll: ScrollBenchResult;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 输出可粘贴进 specs/…/benchmark.md 的纯文本报告 */
export function formatReport(report: BenchReport): string {
  const lines: string[] = [];
  lines.push(`sharp-log-lens benchmark — ${report.generatedAt}`);
  lines.push(`fixture: ${report.fixture.name} (${formatBytes(report.fixture.bytes)})`);
  lines.push(`ua: ${report.userAgent}`);
  lines.push('');
  lines.push('[解析]');
  lines.push(
    `  耗时 ${(report.parse.elapsedMs / 1000).toFixed(2)}s · ${report.parse.mbPerSecond.toFixed(1)} MB/s · ` +
      `${Math.round(report.parse.rowsPerSecond / 1000)}k 行/s · ${report.parse.rows.toLocaleString()} 行`,
  );
  lines.push('');
  lines.push(`[过滤响应] computeViewData，取 ${report.filterIterations} 次最快`);
  for (const row of report.filters) {
    lines.push(
      `  ${row.label.padEnd(28)} ${row.ms.toFixed(1).padStart(7)}ms  命中 ${row.hitCount.toLocaleString()} · 错误 ${row.errorCount.toLocaleString()}`,
    );
  }
  lines.push('');
  lines.push('[滚动帧率]');
  lines.push(
    `  ${report.scroll.frames} 帧 / ${report.scroll.durationMs.toFixed(0)}ms · 平均 ${report.scroll.fps.toFixed(1)} FPS · ` +
      `最低 ${report.scroll.minFps.toFixed(1)} FPS · p95 帧 ${report.scroll.p95FrameMs.toFixed(1)}ms · 最大 ${report.scroll.maxFrameMs.toFixed(1)}ms`,
  );
  lines.push(
    `  .log-row 节点数 ${report.scroll.domRowsMin}~${report.scroll.domRowsMax}（视口内恒定，AC-2.1）`,
  );
  return lines.join('\n');
}
