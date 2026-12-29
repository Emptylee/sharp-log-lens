// 固定种子可复现性校验（T401 / FR-018 / AC-9.1）
//
// 做法：用同一套生成函数，把全部 fixtures 重新生成到一个临时目录，
// 再与 public/fixtures 里的既有文件逐字节比对（SHA-256）。
// 完全一致 => 生成器确定，任何人重跑都得到同一份数据。
//
// 用法：npm run gen:verify
// 退出码：0 全部一致；1 有任何不一致或文件缺失。
//
// 说明：public/fixtures 不进版本库（体积原因），因此这份校验就是
// 「同样种子 → 同样数据集」的唯一权威证据。

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generateCsv, generateNdjson, OUT_DIR } from './gen-fixtures.mjs';

const TMP_DIR = join(tmpdir(), `sharp-log-lens-fixtures-verify-${process.pid}`);

/** 与 gen-fixtures.mjs 的 main() 保持一致的清单 */
const PLAN = [
  { kind: 'ndjson', file: 'sample-10k.ndjson', rows: 10_000 },
  { kind: 'ndjson', file: 'sample-100k.ndjson', rows: 100_000 },
  { kind: 'ndjson', file: 'sample-1m.ndjson', rows: 1_000_000 },
  { kind: 'csv', file: 'sample-100k.csv', rows: 100_000 },
];

function sha256(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await mkdir(TMP_DIR, { recursive: true });
  let failed = 0;

  for (const item of PLAN) {
    const committed = join(OUT_DIR, item.file);
    if (!(await exists(committed))) {
      console.log(`✗ ${item.file.padEnd(20)} public/fixtures 中不存在（先跑 npm run gen:fixtures）`);
      failed++;
      continue;
    }

    if (item.kind === 'csv') {
      await generateCsv(item.file, item.rows, undefined, TMP_DIR);
    } else {
      await generateNdjson(item.file, item.rows, undefined, TMP_DIR);
    }

    const [a, b] = await Promise.all([sha256(committed), sha256(join(TMP_DIR, item.file))]);
    if (a === b) {
      console.log(`✓ ${item.file.padEnd(20)} ${a.slice(0, 16)}…`);
    } else {
      console.log(`✗ ${item.file.padEnd(20)} 不一致`);
      console.log(`    既有：${a}`);
      console.log(`    重算：${b}`);
      failed++;
    }
  }

  console.log('');
  if (failed === 0) {
    console.log(`AC-9.1 通过：${PLAN.length}/${PLAN.length} 份 fixtures 与固定种子重算结果逐字节一致。`);
  } else {
    console.log(`AC-9.1 未通过：${failed} 份不一致。生成器可能被改动，或 fixtures 已过期。`);
  }
  return failed;
}

main()
  .then(async (failed) => {
    await rm(TMP_DIR, { recursive: true, force: true });
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch(async (err) => {
    console.error(err);
    await rm(TMP_DIR, { recursive: true, force: true });
    process.exit(1);
  });
