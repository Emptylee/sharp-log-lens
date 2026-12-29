// ② 服务 × 时间热力图（T206 / FR-011 / AC-5.1~5.4）
// heatmap + visualMap 错误率着色 + 单元/服务名点击 + 矩形刷选
import { useCallback, useMemo, useRef } from 'react';
import type { EChartsOption } from 'echarts';
import type { EChartsType } from 'echarts/core';
import type { HeatmapData } from '../data/aggregate';
import { useFilterStore } from '../store/filterStore';
import { useSelectionStore } from '../store/selectionStore';
import { useChart } from '../charts/useChart';
import { formatBucketLabel } from './format';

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

  const heatmapRef = useRef(heatmap);
  heatmapRef.current = heatmap;

  const option = useMemo<EChartsOption>(() => {
    const { services, layout, cells, maxErrorRate } = heatmap;
    const labels = Array.from({ length: layout.count }, (_, b) => formatBucketLabel(layout.start + b * layout.width));
    const data = cells.map((cell) => [cell.bucketIndex, cell.serviceIndex, Number((cell.errorRate * 100).toFixed(2))]);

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
          return (
            `${cell.service}<br/>${formatBucketLabel(cell.bucketStart)}<br/>` +
            `错误率 ${(cell.errorRate * 100).toFixed(1)}%（${cell.errorCount}/${cell.count}）`
          );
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
        // 静态图例（AC-5.4）
        min: 0,
        max: Math.max(maxErrorRate * 100, 1),
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 12,
        itemHeight: 90,
        text: ['高', '低'],
        textStyle: { color: '#8b93a1', fontSize: 10 },
        inRange: { color: ['#1d2735', '#2d6cdf', '#f2b544', '#ff6b6b'] },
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
          name: '错误率',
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
  }, [heatmap, selection]);

  const setup = useCallback(
    (chart: EChartsType) => {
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
  return (
    <section className="panel">
      <h2 className="panel-title">服务 × 时间（错误数 Top 10）</h2>
      <div ref={containerRef} className="chart chart-tall" />
    </section>
  );
}
