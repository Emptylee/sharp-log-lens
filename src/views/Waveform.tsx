// ④ 错误数波形（新增增强）
// 工业惯例的画法：按秒桶 → 按「渲染像素列」做 min/max 抽稀 → 画成 min↔max 的
// 竖向包络带（示波器 / 音频编辑器 / 时序趋势图同款）。
// 这样百万点里的单点毛刺不会被平均掉，形状也才像一条真正的波形。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { BucketLayout } from '../data/aggregate';
import { LEVEL_COLORS, LEVEL_ERROR } from '../data/columnar';
import { decimateMinMax, waveColumnTarget } from '../data/waveform';
import { useChart } from '../charts/useChart';
import { formatTime } from './format';

/** 轴与 tooltip 用的短时间标签：MM-DD HH:mm:ss */
function shortTime(ts: number): string {
  return formatTime(ts).slice(5, 19);
}

/** 把 #rrggbb 转成带透明度的 rgba，避免包络渐变色与级别配色脱钩 */
function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

// 守门人：零命中时只显示空态，不渲染空白坐标图（与直方图同样处理，checklist C-05）
export function Waveform({
  layout,
  counts,
  hitCount,
}: {
  layout: BucketLayout;
  counts: Float64Array;
  hitCount: number;
}) {
  if (hitCount === 0 || counts.length === 0) {
    return (
      <section className="panel">
        <h2 className="panel-title">错误数波形</h2>
        <p className="panel-empty">当前过滤条件下无日志</p>
      </section>
    );
  }
  return <WaveformChart layout={layout} counts={counts} />;
}

function WaveformChart({ layout, counts }: { layout: BucketLayout; counts: Float64Array }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  // 抽稀列数按图表实际像素宽度定（工业惯例），窗口变化时随之更新
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const option = useMemo<EChartsOption>(() => {
    const columns = decimateMinMax(counts, waveColumnTarget(width));
    const color = LEVEL_COLORS[LEVEL_ERROR];

    const timeAt = (index: number) => layout.start + index * layout.width;
    const categories = columns.map((column) => shortTime(timeAt(column.index)));
    const lower = columns.map((column) => column.min);
    // 用「堆叠面积」填出 min↔max 之间的包络：底系列画 min（不可见），
    // 上系列堆叠 (max-min) 并填充，填充带即该像素列的取值范围。
    const band = columns.map((column) => column.max - column.min);

    return {
      animation: false,
      grid: { left: 46, right: 16, top: 16, bottom: 22 },
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const list = params as Array<{ dataIndex: number }>;
          const column = columns[list[0]?.dataIndex ?? -1];
          if (!column) return '';
          const label = shortTime(timeAt(column.index));
          return column.min === column.max
            ? `${label}<br/>错误数 ${column.max}`
            : `${label}<br/>错误数 ${column.min} ~ ${column.max}`;
        },
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLabel: { color: '#8b93a1', fontSize: 10, hideOverlap: true },
        axisLine: { lineStyle: { color: '#2a2f38' } },
      },
      yAxis: {
        type: 'value',
        name: '错误数',
        minInterval: 1,
        nameTextStyle: { color: '#8b93a1', fontSize: 10 },
        axisLabel: { color: '#8b93a1', fontSize: 10 },
        splitLine: { lineStyle: { color: '#22272f' } },
      },
      series: [
        {
          name: '下限',
          type: 'line',
          stack: 'wave',
          showSymbol: false,
          silent: true,
          tooltip: { show: false },
          lineStyle: { opacity: 0 },
          areaStyle: { opacity: 0 },
          data: lower,
        },
        {
          name: '错误数',
          type: 'line',
          stack: 'wave',
          showSymbol: false,
          lineStyle: { color, width: 1 },
          itemStyle: { color },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: withAlpha(color, 0.5) },
                { offset: 1, color: withAlpha(color, 0.08) },
              ],
            },
          },
          data: band,
        },
      ],
    };
  }, [layout, counts, width]);

  const { containerRef } = useChart(option);
  return (
    <section className="panel">
      <h2 className="panel-title">错误数波形（min/max 包络，毛刺不丢）</h2>
      <div ref={wrapRef} className="chart">
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      </div>
    </section>
  );
}
