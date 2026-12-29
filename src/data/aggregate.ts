// 聚合（FR-009~012 / spec §4.3、§5.1、§5.5、§5.6）
// 三张图表吃同一份命中结果，避免「图表数字对不上」（spec §5.6）。
import { LEVEL_ERROR, LEVEL_LABELS, type ColumnStore, type LevelCode } from './columnar';
import type { HitResult } from './filter';

/** 热力图固定展示错误数 Top 10 服务（spec §5.5，不提供配置项） */
export const TOP_SERVICES = 10;

const MIN_BUCKETS = 60;
const MAX_BUCKETS = 200;
/** 跨度低于该值视为「时间跨度极短」，分桶退化为 1（spec §7） */
const MIN_SPAN_MS = 60_000;

/**
 * 时间分桶（spec §5.1）：目标 60~200 个桶，按文件时间跨度自适应。
 * 跨度不足 1 分钟 → 退化 1 桶，避免除零（spec §7）。
 */
export function chooseBucketCount(span: number): number {
  if (!Number.isFinite(span) || span < MIN_SPAN_MS) return 1;
  const hours = span / 3_600_000;
  return Math.min(MAX_BUCKETS, Math.max(MIN_BUCKETS, Math.round(hours)));
}

export interface BucketLayout {
  /** 起点（epoch ms） */
  start: number;
  /** 桶宽（ms），恒 > 0 */
  width: number;
  /** 桶数，恒 ≥ 1 */
  count: number;
}

/** 分桶只依赖文件全量时间跨度，不随过滤变化，保证坐标轴稳定（spec §5.1） */
export function bucketLayout(timeRange: { min: number; max: number } | null): BucketLayout {
  if (!timeRange) return { start: 0, width: 1, count: 1 };
  const span = timeRange.max - timeRange.min;
  if (!(span > 0)) return { start: timeRange.min, width: 1, count: 1 };
  const count = chooseBucketCount(span);
  return { start: timeRange.min, width: span / count, count };
}

/** 返回 -1 表示该行无有效时间戳、不参与分桶（spec §7） */
export function bucketIndex(timestamp: number, layout: BucketLayout): number {
  if (!Number.isFinite(timestamp)) return -1;
  const raw = Math.floor((timestamp - layout.start) / layout.width);
  if (raw < 0) return 0;
  return raw >= layout.count ? layout.count - 1 : raw;
}

// ---------------------------------------------------------------------------
// ① 时间直方图
// ---------------------------------------------------------------------------

export interface TimeBucket {
  start: number;
  end: number;
  /** 按 ERROR / WARN / INFO / DEBUG 顺序 */
  countsByLevel: number[];
  total: number;
  errorCount: number;
  errorRate: number;
}

export function aggregateHistogram(store: ColumnStore, hits: HitResult, layout: BucketLayout): TimeBucket[] {
  const levels = LEVEL_LABELS.length;
  const n = layout.count;
  const counts = new Int32Array(n * levels);
  const totals = new Int32Array(n);

  for (let k = 0; k < hits.hitCount; k++) {
    const i = hits.indices[k];
    const b = bucketIndex(store.timestamps[i], layout);
    if (b < 0) continue;
    counts[b * levels + store.levels[i]]++;
    totals[b]++;
  }

  const out: TimeBucket[] = new Array(n);
  for (let b = 0; b < n; b++) {
    const start = layout.start + b * layout.width;
    const base = b * levels;
    const total = totals[b];
    const errorCount = counts[base + LEVEL_ERROR];
    out[b] = {
      start,
      end: start + layout.width,
      countsByLevel: [counts[base], counts[base + 1], counts[base + 2], counts[base + 3]],
      total,
      errorCount,
      errorRate: total > 0 ? errorCount / total : 0,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// ② 服务 × 时间热力图
// ---------------------------------------------------------------------------

export interface ServiceRank {
  name: string;
  count: number;
  errorCount: number;
}

/** 排序口径：错误数降序 → 日志量降序；只保留有命中的服务，保证列表非空（spec §5.5） */
function rankServices(store: ColumnStore, counts: Int32Array, errors: Int32Array, limit: number): ServiceRank[] {
  const ranks: ServiceRank[] = [];
  for (let s = 0; s < store.serviceNames.length; s++) {
    if (counts[s] > 0) ranks.push({ name: store.serviceNames[s], count: counts[s], errorCount: errors[s] });
  }
  ranks.sort((a, b) => b.errorCount - a.errorCount || b.count - a.count);
  return ranks.slice(0, limit);
}

/** 按错误数取 Top 服务（spec §5.5） */
export function topServices(store: ColumnStore, hits: HitResult, limit = TOP_SERVICES): ServiceRank[] {
  const n = store.serviceNames.length;
  const counts = new Int32Array(n);
  const errors = new Int32Array(n);

  for (let k = 0; k < hits.hitCount; k++) {
    const i = hits.indices[k];
    const s = store.serviceIds[i];
    counts[s]++;
    if (store.levels[i] === LEVEL_ERROR) errors[s]++;
  }

  return rankServices(store, counts, errors, limit);
}

/**
 * 单个时间桶内的 Top 服务（FR-020 / T501）。
 * 与 topServices 共用排序口径，便于把「本桶」和「全局」两张榜对照着看。
 */
export function topServicesInBucket(
  store: ColumnStore,
  hits: HitResult,
  layout: BucketLayout,
  bucket: number,
  limit = 6,
): ServiceRank[] {
  const n = store.serviceNames.length;
  const counts = new Int32Array(n);
  const errors = new Int32Array(n);

  for (let k = 0; k < hits.hitCount; k++) {
    const i = hits.indices[k];
    if (bucketIndex(store.timestamps[i], layout) !== bucket) continue;
    const s = store.serviceIds[i];
    counts[s]++;
    if (store.levels[i] === LEVEL_ERROR) errors[s]++;
  }

  return rankServices(store, counts, errors, limit);
}

export interface ServiceTimeCell {
  service: string;
  /** 在 HeatmapData.services 中的行下标，供图表直接使用 */
  serviceIndex: number;
  /** 桶下标 */
  bucketIndex: number;
  bucketStart: number;
  count: number;
  errorCount: number;
  errorRate: number;
}

export interface HeatmapData {
  /** Top N 服务名（纵轴） */
  services: string[];
  layout: BucketLayout;
  /** 仅包含 count > 0 的单元；无日志的格子留空，体现「断档」 */
  cells: ServiceTimeCell[];
  /** 供 visualMap 定标 */
  maxErrorRate: number;
  /** 日志量口径的定标（FR-022：热力图可在「错误率 / 日志量」间切换） */
  maxCount: number;
}

export function aggregateHeatmap(
  store: ColumnStore,
  hits: HitResult,
  layout: BucketLayout,
  services: string[],
): HeatmapData {
  const rowOf = new Map<string, number>();
  services.forEach((name, index) => rowOf.set(name, index));

  const cellCount = new Int32Array(services.length * layout.count);
  const cellErrors = new Int32Array(services.length * layout.count);

  for (let k = 0; k < hits.hitCount; k++) {
    const i = hits.indices[k];
    const row = rowOf.get(store.serviceNames[store.serviceIds[i]]);
    if (row === undefined) continue;
    const b = bucketIndex(store.timestamps[i], layout);
    if (b < 0) continue;
    const pos = row * layout.count + b;
    cellCount[pos]++;
    if (store.levels[i] === LEVEL_ERROR) cellErrors[pos]++;
  }

  const cells: ServiceTimeCell[] = [];
  let maxErrorRate = 0;
  let maxCount = 0;
  for (let row = 0; row < services.length; row++) {
    const base = row * layout.count;
    for (let b = 0; b < layout.count; b++) {
      const count = cellCount[base + b];
      if (count === 0) continue;
      const errorCount = cellErrors[base + b];
      const errorRate = errorCount / count;
      if (errorRate > maxErrorRate) maxErrorRate = errorRate;
      if (count > maxCount) maxCount = count;
      cells.push({
        service: services[row],
        serviceIndex: row,
        bucketIndex: b,
        bucketStart: layout.start + b * layout.width,
        count,
        errorCount,
        errorRate,
      });
    }
  }

  return { services, layout, cells, maxErrorRate, maxCount };
}

// ---------------------------------------------------------------------------
// ③ 级别构成条
// ---------------------------------------------------------------------------

export interface LevelComposition {
  level: LevelCode;
  count: number;
  ratio: number;
}

/**
 * 级别构成（spec §5.6）：调用方须传入 `computeHits(..., { ignoreLevels: true })` 的结果，
 * 否则取消勾选某级别后它会从构成条里消失。
 */
export function aggregateLevelComposition(store: ColumnStore, hits: HitResult): LevelComposition[] {
  const counts = new Int32Array(LEVEL_LABELS.length);
  for (let k = 0; k < hits.hitCount; k++) {
    counts[store.levels[hits.indices[k]]]++;
  }
  return LEVEL_LABELS.map((_, code) => ({
    level: code as LevelCode,
    count: counts[code],
    ratio: hits.hitCount > 0 ? counts[code] / hits.hitCount : 0,
  }));
}
