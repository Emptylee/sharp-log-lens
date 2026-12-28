// ECharts 按需注册（plan §1.1）
// 只注册本项目用到的 Chart / Component / Renderer，并作为动态 import 入口：
// 谁 import 本模块，谁就单独成一个 chunk，不进首屏主包（spec §6 主包 ≤200KB）。
import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart } from 'echarts/charts';
import {
  BrushComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  BarChart,
  LineChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  BrushComponent,
  ToolboxComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export default echarts;
