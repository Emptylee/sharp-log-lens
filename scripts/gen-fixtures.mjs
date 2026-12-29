// 固定种子 fixtures 生成器（FR-018）
// 用固定随机种子生成可复现的日志样本，供开发、benchmark 与验收使用。
//
// 用法：npm run gen:fixtures
// 产出：public/fixtures/sample-10k.ndjson
//       public/fixtures/sample-100k.ndjson
//       public/fixtures/sample-1m.ndjson
//       public/fixtures/sample-100k.csv

import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'fixtures');

const SEED = 20261228; // 固定种子：改这里即可复现另一批数据
const SERVICES = [
  'api-gateway',
  'user-service',
  'order-service',
  'payment-service',
  'inventory-service',
  'search-service',
  'notification-service',
  'auth-service',
  'report-service',
  'cache-proxy',
  'scheduler',
  'file-service',
];

// 异常窗口（按时间轴比例）：窗口内错误率飙升、部分服务量激增
const WINDOWS = [
  { from: 0.18, to: 0.23 },
  { from: 0.54, to: 0.59 },
  { from: 0.81, to: 0.85 },
];

const START_MS = Date.UTC(2026, 0, 15, 0, 0, 0); // 固定起点，保证可复现
const AVG_INTERVAL_MS = 80; // 平均每条间隔

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const int = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));

function inWindow(ratio) {
  return WINDOWS.some((w) => ratio >= w.from && ratio <= w.to);
}

function pickLevel(rng, errorRate) {
  const r = rng();
  if (r < errorRate) return 'ERROR';
  if (r < errorRate + 0.06) return 'WARN';
  if (r < errorRate + 0.06 + 0.74) return 'INFO';
  return 'DEBUG';
}

const MSG = {
  ERROR: [
    (r) => `connection refused to ${pick(r, SERVICES)}`,
    (r) => `request timeout after ${int(r, 1000, 30000)}ms`,
    (r) => `upstream 502 from ${pick(r, SERVICES)}`,
    (r) => `disk write failed: no space left on device`,
    (r) => `failed to acquire lock on orders:${int(r, 1000, 9999)}`,
  ],
  WARN: [
    (r) => `slow query ${int(r, 200, 5000)}ms`,
    (r) => `retry ${int(r, 1, 3)}/3 for ${pick(r, SERVICES)}`,
    () => `cache miss ratio high`,
    () => `connection pool nearing limit`,
  ],
  INFO: [
    (r) => `handled request ${int(r, 100000, 999999)} in ${int(r, 1, 400)}ms`,
    (r) => `user ${int(r, 1, 5000)} login ok`,
    (r) => `job ${int(r, 1, 900)} finished`,
    (r) => `fetched ${int(r, 1, 500)} records`,
  ],
  DEBUG: [
    (r) => `payload size ${int(r, 64, 65536)} bytes`,
    () => `trace span started`,
    () => `cache hit for key`,
    (r) => `polling ${pick(r, SERVICES)}`,
  ],
};

// 每 N 行切换一次字段别名，覆盖 parse 的别名映射（timestamp|ts|time / level|severity|lvl / service|svc|logger / message|msg|text）
function buildLine(rng, i, tsMs, level, service, message) {
  const iso = new Date(tsMs).toISOString();
  const epochSec = Math.floor(tsMs / 1000);
  switch (i % 3) {
    case 0:
      return JSON.stringify({ timestamp: iso, level, service, message });
    case 1:
      return JSON.stringify({ ts: iso, severity: level.toLowerCase(), svc: service, msg: message });
    default:
      return JSON.stringify({ time: epochSec, lvl: level.toLowerCase(), logger: service, text: message });
  }
}

function csvEscape(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

async function writeChunked(stream, lines) {
  if (!stream.write(lines)) {
    await once(stream, 'drain');
  }
}

/**
 * 生成一份 NDJSON。
 * @param {string} file 目标文件名
 * @param {number} rows 行数
 * @param {number} seed 随机种子
 * @param {string} outDir 输出目录，默认 public/fixtures
 */
export async function generateNdjson(file, rows, seed = SEED, outDir = OUT_DIR) {
  const rng = mulberry32(seed);
  const out = join(outDir, file);
  const stream = createWriteStream(out);
  let buf = '';
  let written = 0;

  for (let i = 0; i < rows; i++) {
    const ratio = rows === 1 ? 0 : i / (rows - 1);
    const tsMs = Math.round(START_MS + i * AVG_INTERVAL_MS + (rng() - 0.5) * AVG_INTERVAL_MS);
    const hot = inWindow(ratio);
    const service = hot && rng() < 0.55 ? pick(rng, SERVICES.slice(0, 3)) : pick(rng, SERVICES);
    const level = pickLevel(rng, hot ? 0.3 : 0.02);
    const message = pick(rng, MSG[level])(rng);

    buf += buildLine(rng, i, tsMs, level, service, message) + '\n';
    written++;
    if (buf.length > 1 << 20) {
      await writeChunked(stream, buf);
      buf = '';
    }
  }
  if (buf) await writeChunked(stream, buf);
  stream.end();
  await once(stream, 'finish');
  return { file, rows: written };
}

/**
 * 生成一份 CSV（统一字段名，便于验证另一种解析路径）。
 */
export async function generateCsv(file, rows, seed = SEED, outDir = OUT_DIR) {
  const rng = mulberry32(seed + 1);
  const out = join(outDir, file);
  const stream = createWriteStream(out);
  await writeChunked(stream, 'timestamp,level,service,message\n');

  let buf = '';
  for (let i = 0; i < rows; i++) {
    const ratio = rows === 1 ? 0 : i / (rows - 1);
    const tsMs = Math.round(START_MS + i * AVG_INTERVAL_MS + (rng() - 0.5) * AVG_INTERVAL_MS);
    const hot = inWindow(ratio);
    const service = hot && rng() < 0.55 ? pick(rng, SERVICES.slice(0, 3)) : pick(rng, SERVICES);
    const level = pickLevel(rng, hot ? 0.3 : 0.02);
    const message = pick(rng, MSG[level])(rng);

    buf +=
      [new Date(tsMs).toISOString(), level, service, csvEscape(message)].join(',') + '\n';
    if (buf.length > 1 << 20) {
      await writeChunked(stream, buf);
      buf = '';
    }
  }
  if (buf) await writeChunked(stream, buf);
  stream.end();
  await once(stream, 'finish');
  return { file, rows };
}

/** 供校验脚本复用：导出目标目录与固定种子 */
export { OUT_DIR, SEED };

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const t0 = Date.now();
  const results = [];
  results.push(await generateNdjson('sample-10k.ndjson', 10_000));
  results.push(await generateNdjson('sample-100k.ndjson', 100_000));
  results.push(await generateNdjson('sample-1m.ndjson', 1_000_000));
  results.push(await generateCsv('sample-100k.csv', 100_000));
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  for (const r of results) {
    console.log(`✓ ${r.file}  ${r.rows.toLocaleString()} 行`);
  }
  console.log(`完成，用时 ${secs}s，输出目录：public/fixtures/`);
}

// 仅在作为入口直接运行时才生成；被 import 时只暴露生成函数（供校验脚本复用）
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
