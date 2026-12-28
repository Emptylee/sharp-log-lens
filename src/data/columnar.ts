// 列式存储：大日志的性能核心（plan §3，决策点 D1）
//
// 相对 plan §3 的两处按 spec 修正（spec 是唯一事实来源）：
// 1. 级别只取 0~3。spec §5.3 规定「无法识别 → INFO 并计入未知级别计数」，
//    因此不设独立的 UNKNOWN 值，未知情况统一用 unknownLevelCount 统计。
// 2. 新增 unknownLevelCount 字段，满足 spec §5.3「该计数在 UI 可见」。

export const LEVEL_ERROR = 0;
export const LEVEL_WARN = 1;
export const LEVEL_INFO = 2;
export const LEVEL_DEBUG = 3;

export type LevelCode = 0 | 1 | 2 | 3;

export const LEVEL_LABELS = ['ERROR', 'WARN', 'INFO', 'DEBUG'] as const;

/** 级别配色：与 styles/app.css 的 .log-level-* 保持一致，供 ECharts / 构成条复用 */
export const LEVEL_COLORS = ['#ff6b6b', '#f2b544', '#59b0ff', '#8b93a1'] as const;

export interface ColumnStore {
  count: number;
  /** epoch ms；NaN 表示该行无有效时间戳 */
  timestamps: Float64Array;
  /** 0=ERROR 1=WARN 2=INFO 3=DEBUG */
  levels: Uint8Array;
  /** 指向 serviceNames 的下标 */
  serviceIds: Uint16Array;
  serviceNames: string[];
  /** UTF-8 字节池，变长消息共用 */
  messagePool: Uint8Array;
  /** 长度 count + 1；第 i 条消息占据 [offsets[i], offsets[i+1]) */
  messageOffsets: Uint32Array;
  /** 解析失败行数（spec §4.2：不丢弃、不中断） */
  unparsedCount: number;
  /** 级别缺失或无法识别、已归入 INFO 的行数（spec §5.3） */
  unknownLevelCount: number;
  /** 无有效时间戳、不参与分桶的行数（spec §7） */
  noTimestampCount: number;
  /** 有效时间戳的跨度；全无时间戳时为 null */
  timeRange: { min: number; max: number } | null;
  /** 时间分桶数，60~200 自适应（spec §5.1）；由聚合阶段确定 */
  buckets: number;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** 按需解码第 index 条消息：只有可视行会被调用，避免百万行一次性解码 */
export function decodeMessage(store: ColumnStore, index: number): string {
  const start = store.messageOffsets[index];
  const end = store.messageOffsets[index + 1];
  if (start === end) return '';
  return decoder.decode(store.messagePool.subarray(start, end));
}

export function emptyColumnStore(): ColumnStore {
  return {
    count: 0,
    timestamps: new Float64Array(0),
    levels: new Uint8Array(0),
    serviceIds: new Uint16Array(0),
    serviceNames: [],
    messagePool: new Uint8Array(0),
    messageOffsets: new Uint32Array(1),
    unparsedCount: 0,
    unknownLevelCount: 0,
    noTimestampCount: 0,
    timeRange: null,
    buckets: 60,
  };
}

// ---------------------------------------------------------------------------
// 列写入器：流式解析期间用分块 TypedArray 积累，结束时一次性拼成连续列
// ---------------------------------------------------------------------------

const CHUNK = 1 << 16; // 每块 65536 行
/** Uint16Array 的服务索引上限（plan §3 决策点 D2） */
const MAX_SERVICES = 65535;

export interface LogRowInput {
  /** epoch ms；NaN = 无时间戳 */
  timestamp: number;
  levelCode: LevelCode;
  /** 该行级别是否为「无法识别」（spec §5.3） */
  unknownLevel: boolean;
  service: string;
  message: string;
}

export interface ColumnBuilder {
  add(row: LogRowInput): void;
  /** 计入一行解析失败（spec §4.2） */
  addUnparsed(): void;
  /** 当前已写入的行数，用于进度上报 */
  rowCount(): number;
  finish(): ColumnStore;
}

export function createColumnBuilder(): ColumnBuilder {
  const tsChunks: Float64Array[] = [];
  const lvChunks: Uint8Array[] = [];
  const svcChunks: Uint16Array[] = [];
  const offChunks: Uint32Array[] = [];

  let ts = new Float64Array(CHUNK);
  let lv = new Uint8Array(CHUNK);
  let svc = new Uint16Array(CHUNK);
  let off = new Uint32Array(CHUNK + 1);
  let inChunk = 0;
  let total = 0;

  let pool = new Uint8Array(CHUNK);
  let poolLen = 0;

  const serviceNames: string[] = [];
  const serviceIndex = new Map<string, number>();

  let unparsedCount = 0;
  let unknownLevelCount = 0;
  let noTimestampCount = 0;
  let minTs = Infinity;
  let maxTs = -Infinity;

  function growPool(minCapacity: number): void {
    let cap = pool.length === 0 ? CHUNK : pool.length;
    while (cap < minCapacity) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(pool.subarray(0, poolLen));
    pool = next;
  }

  function internService(rawName: string): number {
    // 服务数超上限时统一归入 unknown，保证索引不溢出 Uint16（plan §3 D2）
    const name = serviceNames.length >= MAX_SERVICES ? 'unknown' : rawName;
    const hit = serviceIndex.get(name);
    if (hit !== undefined) return hit;
    const id = serviceNames.length;
    serviceNames.push(name);
    serviceIndex.set(name, id);
    return id;
  }

  function flushChunk(): void {
    if (inChunk === 0) return;
    tsChunks.push(ts);
    lvChunks.push(lv);
    svcChunks.push(svc);
    offChunks.push(off);
    ts = new Float64Array(CHUNK);
    lv = new Uint8Array(CHUNK);
    svc = new Uint16Array(CHUNK);
    off = new Uint32Array(CHUNK + 1);
    inChunk = 0;
  }

  return {
    add(row) {
      if (inChunk === CHUNK) flushChunk();
      if (inChunk === 0) off[0] = poolLen; // 承接上一块的全局偏移

      ts[inChunk] = row.timestamp;
      lv[inChunk] = row.levelCode;
      svc[inChunk] = internService(row.service);

      if (row.message.length > 0) {
        // UTF-8 最坏情况下 1 个 UTF-16 码元最多 3 字节；用 encodeInto 避免逐条分配
        const need = poolLen + row.message.length * 3 + 3;
        if (need > pool.length) growPool(need);
        const written = encoder.encodeInto(row.message, pool.subarray(poolLen)).written;
        poolLen += written;
      }

      inChunk++;
      total++;
      off[inChunk] = poolLen;

      if (row.unknownLevel) unknownLevelCount++;
      if (Number.isNaN(row.timestamp)) {
        noTimestampCount++;
      } else {
        if (row.timestamp < minTs) minTs = row.timestamp;
        if (row.timestamp > maxTs) maxTs = row.timestamp;
      }
    },

    addUnparsed() {
      unparsedCount++;
    },

    rowCount() {
      return total;
    },

    finish() {
      flushChunk();

      const outTs = new Float64Array(total);
      const outLv = new Uint8Array(total);
      const outSvc = new Uint16Array(total);
      const outOff = new Uint32Array(total + 1);

      let p = 0;
      for (let c = 0; c < tsChunks.length; c++) {
        const n = Math.min(CHUNK, total - p);
        if (n <= 0) break;
        outTs.set(tsChunks[c].subarray(0, n), p);
        outLv.set(lvChunks[c].subarray(0, n), p);
        outSvc.set(svcChunks[c].subarray(0, n), p);
        outOff.set(offChunks[c].subarray(0, n + 1), p);
        p += n;
      }

      // 复制到精确长度的独立 buffer，避免把翻倍扩容的余量一起 transfer
      const outPool = new Uint8Array(poolLen);
      outPool.set(pool.subarray(0, poolLen));

      return {
        count: total,
        timestamps: outTs,
        levels: outLv,
        serviceIds: outSvc,
        serviceNames,
        messagePool: outPool,
        messageOffsets: outOff,
        unparsedCount,
        unknownLevelCount,
        noTimestampCount,
        timeRange: minTs <= maxTs ? { min: minTs, max: maxTs } : null,
        buckets: 60,
      };
    },
  };
}
