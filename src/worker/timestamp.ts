// 时间戳嗅探（spec §4.2 Q1）：支持 epoch 毫秒 / epoch 秒 / ISO 8601，其余归入「无时间戳」

/** 纯数字串判定，避免 "2026-01-15" 之类的日期串落入数值分支 */
const NUMERIC_RE = /^[+-]?\d+(\.\d+)?$/;

/**
 * 秒与毫秒的分界：1e11。
 * - 以秒计：1e11 秒 ≈ 公元 5138 年（现代时间约 1.7e9）
 * - 以毫秒计：1e11 毫秒 ≈ 1973-03-03（现代时间约 1.7e12）
 * 已知代价：1973-03-03 之前的毫秒值会被误判为秒，实际日志场景可忽略。
 */
const SECOND_MS_THRESHOLD = 1e11;

function fromNumber(n: number): number {
  if (!Number.isFinite(n) || n === 0) return NaN;
  const abs = Math.abs(n);
  return abs < SECOND_MS_THRESHOLD ? n * 1000 : n;
}

/**
 * 把任意字段值解析为 epoch ms。
 * @returns 有效毫秒时间戳；无法识别时为 NaN（计入 noTimestampCount）
 */
export function sniffTimestamp(value: unknown): number {
  if (typeof value === 'number') return fromNumber(value);

  if (typeof value === 'string') {
    const s = value.trim();
    if (s === '') return NaN;
    if (NUMERIC_RE.test(s)) return fromNumber(Number(s));
    const parsed = Date.parse(s);
    return Number.isNaN(parsed) ? NaN : parsed;
  }

  return NaN;
}
