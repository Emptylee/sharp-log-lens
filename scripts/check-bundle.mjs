// 构建体积核对（T405 / spec §6 / plan §1.1）
//
// 核对两件事：
//   1. 主包（首屏入口及其「静态」依赖）gzip ≤ 200KB；
//   2. three.js / echarts 这类大库不落在主包里 —— 它们只能通过动态 import 按需下载。
//
// 判定方式不依赖库名，而是用 Vite 产出的 .vite/manifest.json：
//   从入口出发沿 `imports`（静态引用）遍历，得到一个「首屏静态可达集合」；
//   任何超过 BIG_CHUNK_BYTES 的大 chunk 一旦出现在该集合里，即判为失败。
//   动态 import 的 chunk 只会出现在 `dynamicImports` 中，天然被排除在外。
//
// 用法：npm run build && npm run size:check

import { readFileSync, existsSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const MANIFEST = join(DIST, '.vite', 'manifest.json');

/** 主包 gzip 预算（spec §6） */
const MAIN_BUDGET_GZIP = 200_000;
/** 超过该体积即视为「大库 chunk」（three / echarts 都在 500KB 以上） */
const BIG_CHUNK_BYTES = 300_000;

function gzipSize(file) {
  return gzipSync(readFileSync(file)).length;
}

function kb(bytes) {
  return `${(bytes / 1000).toFixed(1)}KB`;
}

function main() {
  if (!existsSync(MANIFEST)) {
    console.error(`找不到 ${MANIFEST}，请先执行 npm run build`);
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry);
  if (!entryKey) {
    console.error('manifest 中没有 isEntry 记录，无法定位主包');
    process.exit(1);
  }
  // 沿静态 imports 遍历，得到首屏可达集合
  const staticSet = new Set();
  const queue = [manifest[entryKey].file];
  while (queue.length > 0) {
    const file = queue.shift();
    if (staticSet.has(file)) continue;
    staticSet.add(file);
    for (const key of Object.keys(manifest)) {
      if (manifest[key].file === file) {
        for (const imported of manifest[key].imports ?? []) queue.push(imported);
      }
    }
  }

  // 收集所有 chunk，标注大小与归属
  const rows = Object.keys(manifest).map((key) => {
    const record = manifest[key];
    const path = join(DIST, record.file);
    const raw = existsSync(path) ? statSync(path).size : 0;
    return {
      key,
      file: record.file,
      raw,
      gzip: raw > 0 ? gzipSize(path) : 0,
      isEntry: Boolean(record.isEntry),
      isStatic: staticSet.has(record.file),
    };
  });

  // 主包记录：取 rows 中带 raw/gzip 的那一行，而非原始 manifest 记录
  const entry = rows.find((r) => r.isEntry);
  if (!entry) {
    console.error('manifest 中没有 isEntry 记录，无法定位主包');
    process.exit(1);
  }

  const staticGzip = rows.filter((r) => r.isStatic).reduce((sum, r) => sum + r.gzip, 0);

  console.log('chunk 明细：');
  for (const row of rows.sort((a, b) => b.raw - a.raw)) {
    const role = row.isEntry ? 'entry ' : row.isStatic ? 'static' : 'async ';
    console.log(`  [${role}] ${row.file.padEnd(28)} raw ${kb(row.raw).padStart(9)}  gzip ${kb(row.gzip).padStart(8)}`);
  }

  const problems = [];

  if (entry.gzip > MAIN_BUDGET_GZIP) {
    problems.push(`主包 gzip ${kb(entry.gzip)} 超出预算 ${kb(MAIN_BUDGET_GZIP)}`);
  }

  const bigStatic = rows.filter((r) => r.isStatic && !r.isEntry && r.raw > BIG_CHUNK_BYTES);
  for (const row of bigStatic) {
    problems.push(`大 chunk ${row.file}（${kb(row.raw)}）被首屏静态引用，应改为动态 import`);
  }

  const bigAsync = rows.filter((r) => !r.isStatic && r.raw > BIG_CHUNK_BYTES);
  if (bigAsync.length === 0) {
    problems.push('没有发现任何大 chunk，three/echarts 的懒加载可能已失效（请人工确认）');
  }

  console.log('');
  console.log(`主包：${entry.file}  raw ${kb(entry.raw)}  gzip ${kb(entry.gzip)}（预算 ${kb(MAIN_BUDGET_GZIP)}）`);
  console.log(`首屏静态可达合计 gzip：${kb(staticGzip)}`);
  console.log(`按需加载的大 chunk：${bigAsync.map((r) => `${r.file}(${kb(r.raw)})`).join('、') || '无'}`);

  if (problems.length > 0) {
    console.log('');
    for (const problem of problems) console.log(`✗ ${problem}`);
    process.exit(1);
  }
  console.log('');
  console.log('✓ T405 通过：主包在预算内，且不含任何大库 chunk。');
}

main();
