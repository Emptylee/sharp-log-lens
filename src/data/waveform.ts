// 错误数波形（新增增强，不在原 MVP 清单内）
//
// 与直方图的取舍正好相反：
// - 直方图要「看清趋势」，分桶 60~200 个就够；
// - 波形要「不丢毛刺」，所以按秒分桶拿到稠密序列（可达数万点），
//   再按「渲染像素列」抽稀成 min/max 包络。
//
// 抽稀口径遵循工业惯例（示波器 / 音频编辑器 / 时序数据库趋势图）：
//   1. 每个「像素列」只保留该列内的 min 与 max，画成 min↔max 的竖向包络，
//      尖峰与跌落都不会被平均掉（min/max envelope decimation）；
//   2. 列数按图表实际渲染宽度取，而不是固定点数——像素列之外的细节看不见。
//
// 复用同一次 computeHits 的命中结果，不新增第二条数据链路（spec §5.6）。
import { LEVEL_ERROR, type ColumnStore } from './columnar';
import { bucketIndex, type BucketLayout } from './aggregate';
import type { HitResult } from './filter';

/** 波形最高分辨率：1 秒 1 桶，最多一天（86400 桶），约束内存与耗时 */
export const WAVE_MAX_BUCKETS = 86_400;

/** 抽稀列数下限：面板再窄也留出可读的包络 */
export const WAVE_MIN_COLUMNS = 120;

/** 抽稀列数上限：对应高分屏的像素列数，再细也只是同列内重复 */
export const WAVE_MAX_COLUMNS = 2048;

/**
 * 抽稀目标列数 = 图表渲染宽度（px）。
 * 这是工业惯例：列数由屏幕像素决定，宽了就多留几列，窄了就少留几列。
 */
export function waveColumnTarget(renderedWidth: number): number {
  if (!Number.isFinite(renderedWidth) || renderedWidth <= 0) return WAVE_MIN_COLUMNS;
  return Math.max(WAVE_MIN_COLUMNS, Math.min(WAVE_MAX_COLUMNS, Math.round(renderedWidth)));
}

/**
 * 波形分桶：按秒，与直方图的 60~200 桶解耦（两者粒度需求不同）。
 * 跨度不足 1 秒退化为单桶，避免除零（与 spec §7 的退化策略一致）。
 */
export function waveLayout(timeRange: { min: number; max: number } | null): BucketLayout {
  if (!timeRange) return { start: 0, width: 1, count: 1 };
  const span = timeRange.max - timeRange.min;
  if (!(span > 0)) return { start: timeRange.min, width: 1, count: 1 };
  const count = Math.min(WAVE_MAX_BUCKETS, Math.max(1, Math.floor(span / 1000)));
  return { start: timeRange.min, width: span / count, count };
}

/** 稠密序列：下标 = 桶下标，值 = 该桶内的 ERROR 条数 */
export function aggregateErrorWave(store: ColumnStore, hits: HitResult, layout: BucketLayout): Float64Array {
  const counts = new Float64Array(layout.count);
  for (let k = 0; k < hits.hitCount; k++) {
    const i = hits.indices[k];
    if (store.levels[i] !== LEVEL_ERROR) continue;
    const b = bucketIndex(store.timestamps[i], layout);
    if (b < 0) continue;
    counts[b]++;
  }
  return counts;
}

/** 一个抽稀列的包络：列中心的桶下标（可为小数）+ 该列的 min / max */
export interface WaveColumn {
  index: number;
  min: number;
  max: number;
}

/**
 * min/max 包络抽稀：把 values 压到 targetColumns 列，每列保留该列内的 min 与 max。
 *
 * 保真说明：一列只能表达 min 与 max 两个值，同列内的中间值必然丢失——
 * 这是 2D 位图的信息量上限。但每个像素列的**极值不会消失**，
 * 所以毛刺（尖峰）与跌落都能留住；要全保真只能放大或分页。
 */
export function decimateMinMax(values: ArrayLike<number>, targetColumns: number): WaveColumn[] {
  const n = values.length;
  if (n === 0) return [];

  const columns = Math.max(1, Math.min(Math.floor(targetColumns) || 1, n));
  if (columns >= n) {
    const identity: WaveColumn[] = new Array(n);
    for (let i = 0; i < n; i++) identity[i] = { index: i, min: values[i], max: values[i] };
    return identity;
  }

  const out: WaveColumn[] = new Array(columns);
  for (let c = 0; c < columns; c++) {
    const from = Math.floor((c * n) / columns);
    const to = Math.max(from + 1, Math.floor(((c + 1) * n) / columns));

    let min = values[from];
    let max = min;
    for (let i = from + 1; i < to; i++) {
      const v = values[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }

    // 列中心对应的时间，用于横轴定位；单调不减，保证包络不回折
    out[c] = { index: (from + to - 1) / 2, min, max };
  }
  return out;
}
