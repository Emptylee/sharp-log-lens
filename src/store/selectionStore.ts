// 行选中 / 高亮（AC-7.1）
// 与 filterStore 分开：选中只影响「高亮」，不改变过滤结果，不是第二条过滤更新路径（FR-014）。
import { create } from 'zustand';

export interface RowSelection {
  /** 原始行下标 */
  rowIndex: number;
  /** 所属时间桶下标；-1 = 无时间戳，不参与高亮 */
  bucket: number;
  service: string;
}

interface SelectionStore {
  selection: RowSelection | null;
  select(selection: RowSelection): void;
  clear(): void;
}

export const useSelectionStore = create<SelectionStore>((set) => ({
  selection: null,
  select: (selection) => set({ selection }),
  clear: () => set({ selection: null }),
}));
