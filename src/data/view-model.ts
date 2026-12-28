// 派生视图数据：把 ColumnStore + filterState 一次性算成列表与三张图表要用的东西。
// 三张图表与统计都从这里取数，保证口径一致（spec §5.6）。
import { useMemo } from 'react';
import { useDatasetStore } from '../store/datasetStore';
import { selectFilterState, useFilterStore } from '../store/filterStore';
import { computeHits, type HitResult } from './filter';
import {
  aggregateHeatmap,
  aggregateHistogram,
  aggregateLevelComposition,
  bucketLayout,
  topServices,
  type BucketLayout,
  type HeatmapData,
  type LevelComposition,
  type TimeBucket,
} from './aggregate';
import type { ColumnStore } from './columnar';

export interface Stats {
  total: number;
  hitCount: number;
  errorCount: number;
  errorRate: number;
}

export interface ViewData {
  store: ColumnStore;
  hits: HitResult;
  layout: BucketLayout;
  histogram: TimeBucket[];
  heatmap: HeatmapData;
  composition: LevelComposition[];
  stats: Stats;
}

export function useViewData(): ViewData | null {
  const store = useDatasetStore((s) => s.store);
  const filter = useFilterStore(selectFilterState);

  return useMemo(() => {
    if (!store) return null;

    const layout = bucketLayout(store.timeRange);
    const hits = computeHits(store, filter);
    const histogram = aggregateHistogram(store, hits, layout);
    const services = topServices(store, hits).map((rank) => rank.name);
    const heatmap = aggregateHeatmap(store, hits, layout, services);
    // 构成条忽略级别条件，否则取消勾选后该级别会消失（spec §5.6）
    const composition = aggregateLevelComposition(store, computeHits(store, filter, { ignoreLevels: true }));

    return {
      store,
      hits,
      layout,
      histogram,
      heatmap,
      composition,
      stats: {
        total: store.count,
        hitCount: hits.hitCount,
        errorCount: hits.errorCount,
        errorRate: hits.hitCount > 0 ? hits.errorCount / hits.hitCount : 0,
      },
    };
  }, [store, filter]);
}
