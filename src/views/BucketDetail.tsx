// ④ 选中桶详情（T501 / FR-020 / AC-10.1、AC-10.2）
// 点中一条日志后，展示它所属时间桶的 Top 服务条形图与迷你趋势。
// 数据源与三张图一致（store + hits + renderBucket），不另起一套统计口径（spec §5.6）。
// AC-10.2：本面板是 P2 可裁剪项，整块删掉不影响 P1 的过滤 / 图表 / 列表。
import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { LEVEL_COLORS, LEVEL_ERROR, LEVEL_LABELS, decodeMessage, type ColumnStore } from '../data/columnar';
import { topServicesInBucket, type BucketLayout, type ServiceRank, type TimeBucket } from '../data/aggregate';
import type { HitResult } from '../data/filter';
import { useSelectionStore } from '../store/selectionStore';
import { useChart } from '../charts/useChart';
import { formatBucketLabel, formatTime } from './format';

/** 迷你趋势只画选中桶左右各 6 个桶；整条时间轴最多 200 桶，全画会压成一条直线 */
const TREND_RADIUS = 6;
const ERROR_COLOR = LEVEL_COLORS[LEVEL_ERROR];
/** 无错误的条用中性蓝，和图里其它地方的回退色保持一致 */
const NEUTRAL_COLOR = '#2d6cdf';

const AXIS_LABEL = { color: '#8b93a1', fontSize: 10 };
const SPLIT_LINE = { lineStyle: { color: '#22272f' } };

export interface BucketDetailProps {
  store: ColumnStore;
  hits: HitResult;
  layout: BucketLayout;
  histogram: TimeBucket[];
}

export function BucketDetail({ store, hits, layout, histogram }: BucketDetailProps) {
  const selection = useSelectionStore((s) => s.selection);
  // 选中行的桶下标；-1 = 该行无时间戳，不参与分桶（spec §7）
  const selectedBucket = selection?.bucket ?? -1;
  const active = selectedBucket >= 0 && selectedBucket < histogram.length;

  const ranks = useMemo(
    () => (active ? topServicesInBucket(store, hits, layout, selectedBucket) : []),
    [active, store, hits, layout, selectedBucket],
  );

  if (!selection) {
    return (
      <section className="panel">
        <h2 className="panel-title">选中桶详情</h2>
        <p className="panel-empty">点一条日志，查看它所属时间桶的 Top 服务与趋势</p>
      </section>
    );
  }

  const rowIndex = selection.rowIndex;
  const message = decodeMessage(store, rowIndex);
  const bucket = active ? histogram[selectedBucket] : null;

  return (
    <section className="panel">
      <h2 className="panel-title">选中桶详情</h2>
      {/* 下面的图是按「时间桶」聚合的：同一桶内换一行，图不会变。
          这行把「这次点的是哪条」写出来，免得看起来像没响应。 */}
      <p className="row-preview" title={message}>
        {`选中行 ${formatTime(store.timestamps[rowIndex])} · ${LEVEL_LABELS[store.levels[rowIndex]]} · ${selection.service} · ${message}`}
      </p>
      {bucket === null ? (
        <p className="panel-hint">该行没有时间戳，不参与时间分桶</p>
      ) : (
        <>
          <p className="panel-hint">
            {formatBucketLabel(bucket.start)} — {formatBucketLabel(bucket.end)} · {bucket.total.toLocaleString()} 条 ·
            错误率 {(bucket.errorRate * 100).toFixed(1)}%
          </p>
          <div className="bucket-block">
            <p className="panel-hint">本桶 Top 服务（红 = 本桶内有 ERROR）</p>
            <TopServicesChart ranks={ranks} />
          </div>
          <div className="bucket-block">
            <p className="panel-hint">相邻 {TREND_RADIUS * 2 + 1} 个桶的趋势（白色竖线 = 本桶）</p>
            <MiniTrendChart histogram={histogram} bucket={selectedBucket} />
          </div>
        </>
      )}
    </section>
  );
}

function TopServicesChart({ ranks }: { ranks: ServiceRank[] }) {
  const option = useMemo<EChartsOption>(() => {
    // ECharts 类目轴自下而上，反转一下让第一名落在顶部
    const ordered = [...ranks].reverse();
    return {
      animation: false,
      grid: { left: 76, right: 40, top: 4, bottom: 4 },
      tooltip: {
        trigger: 'item',
        formatter: (params: unknown) => {
          const rank = ordered[(params as { dataIndex?: number }).dataIndex ?? -1];
          if (!rank) return '';
          return `${rank.name}<br/>命中 ${rank.count} 条<br/>其中 ERROR ${rank.errorCount} 条`;
        },
      },
      xAxis: { type: 'value', axisLabel: AXIS_LABEL, splitLine: SPLIT_LINE },
      yAxis: {
        type: 'category',
        data: ordered.map((rank) => rank.name),
        axisLabel: AXIS_LABEL,
        axisTick: { show: false },
        axisLine: { show: false },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 12,
          label: { show: true, position: 'right', color: '#8b93a1', fontSize: 10 },
          data: ordered.map((rank) => ({
            value: rank.count,
            itemStyle: { color: rank.errorCount > 0 ? ERROR_COLOR : NEUTRAL_COLOR },
          })),
        },
      ],
    };
  }, [ranks]);

  const { containerRef } = useChart(option);
  return <div ref={containerRef} className="chart chart-mini" />;
}

function MiniTrendChart({ histogram, bucket }: { histogram: TimeBucket[]; bucket: number }) {
  const option = useMemo<EChartsOption>(() => {
    const from = Math.max(0, bucket - TREND_RADIUS);
    const to = Math.min(histogram.length - 1, bucket + TREND_RADIUS);
    const window = histogram.slice(from, to + 1);
    const labels = window.map((item) => formatBucketLabel(item.start));
    // 本桶在窗口里的下标，作为竖线锚点
    const cursor = bucket - from;

    const series = (name: string, color: string, values: number[]) => ({
      name,
      type: 'line' as const,
      showSymbol: false,
      lineStyle: { color, width: 1 },
      itemStyle: { color },
      data: values,
      // 只在「条数」这条线上画竖线，避免两根线各画一次重影
      markLine:
        name === '条数'
          ? {
              silent: true,
              symbol: 'none',
              label: { show: false },
              lineStyle: { color: '#ffffff', width: 1, type: 'solid' as const },
              data: [{ xAxis: labels[cursor] }],
            }
          : undefined,
    });

    return {
      animation: false,
      grid: { left: 38, right: 10, top: 6, bottom: 4 },
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const items = params as Array<{ dataIndex: number }>;
          const item = window[items[0]?.dataIndex ?? -1];
          if (!item) return '';
          return (
            `${formatBucketLabel(item.start)}<br/>命中 ${item.total} 条<br/>` +
            `ERROR ${item.errorCount} 条（${(item.errorRate * 100).toFixed(1)}%）`
          );
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { ...AXIS_LABEL, fontSize: 9, hideOverlap: true },
        axisLine: { lineStyle: { color: '#2a2f38' } },
      },
      yAxis: { type: 'value', axisLabel: { ...AXIS_LABEL, fontSize: 9 }, splitLine: SPLIT_LINE },
      series: [
        series('条数', NEUTRAL_COLOR, window.map((item) => item.total)),
        series('ERROR', ERROR_COLOR, window.map((item) => item.errorCount)),
      ],
    };
  }, [histogram, bucket]);

  const { containerRef } = useChart(option);
  return <div ref={containerRef} className="chart chart-mini" />;
}
