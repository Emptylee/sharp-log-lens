// 命中求值（FR-005~008 / spec §5）
// 输入 ColumnStore + filterState，输出命中行的原始下标列表（升序）。
//
// 与 plan §5「输出 Uint8Array 命中位图」的一处偏差说明：
// 虚拟列表需要「命中序 ↔ 原始序」的映射（见 plan §5 LogList 职责），位图做不到 O(1) 直取，
// 还要再配一张 rank 表；而聚合只需要遍历命中行。故这里直接产出紧凑下标数组，
// 一份结构同时满足列表与聚合，省掉位图 + rank 表的并行表示。
import { decodeMessage, LEVEL_ERROR, LEVEL_LABELS, type ColumnStore, type LevelCode } from './columnar';
import type { FilterState, Level } from '../store/filterStore';

export interface HitResult {
  /** 命中行的原始下标，升序；长度 = hitCount */
  indices: Uint32Array;
  hitCount: number;
  /** 命中行中的 ERROR 条数，用于错误率统计 */
  errorCount: number;
}

/** 级别标签 → 级别码，从 LEVEL_LABELS 派生以保持单一来源 */
const LEVEL_CODE = Object.fromEntries(
  LEVEL_LABELS.map((label, code) => [label, code]),
) as Record<Level, LevelCode>;

const EMPTY_HITS: HitResult = { indices: new Uint32Array(0), hitCount: 0, errorCount: 0 };

export interface ComputeHitsOptions {
  /**
   * 计算时忽略级别条件（spec §5.6）：级别构成条专用，
   * 否则取消勾选某级别后它会从构成条里消失，无法再次点选恢复。
   */
  ignoreLevels?: boolean;
}

/**
 * 求四类条件的交集（spec §5.2）。
 * - levels 为空集合 = 零命中（AC-3.1）
 * - keyword 空串 = 不限制；否则对 message 做大小写不敏感的子串匹配（spec §5.4）
 * - timeFrom / timeTo 任一为 null 表示该端不限制；无时间戳行在有时间过滤时不命中（spec §7）
 * - service 为 null = 不限制
 */
export function computeHits(
  store: ColumnStore,
  filter: FilterState,
  options: ComputeHitsOptions = {},
): HitResult {
  const ignoreLevels = options.ignoreLevels === true;

  if (!ignoreLevels && filter.levels.size === 0) return EMPTY_HITS;

  const levelMask = [ignoreLevels, ignoreLevels, ignoreLevels, ignoreLevels];
  if (!ignoreLevels) {
    for (const level of filter.levels) levelMask[LEVEL_CODE[level]] = true;
  }

  const keyword = filter.keyword.length === 0 ? null : filter.keyword.toLowerCase();
  const serviceId = filter.service === null ? -1 : store.serviceNames.indexOf(filter.service);
  // 选了服务名但数据里没有该服务 → 零命中，不必遍历
  if (filter.service !== null && serviceId < 0) return EMPTY_HITS;

  const { count, levels, serviceIds, timestamps } = store;
  const from = filter.timeFrom;
  const to = filter.timeTo;
  const hasTimeFilter = from !== null || to !== null;

  const indices = new Uint32Array(count);
  let hitCount = 0;
  let errorCount = 0;

  for (let i = 0; i < count; i++) {
    const level = levels[i];
    if (!levelMask[level]) continue;
    if (serviceId >= 0 && serviceIds[i] !== serviceId) continue;

    if (hasTimeFilter) {
      const ts = timestamps[i];
      if (Number.isNaN(ts)) continue;
      if (from !== null && ts < from) continue;
      if (to !== null && ts > to) continue;
    }

    // 关键词是唯一需要解码消息的路径；无关键词时整轮只碰 TypedArray（spec §6 过滤 ≤200ms）
    if (keyword !== null && decodeMessage(store, i).toLowerCase().indexOf(keyword) === -1) continue;

    indices[hitCount++] = i;
    if (level === LEVEL_ERROR) errorCount++;
  }

  return {
    indices: hitCount === count ? indices : indices.slice(0, hitCount),
    hitCount,
    errorCount,
  };
}
