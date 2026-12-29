// 解析层可复现验证（对应 AC-1.2 / AC-1.4 背后的数据正确性）
// 重点覆盖最容易出错的环节：跨块残行、消息偏移拼接、别名映射、时间戳嗅探、级别归一化。
import { describe, expect, it } from 'vitest';
import {
  LEVEL_DEBUG,
  LEVEL_ERROR,
  LEVEL_INFO,
  LEVEL_WARN,
  createColumnBuilder,
  decodeMessage,
} from '../data/columnar';
import { normalizeLevel } from './level';
import { createCsvParser } from './parse-csv';
import { createNdjsonParser } from './parse-ndjson';
import { sniffTimestamp } from './timestamp';

/** 按固定字符宽度切块喂给 NDJSON 解析器，模拟流式读取 */
function parseNdjsonInChunks(text: string, chunkSize: number) {
  const builder = createColumnBuilder();
  const parser = createNdjsonParser(builder);
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    parser.push(text.slice(offset, offset + chunkSize), false);
  }
  parser.push('', true);
  return builder.finish();
}

const THREE_LINES = [
  '{"timestamp":"2026-01-15T00:00:00.000Z","level":"ERROR","service":"api","message":"boom"}',
  '{"ts":1768435200000,"severity":"warning","svc":"web","msg":"slow"}',
  '{"time":1768435201,"lvl":"debug","logger":"db","text":"query"}',
].join('\n');

describe('NDJSON 解析', () => {
  it('三种字段别名写法都能识别（spec §4.2）', () => {
    const store = parseNdjsonInChunks(THREE_LINES + '\n', THREE_LINES.length);

    expect(store.count).toBe(3);
    expect([...store.levels]).toEqual([LEVEL_ERROR, LEVEL_WARN, LEVEL_DEBUG]);
    expect(store.serviceNames).toEqual(['api', 'web', 'db']);
    expect([0, 1, 2].map((i) => decodeMessage(store, i))).toEqual(['boom', 'slow', 'query']);
  });

  it('逐字符切块与一次性解析结果一致（跨块残行）', () => {
    const whole = parseNdjsonInChunks(THREE_LINES + '\n', THREE_LINES.length + 1);
    const byte = parseNdjsonInChunks(THREE_LINES + '\n', 1);

    expect(byte.count).toBe(whole.count);
    expect([...byte.levels]).toEqual([...whole.levels]);
    expect([...byte.timestamps]).toEqual([...whole.timestamps]);
    expect([0, 1, 2].map((i) => decodeMessage(byte, i))).toEqual([0, 1, 2].map((i) => decodeMessage(whole, i)));
  });

  it('时间戳嗅探：ISO 8601 / epoch 毫秒 / epoch 秒', () => {
    const store = parseNdjsonInChunks(THREE_LINES + '\n', THREE_LINES.length);

    expect(store.timestamps[0]).toBe(Date.parse('2026-01-15T00:00:00.000Z'));
    expect(store.timestamps[1]).toBe(1768435200000);
    expect(store.timestamps[2]).toBe(1768435201000);
    expect(store.noTimestampCount).toBe(0);
    expect(store.timeRange).toEqual({
      min: Date.parse('2026-01-15T00:00:00.000Z'),
      max: 1768435201000,
    });
  });

  it('解析失败的行计入未解析、不中断后续行（spec §4.2）', () => {
    const text = ['{"message":"ok","service":"a"}', '这不是 JSON', '{"message":"still ok","service":"a"}'].join('\n');
    const store = parseNdjsonInChunks(text + '\n', 7);

    expect(store.count).toBe(2);
    expect(store.unparsedCount).toBe(1);
    expect(decodeMessage(store, 1)).toBe('still ok');
  });

  it('缺失时间戳与未知级别分别计数（spec §7 / §5.3）', () => {
    const store = parseNdjsonInChunks('{"message":"no time no level"}\n', 8);

    expect(store.count).toBe(1);
    expect(store.noTimestampCount).toBe(1);
    expect(store.unknownLevelCount).toBe(1);
    expect(store.levels[0]).toBe(LEVEL_INFO);
    expect(store.timeRange).toBeNull();
  });

  it('跨越 65536 行分块边界时消息偏移仍然连续', () => {
    const total = 70_000;
    const lines = new Array<string>(total);
    for (let i = 0; i < total; i++) {
      lines[i] = JSON.stringify({ timestamp: 1768435200000 + i, level: 'info', service: `svc${i % 3}`, message: `m${i}` });
    }

    const store = parseNdjsonInChunks(lines.join('\n') + '\n', 1 << 16);

    expect(store.count).toBe(total);
    expect(store.messageOffsets.length).toBe(total + 1);
    expect(decodeMessage(store, 0)).toBe('m0');
    expect(decodeMessage(store, 65_535)).toBe('m65535');
    expect(decodeMessage(store, 65_536)).toBe('m65536');
    expect(decodeMessage(store, total - 1)).toBe(`m${total - 1}`);
  });

  it('空行被忽略，不计入未解析', () => {
    const store = parseNdjsonInChunks('{"message":"a"}\n\n\n{"message":"b"}\n', 5);

    expect(store.count).toBe(2);
    expect(store.unparsedCount).toBe(0);
  });

  it('空文件：零行、零未解析、无时间范围，不抛错（spec §7）', () => {
    const ndjson = parseNdjsonInChunks('', 5);
    expect(ndjson.count).toBe(0);
    expect(ndjson.unparsedCount).toBe(0);
    expect(ndjson.serviceNames).toEqual([]);
    expect(ndjson.timeRange).toBeNull();

    const csvBuilder = createColumnBuilder();
    const csv = createCsvParser(csvBuilder);
    csv.push('', true);
    const csvStore = csvBuilder.finish();
    expect(csvStore.count).toBe(0);
    expect(csvStore.serviceNames).toEqual([]);
  });
});

describe('CSV 解析', () => {
  it('表头别名映射 + 引号内逗号与转义引号', () => {
    const csv = [
      'Time,Level,Service,Message',
      '2026-01-15T00:00:00.000Z,ERROR,api,"boom, with comma"',
      '2026-01-15T00:00:01.000Z,info,web,"he said ""hi"""',
    ].join('\n');

    const builder = createColumnBuilder();
    const parser = createCsvParser(builder);
    parser.push(csv, true);
    const store = builder.finish();

    expect(store.count).toBe(2);
    expect([...store.levels]).toEqual([LEVEL_ERROR, LEVEL_INFO]);
    expect(store.serviceNames).toEqual(['api', 'web']);
    expect(decodeMessage(store, 0)).toBe('boom, with comma');
    expect(decodeMessage(store, 1)).toBe('he said "hi"');
    expect(store.timestamps[1]).toBe(Date.parse('2026-01-15T00:00:01.000Z'));
  });
});

describe('时间戳与级别原语', () => {
  it('sniffTimestamp 覆盖各分支', () => {
    expect(sniffTimestamp(1768435200000)).toBe(1768435200000);
    expect(sniffTimestamp(1768435200)).toBe(1768435200000);
    expect(sniffTimestamp('1768435200')).toBe(1768435200000);
    expect(sniffTimestamp('2026-01-15T00:00:00.000Z')).toBe(Date.parse('2026-01-15T00:00:00.000Z'));
    expect(sniffTimestamp('')).toBeNaN();
    expect(sniffTimestamp('not a date')).toBeNaN();
    expect(sniffTimestamp(null)).toBeNaN();
    expect(sniffTimestamp({})).toBeNaN();
  });

  it('normalizeLevel 大小写不敏感且未知归 INFO', () => {
    expect(normalizeLevel('ERROR')).toEqual({ code: LEVEL_ERROR, unknown: false });
    expect(normalizeLevel('err')).toEqual({ code: LEVEL_ERROR, unknown: false });
    expect(normalizeLevel('Warning')).toEqual({ code: LEVEL_WARN, unknown: false });
    expect(normalizeLevel('debug')).toEqual({ code: LEVEL_DEBUG, unknown: false });
    expect(normalizeLevel('trace')).toEqual({ code: LEVEL_INFO, unknown: true });
    expect(normalizeLevel(undefined)).toEqual({ code: LEVEL_INFO, unknown: true });
  });
});

// plan §8 D2：服务索引固定 Uint16Array。实现上与 plan 字面「降级为字符串数组」不同：
// 服务数触顶后把多出的服务归入 'unknown'，保证索引始终落在 Uint16 内（见 checklist 偏差 Δ2）。
describe('服务索引上限（plan §8 D2）', () => {
  it('服务数触顶后归入 unknown，索引不溢出 Uint16', () => {
    const builder = createColumnBuilder();
    const total = 65_536 + 8;
    for (let i = 0; i < total; i++) {
      builder.add({
        timestamp: 1000 + i,
        levelCode: LEVEL_INFO,
        unknownLevel: false,
        service: `svc-${i}`,
        message: 'm',
      });
    }
    const store = builder.finish();

    // 65535 个独立服务 + 1 个兜底的 'unknown'
    expect(store.count).toBe(total);
    expect(store.serviceNames.length).toBe(65_536);
    expect(store.serviceNames[65_535]).toBe('unknown');
    // 触顶行与之后的行都指向 'unknown'（下标 65535，仍在 Uint16 范围内）
    expect(store.serviceIds[65_535]).toBe(65_535);
    expect(store.serviceIds[total - 1]).toBe(65_535);
  });
});
