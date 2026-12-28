// 数据集状态：持有解析产物 ColumnStore 与解析进度（FR-003 的主线程侧）
// 与 filterStore 分工：这里放「数据」，filterStore 放「过滤条件」。
import { create } from 'zustand';
import type { ColumnStore } from '../data/columnar';
import { parseFile, type ParseHandle } from '../data/loader';
import type { ParseProgress } from '../worker/protocol';

export type DatasetStatus = 'idle' | 'parsing' | 'ready' | 'cancelled' | 'error';

export interface DatasetState {
  fileName: string | null;
  fileSize: number;
  status: DatasetStatus;
  progress: ParseProgress | null;
  store: ColumnStore | null;
  elapsedMs: number;
  error: string | null;
}

interface DatasetActions {
  load(file: File): void;
  cancel(): void;
  reset(): void;
}

export type DatasetStore = DatasetState & DatasetActions;

function initialState(): DatasetState {
  return {
    fileName: null,
    fileSize: 0,
    status: 'idle',
    progress: null,
    store: null,
    elapsedMs: 0,
    error: null,
  };
}

/** 当前进行中的解析句柄；放在 store 外，避免它被当作响应式状态 */
let activeHandle: ParseHandle | null = null;

export const useDatasetStore = create<DatasetStore>((set) => ({
  ...initialState(),

  load(file) {
    // 新文件取代旧任务：先取消旧的，旧的回调会因 activeHandle 已变而自行作废
    activeHandle?.cancel();
    activeHandle = null;

    set({
      fileName: file.name,
      fileSize: file.size,
      status: 'parsing',
      progress: { bytesRead: 0, totalBytes: file.size, rows: 0 },
      store: null,
      elapsedMs: 0,
      error: null,
    });

    const handle = parseFile(file, (progress) => set({ progress }));
    activeHandle = handle;

    void handle.done
      .then((result) => {
        if (activeHandle !== handle) return;
        activeHandle = null;

        if (result === null) {
          // AC-1.4：取消后不残留半解析状态
          set({ status: 'cancelled', store: null, progress: null });
          return;
        }

        set({
          status: 'ready',
          store: result.store,
          elapsedMs: result.elapsedMs,
          progress: { bytesRead: file.size, totalBytes: file.size, rows: result.store.count },
        });
      })
      .catch((error: unknown) => {
        if (activeHandle !== handle) return;
        activeHandle = null;
        set({
          status: 'error',
          store: null,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  },

  cancel() {
    activeHandle?.cancel();
  },

  reset() {
    activeHandle?.cancel();
    activeHandle = null;
    set(initialState());
  },
}));
