// NDJSON 解析（spec §4.2 字段别名映射）
// 字段别名表在此定义，CSV 解析器复用同一套映射（spec §4.2「按列名做同样的别名映射」）。
import type { ColumnBuilder } from '../data/columnar';
import { normalizeLevel } from './level';
import { sniffTimestamp } from './timestamp';

export type Field = 'timestamp' | 'level' | 'service' | 'message';

const ALIASES: Record<Field, readonly string[]> = {
  timestamp: ['timestamp', 'time', 'ts'],
  level: ['level', 'severity', 'lvl'],
  service: ['service', 'svc', 'logger', 'app'],
  message: ['message', 'msg', 'text'],
};

const ALIAS_INDEX = new Map<string, Field>();
for (const field of Object.keys(ALIASES) as Field[]) {
  for (const alias of ALIASES[field]) ALIAS_INDEX.set(alias, field);
}

/** 查字段名对应的语义字段；兼容表头首字母大写等写法 */
export function lookupField(key: string): Field | undefined {
  const direct = ALIAS_INDEX.get(key);
  if (direct !== undefined) return direct;
  const lower = key.toLowerCase();
  return lower === key ? undefined : ALIAS_INDEX.get(lower);
}

/** 逐块喂入文本的解析器接口 */
export interface LineParser {
  /** @param isLast 最后一块置 true，用于处理没有换行符收尾的残行 */
  push(text: string, isLast: boolean): void;
}

function toMessageString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function createNdjsonParser(builder: ColumnBuilder): LineParser {
  let carry = '';

  function handleLine(line: string): void {
    const text = line.trim();
    if (text.length === 0) return; // 空行不计入未解析

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      builder.addUnparsed();
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      builder.addUnparsed();
      return;
    }

    const record = parsed as Record<string, unknown>;
    let tsRaw: unknown;
    let levelRaw: unknown;
    let serviceRaw: unknown;
    let messageRaw: unknown;

    for (const key in record) {
      const field = lookupField(key);
      if (field === undefined) continue;
      if (field === 'timestamp') {
        if (tsRaw === undefined) tsRaw = record[key];
      } else if (field === 'level') {
        if (levelRaw === undefined) levelRaw = record[key];
      } else if (field === 'service') {
        if (serviceRaw === undefined) serviceRaw = record[key];
      } else if (messageRaw === undefined) {
        messageRaw = record[key];
      }
    }

    const level = normalizeLevel(levelRaw);
    const service = serviceRaw === null || serviceRaw === undefined || serviceRaw === '' ? 'unknown' : String(serviceRaw);

    builder.add({
      timestamp: sniffTimestamp(tsRaw),
      levelCode: level.code,
      unknownLevel: level.unknown,
      service,
      message: toMessageString(messageRaw),
    });
  }

  return {
    push(text, isLast) {
      const data = carry + text;
      let start = 0;
      for (;;) {
        const nl = data.indexOf('\n', start);
        if (nl === -1) break;
        handleLine(data.slice(start, nl));
        start = nl + 1;
      }
      carry = data.slice(start);
      if (isLast && carry.length > 0) {
        handleLine(carry);
        carry = '';
      }
    },
  };
}
