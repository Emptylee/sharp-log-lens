// 聚合验证（对应 AC-4.1/4.3、AC-5.1、AC-6.1 背后的数据正确性）
// 覆盖：分桶边界与退化、无时间戳行不计入、Top 服务排序、热力图只保留有数据的格子、构成条占比。
import { describe, expect, it } from 'vitest';
import {
  LEVEL_DEBUG,
  LEVEL_ERROR,
  LEVEL_INFO,
  LEVEL_WARN,
  createColumnBuilder,
  type ColumnStore,
  type LogRowInput,
} from './columnar';
import {
  aggregateHeatmap,
  aggregateHistogram,
  aggregateLevelComposition,
  bucketIndex,
  bucketLayout,
  chooseBucketCount,
  topServices,
  topServicesInBucket,
  type BucketLayout,
} from './aggregate';
import type { HitResult } from './filter';

function buildStore(): ColumnStore {
  const builder = createColumnBuilder();
  const rows: Omit<LogRowInput, 'unknownLevel'>[] = [
    { timestamp: 0, levelCode: LEVEL_ERROR, service: 'api', message: 'e1' },
    { timestamp: 100, levelCode: LEVEL_INFO, service: 'api', message: 'i1' },
    { timestamp: 200, levelCode: LEVEL_ERROR, service: 'web', message: 'e2' },
    { timestamp: 250, levelCode: LEVEL_ERROR, service: 'web', message: 'e3' },
    { timestamp: 300, levelCode: LEVEL_WARN, service: 'web', message: 'w1' },
    { timestamp: NaN, levelCode: LEVEL_INFO, service: 'api', message: 'no-ts' },
  ];
  for (const r of rows) builder.add({ ...r, unknownLevel: false });
  return builder.finish();
}

function allHits(store: ColumnStore): HitResult {
  const indices = new Uint32Array(store.count);
  let errorCount = 0;
  for (let i = 0; i < store.count; i++) {
    indices[i] = i;
    if (store.levels[i] === LEVEL_ERROR) errorCount++;
  }
  return { indices, hitCount: store.count, errorCount };
}

const store = buildStore();
const hits = allHits(store);
/** 固定布局，避开自适应分桶，让断言确定 */
const layout: BucketLayout = { start: 0, width: 200, count: 2 };

describe('分桶', () => {
  it('chooseBucketCount：短跨度退化 1，长跨度落在 60~200（AC-4.3）', () => {
    expect(chooseBucketCount(30_000)).toBe(1);
    expect(chooseBucketCount(Number.NaN)).toBe(1);
    expect(chooseBucketCount(3_600_000)).toBe(60);
    expect(chooseBucketCount(100 * 3_600_000)).toBe(100);
    expect(chooseBucketCount(1000 * 3_600_000)).toBe(200);
  });

  it('bucketLayout：无时间范围或跨度为 0 时退化为单桶', () => {
    expect(bucketLayout(null)).toEqual({ start: 0, width: 1, count: 1 });
    expect(bucketLayout({ min: 5, max: 5 })).toEqual({ start: 5, width: 1, count: 1 });
  });

  it('bucketIndex：无时间戳返回 -1，越界夹紧到边界', () => {
    expect(bucketIndex(Number.NaN, layout)).toBe(-1);
    expect(bucketIndex(-100, layout)).toBe(0);
    expect(bucketIndex(0, layout)).toBe(0);
    expect(bucketIndex(199, layout)).toBe(0);
    expect(bucketIndex(200, layout)).toBe(1);
    expect(bucketIndex(9999, layout)).toBe(1);
  });
});

describe('时间直方图', () => {
  it('按桶堆叠级别、统计错误率，无时间戳行不计入', () => {
    const buckets = aggregateHistogram(store, hits, layout);

    expect(buckets).toHaveLength(2);
    expect(buckets[0].countsByLevel).toEqual([1, 0, 1, 0]);
    expect(buckets[0].total).toBe(2);
    expect(buckets[0].errorCount).toBe(1);
    expect(buckets[0].errorRate).toBe(0.5);

    expect(buckets[1].countsByLevel).toEqual([2, 1, 0, 0]);
    expect(buckets[1].total).toBe(3);
    expect(buckets[1].errorCount).toBe(2);
    expect(buckets[1].errorRate).toBeCloseTo(2 / 3);

    // 合计不含无时间戳的那一行
    expect(buckets.reduce((sum, b) => sum + b.total, 0)).toBe(store.count - 1);
  });
});

describe('Top 服务', () => {
  it('按错误数排序，并列时按日志量（AC-5.1）', () => {
    const ranks = topServices(store, hits);

    expect(ranks.map((r) => r.name)).toEqual(['web', 'api']);
    expect(ranks[0]).toMatchObject({ name: 'web', count: 3, errorCount: 2 });
    expect(ranks[1]).toMatchObject({ name: 'api', count: 3, errorCount: 1 });
  });

  it('limit 生效且不返回零命中的服务', () => {
    expect(topServices(store, hits, 1).map((r) => r.name)).toEqual(['web']);
  });
});

describe('单桶 Top 服务', () => {
  it('只统计该桶内的命中行，无时间戳的行不计入（AC-10.1）', () => {
    // 桶 0 覆盖 ts 0~199：api 两条（无时间戳的那条 api 不算）
    expect(topServicesInBucket(store, hits, layout, 0)).toEqual([{ name: 'api', count: 2, errorCount: 1 }]);
    // 桶 1 覆盖 ts 200~399：web 三条、两条 ERROR
    expect(topServicesInBucket(store, hits, layout, 1)).toEqual([{ name: 'web', count: 3, errorCount: 2 }]);
  });

  it('limit 生效', () => {
    expect(topServicesInBucket(store, hits, layout, 1, 0)).toEqual([]);
  });

  it('桶内无命中时返回空数组，不报错', () => {
    const empty: HitResult = { indices: new Uint32Array(0), hitCount: 0, errorCount: 0 };
    expect(topServicesInBucket(store, empty, layout, 0)).toEqual([]);
  });
});

describe('服务 × 时间热力图', () => {
  it('只保留有数据的格子，并给出最大错误率定标', () => {
    const data = aggregateHeatmap(store, hits, layout, ['web', 'api']);

    expect(data.services).toEqual(['web', 'api']);
    expect(data.cells).toHaveLength(2);

    const web = data.cells.find((c) => c.service === 'web');
    const api = data.cells.find((c) => c.service === 'api');

    expect(web).toMatchObject({ serviceIndex: 0, bucketIndex: 1, count: 3, errorCount: 2 });
    expect(web?.errorRate).toBeCloseTo(2 / 3);
    expect(api).toMatchObject({ serviceIndex: 1, bucketIndex: 0, count: 2, errorCount: 1, errorRate: 0.5 });
    expect(data.maxErrorRate).toBeCloseTo(2 / 3);
    // 日志量口径的定标：web 在桶 1 的 3 条是最大单元（FR-022）
    expect(data.maxCount).toBe(3);
  });

  it('传入不在 Top 列表中的服务不会产生格子', () => {
    const data = aggregateHeatmap(store, hits, layout, ['web']);

    expect(data.cells.every((c) => c.service === 'web')).toBe(true);
  });
});

describe('级别构成条', () => {
  it('按四个级别给出数量与占比（AC-6.1）', () => {
    const comp = aggregateLevelComposition(store, hits);

    expect(comp.map((c) => c.level)).toEqual([LEVEL_ERROR, LEVEL_WARN, LEVEL_INFO, LEVEL_DEBUG]);
    expect(comp.map((c) => c.count)).toEqual([3, 1, 2, 0]);
    expect(comp[0].ratio).toBe(0.5);
    expect(comp.reduce((sum, c) => sum + c.ratio, 0)).toBeCloseTo(1);
  });

  it('零命中时占比为 0，不除零', () => {
    const empty: HitResult = { indices: new Uint32Array(0), hitCount: 0, errorCount: 0 };
    const comp = aggregateLevelComposition(store, empty);

    expect(comp.every((c) => c.ratio === 0)).toBe(true);
  });
});
