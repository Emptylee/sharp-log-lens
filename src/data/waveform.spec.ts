// 波形验证：分桶粒度与退化、稠密序列正确性、min/max 抽稀的毛刺保真
import { describe, expect, it } from 'vitest';
import { LEVEL_ERROR, LEVEL_INFO, createColumnBuilder, type ColumnStore, type LogRowInput } from './columnar';
import type { HitResult } from './filter';
import {
  WAVE_MAX_BUCKETS,
  WAVE_MAX_COLUMNS,
  WAVE_MIN_COLUMNS,
  aggregateErrorWave,
  decimateMinMax,
  waveColumnTarget,
  waveLayout,
} from './waveform';

function buildStore(): ColumnStore {
  const builder = createColumnBuilder();
  const rows: Omit<LogRowInput, 'unknownLevel'>[] = [
    { timestamp: 0, levelCode: LEVEL_ERROR, service: 'api', message: 'e1' },
    { timestamp: 100, levelCode: LEVEL_INFO, service: 'api', message: 'i1' },
    { timestamp: 2_500, levelCode: LEVEL_ERROR, service: 'api', message: 'e2' },
    { timestamp: 2_600, levelCode: LEVEL_ERROR, service: 'web', message: 'e3' },
  ];
  for (const row of rows) builder.add({ ...row, unknownLevel: false });
  return builder.finish();
}

/** 全部行命中（升序下标），与 computeHits 的产出形状一致 */
function allHits(store: ColumnStore): HitResult {
  const indices = new Uint32Array(store.count);
  let errorCount = 0;
  for (let i = 0; i < store.count; i++) {
    indices[i] = i;
    if (store.levels[i] === LEVEL_ERROR) errorCount++;
  }
  return { indices, hitCount: store.count, errorCount };
}

describe('waveLayout', () => {
  it('按秒分桶，与直方图的 60~200 桶解耦', () => {
    const layout = waveLayout({ min: 0, max: 10_000 });
    expect(layout.count).toBe(10);
    expect(layout.width).toBe(1000);
    expect(layout.start).toBe(0);
  });

  it('跨度不足 1 秒退化为单桶，避免除零', () => {
    const layout = waveLayout({ min: 5, max: 5 });
    expect(layout).toEqual({ start: 5, width: 1, count: 1 });
  });

  it('超过一天按上限截断，约束内存', () => {
    const layout = waveLayout({ min: 0, max: 1000 * WAVE_MAX_BUCKETS * 5 });
    expect(layout.count).toBe(WAVE_MAX_BUCKETS);
  });

  it('无时间范围返回单桶占位', () => {
    expect(waveLayout(null)).toEqual({ start: 0, width: 1, count: 1 });
  });
});

describe('aggregateErrorWave', () => {
  it('只统计 ERROR，且按桶归位', () => {
    const store = buildStore();
    // 4 秒跨度 → 4 个 1 秒桶：0~800 内含 1 条 ERROR，2000~3000 内含 2 条
    const layout = waveLayout({ min: 0, max: 4_000 });
    const counts = aggregateErrorWave(store, allHits(store), layout);

    expect(counts.length).toBe(4);
    expect(Array.from(counts)).toEqual([1, 0, 2, 0]);
  });

  it('零命中时全为 0 且不抛错', () => {
    const store = buildStore();
    const layout = waveLayout(store.timeRange);
    const counts = aggregateErrorWave(store, { indices: new Uint32Array(0), hitCount: 0, errorCount: 0 }, layout);
    expect(Array.from(counts).every((value) => value === 0)).toBe(true);
  });
});

describe('waveColumnTarget', () => {
  it('列数按渲染宽度取（工业惯例：列数由屏幕像素决定）', () => {
    expect(waveColumnTarget(500)).toBe(500);
    expect(waveColumnTarget(300.4)).toBe(300);
  });

  it('窄到不可读时兜底到下限，宽到超出像素密度时封顶到上限', () => {
    expect(waveColumnTarget(0)).toBe(WAVE_MIN_COLUMNS);
    expect(waveColumnTarget(-5)).toBe(WAVE_MIN_COLUMNS);
    expect(waveColumnTarget(Number.NaN)).toBe(WAVE_MIN_COLUMNS);
    expect(waveColumnTarget(100_000)).toBe(WAVE_MAX_COLUMNS);
  });
});

describe('decimateMinMax', () => {
  it('空序列返回空', () => {
    expect(decimateMinMax([], 100)).toEqual([]);
  });

  it('目标列数不少于点数时原样返回，每点自成一列', () => {
    expect(decimateMinMax([3, 1, 4], 10)).toEqual([
      { index: 0, min: 3, max: 3 },
      { index: 1, min: 1, max: 1 },
      { index: 2, min: 4, max: 4 },
    ]);
  });

  it('孤立尖峰不会被平均掉（百万点里的单点毛刺也能保住）', () => {
    const values = new Float64Array(1_000_000);
    values[500_000] = 999;
    const out = decimateMinMax(values, 1000);
    expect(out.some((column) => column.max === 999)).toBe(true);
    // 抽稀后列数远小于原始点数
    expect(out.length).toBeLessThanOrEqual(1000);
  });

  it('每列保留该列的 min 与 max', () => {
    // 4 点压成 2 列：[0,5] → min 0 / max 5；[1,2] → min 1 / max 2
    const cols = decimateMinMax([0, 5, 1, 2], 2);
    expect(cols.map((column) => column.min)).toEqual([0, 1]);
    expect(cols.map((column) => column.max)).toEqual([5, 2]);
  });

  it('每列的 x 落在对应桶区间内且单调不减', () => {
    const values = new Float64Array(1000).map((_, i) => Math.sin(i / 10) * 50 + 50);
    const out = decimateMinMax(values, 50);
    let last = -1;
    for (const column of out) {
      expect(column.index).toBeGreaterThanOrEqual(last);
      expect(column.index).toBeGreaterThanOrEqual(0);
      expect(column.index).toBeLessThan(1000);
      last = column.index;
    }
  });
});
