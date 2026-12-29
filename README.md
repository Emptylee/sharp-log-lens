<div align="center">

# sharp-log-lens

### A large-log viewer that runs entirely in your browser

**Open a 100 MB log dump. Find the anomaly in seconds.**
No upload · no login · no backend.

[English](#english) · [简体中文](#简体中文)

![local-first](https://img.shields.io/badge/local--first-100%25-blue)
![no-upload](https://img.shields.io/badge/logs%20stay%20on%20your%20device-brightgreen)
![no-backend](https://img.shields.io/badge/backend-none-lightgrey)
![license](https://img.shields.io/badge/license-MIT-green)

</div>

---

## English

### What it is

**sharp-log-lens is a large-log viewer for the browser.** Point it at a big log file on your own disk and start exploring — nothing is uploaded, there is no login, and there is no server.

It exists for one situation: production hands you a 50–100 MB log dump, your text editor is already choking, and sending the file to a log platform means a login, an approval, or a privacy review you would rather avoid.

### Who it's for

Anyone on the hook for a production incident — on-call engineers, SREs, support and QA. The tool answers three questions, fast:

- **When** did it go wrong?
- **Which service** went wrong?
- **Which lines** are the errors?

### What you can do

**Open big files locally.** Choose an NDJSON or CSV file, or drag it onto the page. Parsing happens on your machine; the file never leaves your device. A progress bar tracks the work, and you can cancel at any time.

**Move through a million lines.** The list renders only what is on screen, so even a 1,000,000-line file scrolls like a feed.

**Narrow down with four filters.** Combine them freely — level (ERROR / WARN / INFO / DEBUG), a keyword, a time range, and a service. The keyword is case-insensitive by default; tick **Case sensitive** to match exactly.

**See the shape of the file.** Total rows, matched rows, error rate, and the time span stay in view, along with a count of lines that could not be parsed.

**Let the charts point you to the problem.**

- **Time histogram** — stacked levels with an error-rate line. Drag across it to pick a time range.
- **Service × time heatmap** — the 10 noisiest services. Switch the coloring between error rate and log volume, and drag the legend handles to dim everything outside a range you care about. Click a cell, or box-select an area.
- **Error waveform** — errors plotted per second, spikes intact: a one-second burst stays visible even in a million-point file.
- **Level bar** — click a segment to turn that level on or off.

**Follow the trail.** Every chart and the list share one filter state, so a single click narrows the whole view at once. Click a log line and its time bucket and service light up together — plus a **bucket detail** panel with the top services in that time bucket and the trend around it. In the nebula navigator, hover a point to see which service and time bucket it stands for.

### Quick start

Requires **Node.js 18+**.

```bash
npm install     # install dependencies
npm run dev     # start the dev server (prints a local URL, e.g. http://localhost:5173)
```

Then **drag a log file onto the page**, or click **Open log file**.

### A typical session

1. **Drop the file in** and watch the parse progress.
2. **Get the lay of the land** — open the **nebula navigator**, a 3D point cloud of the whole log, and brush the cluster that looks off. It sets the same time and service filters as everything else.
3. **Or narrow the timeline** on the histogram, and brush a range.
4. **See which service lit up** on the heatmap, and click it.
5. **Check the level bar** to see which severity dominates.
6. **Click a line** to read the raw entry.

### Sample data

Reproducible fixtures live in `public/fixtures/`:

| File | Size |
| --- | --- |
| `sample-10k.ndjson` | 10,000 rows |
| `sample-100k.ndjson` | 100,000 rows |
| `sample-100k.csv` | 100,000 rows (CSV) |
| `sample-1m.ndjson` | 1,000,000 rows |

Regenerate them (same seed → same data):

```bash
npm run gen:fixtures
```

### Commands

```bash
npm run dev        # dev server
npm run build      # type check + production build into dist/
npm run preview    # serve the production build locally
npm test           # unit tests
npm run typecheck  # type check only
```

### License

[MIT](./LICENSE)

---

## 简体中文

### 它是什么

**sharp-log-lens 是一个跑在浏览器里的大日志查看器。** 指向你本机的一个大日志文件，立刻就能浏览——不上传、不登录、不依赖服务器。

它只解决一个场景：线上给你捞下来一份 50–100 MB 的日志，文本编辑器已经卡住，而上传到日志平台又要登录、审批，或者干脆有隐私顾虑。

### 给谁用

任何一个要处理线上故障的人——值班工程师、SRE、支持与测试。它要快速回答三个问题：

- 什么**时间**出的问题？
- 哪个**服务**出的问题？
- 具体是**哪几行**报错？

### 能做什么

**本地打开大文件。** 选择或拖入一个 NDJSON / CSV 文件，解析在你本机进行，文件不会离开你的设备；有进度显示，随时可取消。

**在百万行里自由移动。** 列表只渲染屏幕上可见的部分，100 万行的文件也能像刷信息流一样滚动。

**四个过滤条件，随便组合。** 级别（ERROR / WARN / INFO / DEBUG）、关键词、时间范围、服务。关键词默认大小写不敏感，勾选**区分大小写**即按原样匹配。

**一眼看清文件的状况。** 总行数、命中行数、错误率、时间跨度始终可见，另附无法解析的行数。

**让图表告诉你问题在哪。**

- **时间直方图** —— 堆叠级别 + 错误率折线，横向拖拽即可刷选一段时间。
- **服务 × 时间热力图** —— 错误最多的 10 个服务；着色指标可在**错误率 / 日志量**间切换，拖拽图例两端把手可把不关心的区间变灰。可点单元，也可矩形框选。
- **错误数波形** —— 按秒呈现错误数，毛刺不丢：哪怕文件里有百万个点，某一秒的突增也依然看得见。
- **级别构成条** —— 点某一段即可开关该级别。

**顺着线索走。** 所有图表与列表共用同一份过滤状态，一次点击就能收窄整个界面；点某一行日志，它所属的时间桶和服务会一起高亮，并在下方展开**选中桶详情**（该桶的 Top 服务 + 前后桶趋势）。星云导航器里把光标停在某个点上，会显示它代表的服务与时间桶。

### 快速开始

需要 **Node.js 18+**。

```bash
npm install     # 安装依赖
npm run dev     # 启动开发服务器（会打印本地地址，例如 http://localhost:5173）
```

然后把**日志文件拖到页面上**，或点击**打开日志文件**。

### 一次典型排查

1. **把文件拖进来**，看解析进度。
2. **先看全局** —— 打开**星云导航器**，它用 3D 点云铺开整份日志；直接框选看起来不对的那一团，它会写入和其它视图一致的时间、服务过滤条件。
3. **或者收窄时间线** —— 在直方图上拖拽刷选一段时间。
4. **在热力图上看到哪个服务变亮了**，点它。
5. **看级别构成条**，确认哪类错误最多。
6. **点某一行**，查看原始日志内容。

### 样例数据

`public/fixtures/` 里是可复现的样例：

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

### 常用命令

```bash
npm run dev        # 开发服务器
npm run build      # 类型检查 + 生产构建到 dist/
npm run preview    # 本地预览生产构建
npm test           # 单元测试
npm run typecheck  # 只做类型检查
```

### 许可证

[MIT](./LICENSE)
