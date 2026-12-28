<div align="center">

# sharp-log-lens

### Open 100 MB of logs. Find the anomaly in seconds.

**Local-first · no upload · no login · no backend**

[English](#english) · [简体中文](#简体中文)

![local-first](https://img.shields.io/badge/local--first-100%25-blue)
![no-upload](https://img.shields.io/badge/logs%20stay%20on%20your%20device-brightgreen)
![no-backend](https://img.shields.io/badge/backend-none-lightgrey)
![license](https://img.shields.io/badge/license-MIT-green)

</div>

---

## English

### Why sharp-log-lens

You pulled 50–100 MB of logs from production. A text editor chokes. Uploading them to a log platform means a login, an approval, or a privacy review you'd rather avoid.

**sharp-log-lens is the middle path: open the file right in your browser, and find out which time range, which service, and which error lines are the problem.**

### Features

- **Open NDJSON / CSV locally** — pick a file or drag & drop it onto the page. Nothing is uploaded.
- **Smooth on large files** — parsing streams in chunks on a background thread, so the page stays responsive. Live progress, cancel anytime.
- **Instant scrolling** — a virtualized list keeps only the rows near the viewport, so 1M lines scroll like a feed.
- **Four filters, freely combined** — level (ERROR / WARN / INFO / DEBUG), keyword (case-insensitive substring), time range, and service.
- **Live stats** — total rows, matched rows, error rate, time span, plus counts of unparsed / no-timestamp / unknown-level lines.
- **2D diagnostics panel**
  - **Time histogram** — stacked levels + an error-rate line; drag to select a time range.
  - **Service × time heatmap** — top 10 services, colored by error rate; click a cell or box-select.
  - **Level composition bar** — click a segment to toggle that level on or off.
- **Everything is linked** — the charts and the log list share a single filter state. Click a log row to highlight its time bucket and service.
- **Reproducible sample data** — a fixed-seed generator produces the exact same dataset every run.

### Highlights

- **Local-first by design.** No backend, no login, no upload. Your logs never leave your device.
- **Built for 100 MB / 1M rows.** Scrolling stays smooth and the DOM stays small, no matter how big the file is.
- **A single source of truth.** Every chart and the list read from the same computed result, so the numbers never disagree.
- **Install nothing.** It runs in the browser and deploys as plain static files.

### Quick start

Requires **Node.js 18+**.

```bash
# install dependencies
npm install

# start the dev server (prints a local URL, e.g. http://localhost:5173)
npm run dev
```

Then **drag a log file onto the page**, or click the “Open log file” button.

#### Try it with sample data

Reproducible samples live in `public/fixtures/`:

| File | Size |
| --- | --- |
| `sample-10k.ndjson` | 10,000 rows |
| `sample-100k.ndjson` | 100,000 rows |
| `sample-100k.csv` | 100,000 rows (CSV) |
| `sample-1m.ndjson` | 1,000,000 rows |

Regenerate them (same seed → same data) with:

```bash
npm run gen:fixtures
```

#### Other commands

```bash
npm run build      # static type check + production build into dist/
npm run preview    # serve the production build locally
npm test           # run unit tests
npm run typecheck  # static type check only
```

### Typical workflow

1. **Time histogram** — spot which time range looks abnormal.
2. **Brush that range** — the heatmap and the list narrow down.
3. **Service × time heatmap** — see which service went wrong.
4. **Click a cell or a service name** — filter by that service and time bucket.
5. **Level bar** — see which severity dominates.
6. **Click a log line** — drill down to the exact row.

### Roadmap

- [x] Local parsing + virtualized log list
- [x] Filters, stats, and the 2D diagnostics panel (histogram / heatmap / level bar) with cross-linking
- [ ] Nebula navigator — an aggregated point cloud with preset cameras and brush-to-filter, plus a graceful fallback when WebGL is unavailable
- [ ] Benchmark harness and a published performance baseline
- [ ] Bucket detail — top services and a mini trend for the selected bucket

### Not in scope

No login, backend, or database. No online log-upload platform. No query language or complex regex. No multi-file merging. No per-row 3D point cloud.

### License

[MIT](./LICENSE)

---

## 简体中文

### 为什么需要 sharp-log-lens

线上捞下来 50–100 MB 日志，文本编辑器打开就卡；上传到日志平台又要登录、审批，或者干脆有隐私顾虑。

**sharp-log-lens 走的是中间路线：直接在浏览器里打开文件，看清楚到底哪段时间、哪个服务、哪些错误行出了问题。**

### 功能

- **本地打开 NDJSON / CSV** —— 选择文件，或把文件拖到页面上。全程不上传。
- **大文件不卡** —— 解析在后台线程分块流式进行，页面始终保持可交互；有实时进度，随时可取消。
- **滚动丝滑** —— 虚拟列表只为视口附近的行走 DOM，100 万行也能像刷信息流一样滚。
- **四个过滤条件，随便组合** —— 级别（ERROR / WARN / INFO / DEBUG）、关键词（大小写不敏感的子串）、时间范围、服务。
- **实时统计** —— 总行数、命中行数、错误率、时间跨度，以及未解析 / 无时间戳 / 未知级别的计数。
- **2D 诊断面板**
  - **时间直方图** —— 堆叠级别 + 错误率折线，拖拽即可刷选时间段。
  - **服务 × 时间热力图** —— 错误数 Top 10 服务，按错误率着色，可点单元或矩形框选。
  - **级别构成条** —— 点某一段即可切换该级别的过滤。
- **全局联动** —— 所有图表与日志列表共用同一份过滤状态；点某一行日志，它所属的时间桶和服务会一起高亮。
- **可复现的样例数据** —— 固定种子生成器，每次运行产出完全一致的数据集。

### 亮点

- **本地优先。** 无后端、无登录、无上传，日志永远不离开你的设备。
- **为 100 MB / 100 万行而做。** 无论文件多大，滚动依然顺滑、DOM 始终很少。
- **单一数据源。** 图表与列表吃的是同一份计算结果，数字永远对得上。
- **零安装。** 在浏览器里运行，也能作为纯静态文件部署。

### 快速开始

需要 **Node.js 18+**。

```bash
# 安装依赖
npm install

# 启动开发服务器（会打印本地地址，例如 http://localhost:5173）
npm run dev
```

然后把**日志文件拖到页面上**，或点击「打开日志文件」按钮。

#### 用样例数据试用

可复现的样例在 `public/fixtures/`：

| 文件 | 规模 |
| --- | --- |
| `sample-10k.ndjson` | 1 万行 |
| `sample-100k.ndjson` | 10 万行 |
| `sample-100k.csv` | 10 万行（CSV） |
| `sample-1m.ndjson` | 100 万行 |

重新生成（同一种子 → 同一份数据）：

```bash
npm run gen:fixtures
```

#### 其它命令

```bash
npm run build      # 静态类型检查 + 生产构建到 dist/
npm run preview    # 本地预览生产构建产物
npm test           # 运行单元测试
npm run typecheck  # 只做静态类型检查
```

### 典型排查流程

1. **时间直方图** —— 先看哪段时间异常。
2. **刷选那段时间** —— 热力图和列表随之收窄。
3. **服务 × 时间热力图** —— 看是哪个服务出了问题。
4. **点某个单元或服务名** —— 生成「该服务 + 该时间桶」的过滤条件。
5. **级别构成条** —— 看哪类错误最多。
6. **点某一行日志** —— 下钻到具体那一行。

### 后续计划

- [x] 本地解析 + 虚拟滚动日志列表
- [x] 过滤、统计与 2D 诊断面板（直方图 / 热力图 / 构成条）及其联动
- [ ] 星云导航器 —— 聚合点云 + 预设相机 + 框选写回过滤，WebGL 不可用时优雅回退
- [ ] benchmark 工具链与公开的性能基线
- [ ] 选中桶详情 —— Top 服务与迷你趋势

### 明确不做

不做登录、后端、数据库；不做在线日志上传平台；不做查询语言与复杂正则；不做多文件合并；不做单条日志的 3D 点云。

### 许可证

[MIT](./LICENSE)
