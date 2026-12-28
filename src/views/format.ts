// 时间格式化的单一来源（列表、图表坐标轴、过滤面板共用）

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** 列表用：完整到毫秒；无时间戳返回占位符 */
export function formatTime(ts: number): string {
  if (Number.isNaN(ts)) return '—';
  const d = new Date(ts);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

/** 图表坐标轴用：短一些，避免桶多时标签互相压盖 */
export function formatBucketLabel(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** <input type="datetime-local"> 取值：本地时间，不带时区后缀 */
export function toDateTimeLocalValue(ts: number): string {
  const d = new Date(ts);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** 解析 <input type="datetime-local">，按本地时间理解；无效输入返回 null（= 该端不限制） */
export function parseDateTimeLocalValue(value: string): number | null {
  if (value === '') return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}
