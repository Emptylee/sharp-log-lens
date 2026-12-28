// React 侧 ECharts 实例管理（T204）：懒加载 / init / setOption / resize / dispose
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { EChartsOption } from 'echarts';
import type { EChartsType } from 'echarts/core';

let loader: Promise<typeof import('./echarts')> | null = null;

/** 首次调用才真正下载 ECharts chunk（AC-8.2 的同类约束，见 plan §1.1） */
function loadEcharts() {
  loader ??= import('./echarts');
  return loader;
}

export interface ChartHandle {
  containerRef: RefObject<HTMLDivElement>;
}

/**
 * @param option 图表配置；为 null 时只初始化不绘制
 * @param setup  实例就绪后调用一次，用于绑定事件（内部用 ref 读最新数据，避免闭包过期）
 */
export function useChart(option: EChartsOption | null, setup?: (chart: EChartsType) => void): ChartHandle {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const setupRef = useRef(setup);
  setupRef.current = setup;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let disposed = false;

    void loadEcharts().then((mod) => {
      if (disposed) return;
      chartRef.current = mod.default.init(el);
      setReady(true);
    });

    return () => {
      disposed = true;
      chartRef.current?.dispose();
      chartRef.current = null;
      setReady(false);
    };
  }, []);

  // 事件只在实例就绪时绑定一次
  useEffect(() => {
    if (!ready) return;
    const chart = chartRef.current;
    if (chart) setupRef.current?.(chart);
  }, [ready]);

  useEffect(() => {
    if (!ready || !option) return;
    // 增量更新，禁止全量重建；滚动日志列表不得触发这里（plan §6.1）
    chartRef.current?.setOption(option, { notMerge: false, lazyUpdate: true });
  }, [ready, option]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let frame = 0;
    // 窗口 resize 只缩放，不重算数据
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => chartRef.current?.resize());
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return { containerRef };
}
