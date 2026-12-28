// 主线程侧的解析编排（T107）：创建 Worker、转发进度、支持取消
import type { ColumnStore } from './columnar';
import type { ParseProgress, WorkerRequest, WorkerResponse } from '../worker/protocol';

export interface ParseResult {
  store: ColumnStore;
  elapsedMs: number;
}

export interface ParseHandle {
  /** 解析完成返回结果；被取消返回 null（AC-1.4） */
  done: Promise<ParseResult | null>;
  cancel(): void;
}

export function parseFile(file: File, onProgress: (progress: ParseProgress) => void): ParseHandle {
  // 用 URL 形式交给 Vite 打包，保证 Worker 独立成 chunk
  const worker = new Worker(new URL('../worker/parse.worker.ts', import.meta.url), { type: 'module' });

  let settled = false;
  let cancelled = false;

  const done = new Promise<ParseResult | null>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      if (settled) return;
      switch (message.type) {
        case 'progress':
          onProgress(message.progress);
          break;
        case 'done':
          settled = true;
          worker.terminate();
          resolve({ store: message.store, elapsedMs: message.elapsedMs });
          break;
        case 'cancelled':
          settled = true;
          worker.terminate();
          resolve(null);
          break;
        case 'error':
          settled = true;
          worker.terminate();
          reject(new Error(message.message));
          break;
      }
    };

    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(new Error(event.message || 'Worker 解析异常'));
    };
  });

  // 消息处理器就绪后再下发任务，避免错过首批进度上报
  const request: WorkerRequest = { type: 'parse', file };
  worker.postMessage(request);

  return {
    done,
    cancel() {
      if (settled || cancelled) return;
      cancelled = true;
      const cancelRequest: WorkerRequest = { type: 'cancel' };
      worker.postMessage(cancelRequest);
    },
  };
}
