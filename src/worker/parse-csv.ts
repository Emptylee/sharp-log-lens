// CSV 解析（spec §4.2：读取表头，按列名做与 NDJSON 相同的别名映射）
//
// 已知简化：支持引号包裹、引号内逗号与转义引号（""），但不支持引号内的换行符。
// 日志类 CSV 的消息字段极少包含换行，若确需支持可在 M4 边界打磨阶段补上。
import type { ColumnBuilder } from '../data/columnar';
import { normalizeLevel } from './level';
import { sniffTimestamp } from './timestamp';
import { lookupField, type Field, type LineParser } from './parse-ndjson';

/** 按 RFC 4180 的常见子集切分一行 CSV */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

export function createCsvParser(builder: ColumnBuilder): LineParser {
  let carry = '';
  /** 表头映射后的列语义；null 表示该列不参与解析 */
  let columns: (Field | null)[] | null = null;

  function handleHeader(line: string): void {
    columns = splitCsvLine(line).map((name) => lookupField(name.trim()) ?? null);
  }

  function handleRow(line: string): void {
    const cols = columns;
    if (cols === null) return;

    const cells = splitCsvLine(line);
    let tsRaw: string | undefined;
    let levelRaw: string | undefined;
    let serviceRaw: string | undefined;
    let messageRaw: string | undefined;

    for (let c = 0; c < cols.length; c++) {
      const field = cols[c];
      if (field === null) continue;
      const value = cells[c];
      if (value === undefined) continue;
      if (field === 'timestamp') {
        if (tsRaw === undefined) tsRaw = value;
      } else if (field === 'level') {
        if (levelRaw === undefined) levelRaw = value;
      } else if (field === 'service') {
        if (serviceRaw === undefined) serviceRaw = value;
      } else if (messageRaw === undefined) {
        messageRaw = value;
      }
    }

    const level = normalizeLevel(levelRaw);
    builder.add({
      timestamp: sniffTimestamp(tsRaw),
      levelCode: level.code,
      unknownLevel: level.unknown,
      service: serviceRaw === undefined || serviceRaw === '' ? 'unknown' : serviceRaw,
      message: messageRaw ?? '',
    });
  }

  return {
    push(text, isLast) {
      const data = carry + text;
      let start = 0;
      for (;;) {
        const nl = data.indexOf('\n', start);
        if (nl === -1) break;
        const line = data.slice(start, nl);
        if (line.trim().length > 0) {
          if (columns === null) handleHeader(line);
          else handleRow(line);
        }
        start = nl + 1;
      }
      carry = data.slice(start);
      if (isLast && carry.trim().length > 0) {
        if (columns === null) handleHeader(carry);
        else handleRow(carry);
        carry = '';
      }
    },
  };
}
