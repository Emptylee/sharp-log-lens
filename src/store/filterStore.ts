// 全局唯一过滤状态（FR-014，spec §5.2）
// 约束：任何视图改动过滤条件都必须写回这一份状态，禁止每个图表各存一套。
import { create } from 'zustand';

export type Level = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';

/** 级别固定顺序：沿用 spec §5.3 的严重度排列 */
export const ALL_LEVELS: readonly Level[] = ['ERROR', 'WARN', 'INFO', 'DEBUG'];

export interface FilterState {
  /** 空集合 = 无命中（spec §5.2） */
  levels: Set<Level>;
  /** 空字符串 = 不限制 */
  keyword: string;
  /** 关键词是否区分大小写；默认 false（spec §5.4「默认大小写不敏感，可配置」） */
  caseSensitive: boolean;
  /** null = 不限制，单位 epoch ms */
  timeFrom: number | null;
  timeTo: number | null;
  /** null = 不限制 */
  service: string | null;
}

interface FilterActions {
  toggleLevel(level: Level): void;
  setLevels(levels: Level[]): void;
  setKeyword(keyword: string): void;
  setCaseSensitive(caseSensitive: boolean): void;
  setTimeRange(from: number | null, to: number | null): void;
  setService(service: string | null): void;
  reset(): void;
}

export type FilterStore = FilterState & FilterActions;

function initialFilterState(): FilterState {
  return {
    levels: new Set(ALL_LEVELS),
    keyword: '',
    caseSensitive: false,
    timeFrom: null,
    timeTo: null,
    service: null,
  };
}

export const useFilterStore = create<FilterStore>((set) => ({
  ...initialFilterState(),

  toggleLevel: (level) =>
    set((state) => {
      const levels = new Set(state.levels);
      if (levels.has(level)) {
        levels.delete(level);
      } else {
        levels.add(level);
      }
      return { levels };
    }),

  setLevels: (levels) => set({ levels: new Set(levels) }),

  setKeyword: (keyword) => set({ keyword }),

  setCaseSensitive: (caseSensitive) => set({ caseSensitive }),

  setTimeRange: (from, to) => set({ timeFrom: from, timeTo: to }),

  setService: (service) => set({ service }),

  reset: () => set(initialFilterState()),
}));

/** 订阅单个字段，避免无关字段变化触发重渲染 */
export const selectFilterState = (state: FilterStore): FilterState => ({
  levels: state.levels,
  keyword: state.keyword,
  caseSensitive: state.caseSensitive,
  timeFrom: state.timeFrom,
  timeTo: state.timeTo,
  service: state.service,
});
