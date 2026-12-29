// ① 时间直方图（T205 / FR-010 / AC-4.1~4.3）
// 堆叠级别柱 + 错误率折线（双 y 轴）+ brush 时间刷选 → setTimeRange
import { useCallback, useMemo, useRef } from 'react';
import type { EChartsOption } from 'echarts';
import type { EChartsType } from 'echarts/core';
import { LEVEL_COLORS, LEVEL_LABELS } from '../data/columnar';
import type { TimeBucket } from '../data/aggregate';
import { useFilterStore } from '../store/filterStore';
import { useSelectionStore } from '../store/selectionStore';
import { useChart } from '../charts/useChart';
import { formatBucketLabel } from './format';

// 守门人：零命中时只显示空态，不渲染一张空白坐标图（checklist C-05）
export function Histogram({ histogram }: { histogram: TimeBucket[] }) {
  const total = histogram.reduce((sum, bucket) => sum + bucket.total, 0);
  if (total === 0) {
    return (
      <section className="panel">
        <h2 className="panel-title">时间直方图</h2>
        <p className="panel-empty">当前过滤条件下无日志</p>
      </section>
    );
  }
  return <HistogramChart histogram={histogram} />;
}

function HistogramChart({ histogram }: { histogram: TimeBucket[] }) {
  const setTimeRange = useFilterStore((s) => s.setTimeRange);
  const selectedBucket = useSelectionStore((s) => s.selection?.bucket ?? -1);

  // 事件回调里读最新数据，避免绑定时捕获旧闭包
  const histogramRef = useRef(histogram);
  histogramRef.current = histogram;

  const option = useMemo<EChartsOption>(() => {
    const labels = histogram.map((bucket) => formatBucketLabel(bucket.start));

    const levelSeries = LEVEL_LABELS.map((label, code) => ({
      name: label,
      type: 'bar' as const,
      stack: 'total',
      itemStyle: { color: LEVEL_COLORS[code] },
      data: histogram.map((bucket, index) => ({
        value: bucket.countsByLevel[code],
        // AC-7.1：被选中的时间桶加白边高亮
        itemStyle: index === selectedBucket ? { borderColor: '#ffffff', borderWidth: 1 } : undefined,
      })),
    }));

    const rateSeries = {
      name: '错误率',
      type: 'line' as const,
      yAxisIndex: 1,
      showSymbol: false,
      lineStyle: { color: '#ffa94d', width: 1 },
      itemStyle: { color: '#ffa94d' },
      data: histogram.map((bucket) => Number((bucket.errorRate * 100).toFixed(2))),
    };

    const axisLabel = { color: '#8b93a1', fontSize: 10, hideOverlap: true };

    return {
      animation: false,
      grid: { left: 46, right: 46, top: 26, bottom: 22 },
      tooltip: { trigger: 'axis' },
      legend: { top: 0, itemWidth: 10, itemHeight: 8, textStyle: { color: '#8b93a1', fontSize: 10 } },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel,
        axisLine: { lineStyle: { color: '#2a2f38' } },
      },
      yAxis: [
        {
          type: 'value',
          name: '条数',
          nameTextStyle: { color: '#8b93a1', fontSize: 10 },
          axisLabel: { color: '#8b93a1', fontSize: 10 },
          splitLine: { lineStyle: { color: '#22272f' } },
        },
        {
          type: 'value',
          name: '错误率%',
          min: 0,
          max: 100,
          nameTextStyle: { color: '#8b93a1', fontSize: 10 },
          axisLabel: { color: '#8b93a1', fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      brush: {
        xAxisIndex: 0,
        brushType: 'lineX',
        brushMode: 'single',
        throttleType: 'debounce',
        throttleDelay: 300,
      },
      toolbox: {
        left: 2,
        top: 0,
        itemSize: 14,
        iconStyle: { borderColor: '#a7b0bf' },
        feature: {
          brush: {
            type: ['lineX'],
            title: { lineX: '在图上拖拽刷选时间段' },
          },
        },
      },
      series: [...levelSeries, rateSeries],
    };
  }, [histogram, selectedBucket]);

  const setup = useCallback(
    (chart: EChartsType) => {
      // 默认就武装刷子：不必先点图标，直接在图上拖拽即选时间段。
      // 等一帧是因为 takeGlobalCursor 依赖 setOption 之后的坐标系，早于它调用会失效。
      requestAnimationFrame(() => {
        chart.dispatchAction({
          type: 'takeGlobalCursor',
          key: 'brush',
          brushOption: { brushType: 'lineX', brushMode: 'single' },
        });
      });

      chart.on('brushEnd', (params: unknown) => {
        const areas = (params as { areas?: Array<{ coordRange?: number[] }> }).areas;
        const range = areas?.[0]?.coordRange;
        if (!range || range.length < 2) return;

        const buckets = histogramRef.current;
        const from = Math.max(0, Math.round(Math.min(range[0], range[1])));
        const to = Math.min(buckets.length - 1, Math.round(Math.max(range[0], range[1])));
        if (to < from) return;

        setTimeRange(buckets[from].start, buckets[to].end);
        // 刷选是一次性手势，应用后清掉框，避免与后续过滤状态显示不一致
        chart.dispatchAction({ type: 'brush', areas: [] });
      });
    },
    [setTimeRange],
  );

  const { containerRef } = useChart(option, setup);
  return (
    <section className="panel">
      <h2 className="panel-title">时间直方图（在图上拖拽，或点左上角刷子选时间段）</h2>
      <div ref={containerRef} className="chart" />
    </section>
  );
}
