// 解析 Worker（FR-001~003 + AC-1.1/1.4）
// 流式分块读取 → 分块解析 → 逐块填充列式缓冲 → Transferable 零拷贝回传
import { createColumnBuilder, type ColumnStore } from '../data/columnar';
import { createCsvParser } from './parse-csv';
import { createNdjsonParser } from './parse-ndjson';
import type { WorkerRequest, WorkerResponse } from './protocol';

// DedicatedWorkerGlobalScope 不在当前 tsconfig 的 lib 内，这里只声明用到的最小接口
interface WorkerScope {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

/** 进度上报节流间隔：避免每块都 postMessage 造成主线程空转 */
const PROGRESS_INTERVAL_MS = 150;

let cancelled = false;

ctx.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (message.type === 'parse') {
    void runParse(message.file);
  }
};

/** 收集需要转移的 ArrayBuffer，使其在主线程零拷贝落位 */
function collectBuffers(store: ColumnStore): Transferable[] {
  const buffers = new Set<ArrayBuffer>();
  buffers.add(store.timestamps.buffer as ArrayBuffer);
  buffers.add(store.levels.buffer as ArrayBuffer);
  buffers.add(store.serviceIds.buffer as ArrayBuffer);
  buffers.add(store.messagePool.buffer as ArrayBuffer);
  buffers.add(store.messageOffsets.buffer as ArrayBuffer);
  return [...buffers];
}

async function runParse(file: File): Promise<void> {
  cancelled = false;
  const startedAt = performance.now();

  const builder = createColumnBuilder();
  const parser = /\.csv$/i.test(file.name) ? createCsvParser(builder) : createNdjsonParser(builder);
  const decoder = new TextDecoder();
  const reader = file.stream().getReader();

  let bytesRead = 0;
  let lastReport = 0;

  try {
    for (;;) {
      if (cancelled) {
        ctx.postMessage({ type: 'cancelled' });
        return;
      }

      // 每次 await 都会让出事件循环，cancel 消息得以在下一次读取前生效
      const { done, value } = await reader.read();
      if (done) break;

      bytesRead += value.byteLength;
      parser.push(decoder.decode(value, { stream: true }), false);

      const now = performance.now();
      if (now - lastReport >= PROGRESS_INTERVAL_MS) {
        lastReport = now;
        ctx.postMessage({
          type: 'progress',
          progress: { bytesRead, totalBytes: file.size, rows: builder.rowCount() },
        });
      }
    }

    // 冲刷解码器内部的残余字节，并处理最后一行
    parser.push(decoder.decode(), true);
  } catch (error) {
    ctx.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return;
  }

  if (cancelled) {
    ctx.postMessage({ type: 'cancelled' });
    return;
  }

  const store = builder.finish();
  ctx.postMessage(
    { type: 'progress', progress: { bytesRead: file.size, totalBytes: file.size, rows: store.count } },
  );
  ctx.postMessage({ type: 'done', store, elapsedMs: performance.now() - startedAt }, collectBuffers(store));
}
