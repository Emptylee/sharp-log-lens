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

/**
 * 判断字符串是否全为 ASCII（码位 < 0x80）。
 * 用于决定关键词能否走字节池快路径（见 `poolIncludesIgnoreCase`）。
 */
function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) >= 0x80) return false;
  }
  return true;
}

/** ASCII 大写 → 小写（仅处理 A-Z，其余原样） */
function asciiLower(byte: number): number {
  return byte >= 0x41 && byte <= 0x5a ? byte + 0x20 : byte;
}

/**
 * 在 UTF-8 字节池的 [start, end) 区间内做「区分大小写」子串查找（spec §5.4 的开关打开时）。
 *
 * 与 `poolIncludesIgnoreCase` 共用同一条前提：UTF-8 多字节序列里续字节恒为 0x80~0xBF、
 * 首字节恒 ≥ 0xC0，故 ASCII 字节绝不会出现在多字节字符内部，字节级匹配与字符级匹配等价。
 */
function poolIncludes(
  pool: Uint8Array,
  start: number,
  end: number,
  needle: Uint8Array,
): boolean {
  const n = needle.length;
  if (n === 0) return true;
  const last = end - n;
  const first = needle[0];
  outer: for (let i = start; i <= last; i++) {
    if (pool[i] !== first) continue;
    for (let k = 1; k < n; k++) {
      if (pool[i + k] !== needle[k]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * 在 UTF-8 字节池的 [start, end) 区间内做「大小写不敏感子串查找」。
 *
 * 为什么可以不先 `TextDecoder.decode` 成字符串：
 * UTF-8 的多字节序列中，续字节恒为 0x80~0xBF、首字节恒 ≥ 0xC0，
 * 因此 ASCII 字节（< 0x80）绝不会出现在多字节字符内部——
 * 对纯 ASCII 关键词做字节级匹配，与对字符做匹配完全等价。
 * 这一步跳过了「百万次 decode + toLowerCase + 字符串分配」，
 * 正是 spec §6「过滤响应 ≤200ms」的压力点（见 benchmark.md §6.3）。
 *
 * 已知局限：大小写折叠只覆盖 ASCII（A-Z）。消息里若含非 ASCII 大写字母
 * （如 É），字节快路径不会折叠；此时关键词若含非 ASCII 会走字符串回退路径。
 */
function poolIncludesIgnoreCase(
  pool: Uint8Array,
  start: number,
  end: number,
  needle: Uint8Array,
): boolean {
  const n = needle.length;
  if (n === 0) return true;
  const last = end - n;
  const first = needle[0];
  outer: for (let i = start; i <= last; i++) {
    if (asciiLower(pool[i]) !== first) continue;
    for (let k = 1; k < n; k++) {
      if (asciiLower(pool[i + k]) !== needle[k]) continue outer;
    }
    return true;
  }
  return false;
}

/** 把已小写的 ASCII 关键词转成字节序列 */
function asciiNeedle(keyword: string): Uint8Array {
  const out = new Uint8Array(keyword.length);
  for (let i = 0; i < keyword.length; i++) out[i] = keyword.charCodeAt(i);
  return out;
}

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
 * - keyword 空串 = 不限制；否则对 message 做子串匹配，
 *   默认大小写不敏感，`caseSensitive` 为 true 时区分大小写（spec §5.4）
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

  const caseSensitive = filter.caseSensitive;
  // 不敏感时先把关键词折叠为小写，与字节快路径的逐字节折叠口径一致
  const keyword =
    filter.keyword.length === 0
      ? null
      : caseSensitive
        ? filter.keyword
        : filter.keyword.toLowerCase();
  // ASCII 关键词走字节池快路径（跳过全量 decode）；含非 ASCII 时回退字符串路径
  const keywordNeedle = keyword !== null && isAscii(keyword) ? asciiNeedle(keyword) : null;
  // 字节扫描函数按开关二选一，避免在百万行循环里重复判断
  const scanPool = caseSensitive ? poolIncludes : poolIncludesIgnoreCase;
  const serviceId = filter.service === null ? -1 : store.serviceNames.indexOf(filter.service);
  // 选了服务名但数据里没有该服务 → 零命中，不必遍历
  if (filter.service !== null && serviceId < 0) return EMPTY_HITS;

  const { count, levels, serviceIds, timestamps, messagePool, messageOffsets } = store;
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

    // 关键词是唯一需要读取消息内容的路径：ASCII 关键词直接扫字节池，
    // 非 ASCII 才回退 decode（spec §6 过滤 ≤200ms，见 benchmark.md §6.3）
    if (keyword !== null) {
      const matched =
        keywordNeedle !== null
          ? scanPool(messagePool, messageOffsets[i], messageOffsets[i + 1], keywordNeedle)
          : caseSensitive
            ? decodeMessage(store, i).includes(keyword)
            : decodeMessage(store, i).toLowerCase().includes(keyword);
      if (!matched) continue;
    }

    indices[hitCount++] = i;
    if (level === LEVEL_ERROR) errorCount++;
  }

  return {
    indices: hitCount === count ? indices : indices.slice(0, hitCount),
    hitCount,
    errorCount,
  };
}
