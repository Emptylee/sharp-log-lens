// 解析 Worker 与主线程之间的消息协议（T107）
import type { ColumnStore } from '../data/columnar';

export interface ParseProgress {
  bytesRead: number;
  totalBytes: number;
  rows: number;
}

export type WorkerRequest = { type: 'parse'; file: File } | { type: 'cancel' };

export type WorkerResponse =
  | { type: 'progress'; progress: ParseProgress }
  | { type: 'done'; store: ColumnStore; elapsedMs: number }
  | { type: 'error'; message: string }
  | { type: 'cancelled' };
