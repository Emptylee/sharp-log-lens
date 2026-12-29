// ② 服务 × 时间热力图（T206 / FR-011 / AC-5.1~5.4；T503 / FR-022 指标切换；T504 / FR-023 可交互图例）
// heatmap + visualMap 着色 + 单元/服务名点击 + 矩形刷选
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { EChartsType } from 'echarts/core';
import type { HeatmapData, ServiceTimeCell } from '../data/aggregate';
import { useFilterStore } from '../store/filterStore';
import { useSelectionStore } from '../store/selectionStore';
import { useChart } from '../charts/useChart';
import { formatBucketLabel } from './format';

/** 热力图被着色的指标：错误率（P1）或日志量（P2，FR-022） */
type HeatmapMetric = 'errorRate' | 'count';

const METRICS: { key: HeatmapMetric; label: string }[] = [
  { key: 'errorRate', label: '错误率' },
  { key: 'count', label: '日志量' },
];

// 两种指标各用一套配色：红色系读作「错得多」，蓝色系读作「量大」，
// 避免同一种颜色在不同指标下代表相反含义。
const RAMPS: Record<HeatmapMetric, string[]> = {
  errorRate: ['#1d2735', '#2d6cdf', '#f2b544', '#ff6b6b'],
  count: ['#16202c', '#1b3f78', '#2d6cdf', '#9ecbff'],
};

// 守门人：零命中时只显示空态，不渲染一张空白坐标图（checklist C-05）
export function Heatmap({ heatmap }: { heatmap: HeatmapData }) {
  if (heatmap.cells.length === 0) {
    return (
      <section className="panel">
        <h2 className="panel-title">服务 × 时间（错误数 Top 10）</h2>
        <p className="panel-empty">当前过滤条件下无日志</p>
      </section>
    );
  }
  return <HeatmapChart heatmap={heatmap} />;
}

function HeatmapChart({ heatmap }: { heatmap: HeatmapData }) {
  const setService = useFilterStore((s) => s.setService);
  const setTimeRange = useFilterStore((s) => s.setTimeRange);
  const selection = useSelectionStore((s) => s.selection);
  const [metric, setMetric] = useState<HeatmapMetric>('errorRate');
  const chartRef = useRef<EChartsType | null>(null);

  const heatmapRef = useRef(heatmap);
  heatmapRef.current = heatmap;

  // 图例区间把手的上界：与 visualMap.max 同一口径（T504）
  const rangeMax =
    metric === 'errorRate' ? Math.max(heatmap.maxErrorRate * 100, 1) : Math.max(heatmap.maxCount, 1);

  const option = useMemo<EChartsOption>(() => {
    const { services, layout, cells, maxErrorRate, maxCount } = heatmap;
    const labels = Array.from({ length: layout.count }, (_, b) => formatBucketLabel(layout.start + b * layout.width));
    // 着色指标可切换（FR-022）：错误率为百分比，日志量为条数，两者各自定标
    const cellValue = (cell: ServiceTimeCell) =>
      metric === 'errorRate' ? Number((cell.errorRate * 100).toFixed(2)) : cell.count;
    const data = cells.map((cell) => [cell.bucketIndex, cell.serviceIndex, cellValue(cell)]);

    // AC-7.1：日志行点击后高亮其所属单元
    const selectedServiceIndex = selection ? services.indexOf(selection.service) : -1;
    const selectedBucket = selection ? selection.bucket : -1;
    const highlight =
      selectedServiceIndex >= 0 && selectedBucket >= 0 ? [[selectedBucket, selectedServiceIndex]] : [];

    return {
      animation: false,
      grid: { left: 96, right: 14, top: 8, bottom: 40 },
      tooltip: {
        position: 'top',
        formatter: (params: unknown) => {
          const value = (params as { value?: number[] }).value;
          if (!value || value.length < 2) return '';
          const [bucket, row] = value;
          const cell = cells.find((item) => item.bucketIndex === bucket && item.serviceIndex === row);
          if (!cell) return '';
          const reading =
            metric === 'errorRate'
              ? `错误率 ${(cell.errorRate * 100).toFixed(1)}%（${cell.errorCount}/${cell.count}）`
              : `日志量 ${cell.count} 条（ERROR ${cell.errorCount}）`;
          return `${cell.service}<br/>${formatBucketLabel(cell.bucketStart)}<br/>${reading}`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        splitArea: { show: true },
        axisLabel: { color: '#8b93a1', fontSize: 10, hideOverlap: true },
      },
      yAxis: {
        type: 'category',
        data: services,
        // 让点击落在轴标签上也能拿到事件（AC-5.2：点服务名生成服务过滤）
        triggerEvent: true,
        axisLabel: { color: '#8b93a1', fontSize: 10 },
      },
      visualMap: {
        // 可交互图例（FR-023 / T504）：两个把手可拖拽框定着色区间，
        // 区间外的格子按 ECharts 的 inactive 样式变灰（不隐藏数据）。
        // 只作用于热力图序列，免得选中高亮的白圈也被图例区间连坐。
        seriesIndex: 0,
        min: 0,
        max: metric === 'errorRate' ? Math.max(maxErrorRate * 100, 1) : Math.max(maxCount, 1),
        calculable: true,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 12,
        itemHeight: 90,
        text: metric === 'errorRate' ? ['高', '低'] : ['多', '少'],
        textStyle: { color: '#8b93a1', fontSize: 10 },
        inRange: { color: RAMPS[metric] },
      },
      brush: {
        xAxisIndex: 0,
        yAxisIndex: 0,
        brushType: 'rect',
        brushMode: 'single',
        throttleType: 'debounce',
        throttleDelay: 300,
      },
      toolbox: {
        right: 2,
        top: 0,
        itemSize: 12,
        iconStyle: { borderColor: '#8b93a1' },
        feature: { brush: { type: ['rect', 'clear'] } },
      },
      series: [
        {
          name: metric === 'errorRate' ? '错误率' : '日志量',
          type: 'heatmap',
          data,
          emphasis: { itemStyle: { borderColor: '#ffffff', borderWidth: 1 } },
        },
        {
          name: '选中',
          type: 'scatter',
          data: highlight,
          symbolSize: 18,
          itemStyle: { color: 'transparent', borderColor: '#ffffff', borderWidth: 2 },
          silent: true,
          tooltip: { show: false },
          z: 10,
        },
      ],
    };
  }, [heatmap, selection, metric]);

  const setup = useCallback(
    (chart: EChartsType) => {
      chartRef.current = chart;
      chart.on('click', (params: unknown) => {
        const current = heatmapRef.current;
        const p = params as { componentType?: string; seriesType?: string; value?: unknown };

        // 点服务名（纵轴标签）→ 只过滤服务
        if (p.componentType === 'yAxis') {
          const name = String(p.value);
          if (current.services.includes(name)) setService(name);
          return;
        }
        if (p.seriesType !== 'heatmap') return;

        // 点单元 → 服务 + 该时间桶（AC-5.2）
        const value = p.value as number[] | undefined;
        if (!value || value.length < 2) return;
        const [bucket, row] = value;
        const service = current.services[row];
        if (service === undefined) return;
        const bucketStart = current.layout.start + bucket * current.layout.width;
        setService(service);
        setTimeRange(bucketStart, bucketStart + current.layout.width);
      });

      // toolbox 的「清除选择」派发的是 brush 事件（command:'clear'），**不会**触发 brushEnd，
      // 所以必须单独监听；否则只清掉图上刷选框、过滤状态（时间/服务）还留着，
      // 用户视角就是「清除选择无效」。
      chart.on('brush', (params: unknown) => {
        if ((params as { command?: string }).command !== 'clear') return;
        setTimeRange(null, null);
        setService(null);
      });

      chart.on('brushEnd', (params: unknown) => {
        const areas = (params as { areas?: Array<{ coordRange?: number[][] }> }).areas;
        const range = areas?.[0]?.coordRange;
        if (!range || range.length < 2) return;

        const current = heatmapRef.current;
        const [xRange, yRange] = range;
        const from = Math.max(0, Math.round(Math.min(xRange[0], xRange[1])));
        const to = Math.min(current.layout.count - 1, Math.round(Math.max(xRange[0], xRange[1])));
        if (to < from) return;

        setTimeRange(
          current.layout.start + from * current.layout.width,
          current.layout.start + (to + 1) * current.layout.width,
        );
        // AC-5.3：矩形刷选同时给出服务条件。filterState 的 service 是单值（spec §5.2），
        // 纵向跨多行时取选中区域中心那一行作为服务条件。
        const middle = Math.round((yRange[0] + yRange[1]) / 2);
        const row = Math.min(current.services.length - 1, Math.max(0, middle));
        const service = current.services[row];
        if (service !== undefined) setService(service);

        chart.dispatchAction({ type: 'brush', areas: [] });
      });
    },
    [setService, setTimeRange],
  );

  const { containerRef } = useChart(option, setup);

  // 把图例区间拉回全量（T504）；数据或指标一变，旧把手位置就没意义了，顺手复位
  const resetRange = useCallback(() => {
    chartRef.current?.dispatchAction({
      type: 'selectDataRange',
      visualMapIndex: 0,
      selected: [0, rangeMax],
    });
  }, [rangeMax]);

  // 声明在 useChart 之后：等它内部的 setOption 先跑，再复位区间
  useEffect(() => {
    resetRange();
  }, [heatmap, metric, resetRange]);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">服务 × 时间（错误数 Top 10）</h2>
        <div className="head-actions">
          <div className="seg-toggle" role="group" aria-label="着色指标">
            {METRICS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={metric === item.key ? 'is-active' : undefined}
                aria-pressed={metric === item.key}
                onClick={() => setMetric(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button type="button" className="mini-button" onClick={resetRange} title="把图例区间拉回全量">
            重置区间
          </button>
        </div>
      </div>
      <div ref={containerRef} className="chart chart-tall" />
      <p className="panel-hint">拖拽图例两端把手可只看某个区间，区间外的格子会变灰（数据不丢）</p>
    </section>
  );
}
