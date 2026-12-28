// 命中求值验证（对应 AC-3.1~3.6 背后的数据正确性）
// 覆盖最容易踩坑的分支：空级别、大小写不敏感、无时间戳行、服务不存在、ignoreLevels。
import { describe, expect, it } from 'vitest';
import {
  LEVEL_DEBUG,
  LEVEL_ERROR,
  LEVEL_INFO,
  LEVEL_WARN,
  createColumnBuilder,
  type ColumnStore,
  type LogRowInput,
} from './columnar';
import { computeHits } from './filter';
import type { FilterState, Level } from '../store/filterStore';

function buildStore(): ColumnStore {
  const builder = createColumnBuilder();
  const rows: Omit<LogRowInput, 'unknownLevel'>[] = [
    { timestamp: 1000, levelCode: LEVEL_ERROR, service: 'api', message: 'Boom happened' },
    { timestamp: 2000, levelCode: LEVEL_WARN, service: 'web', message: 'Slow response' },
    { timestamp: 3000, levelCode: LEVEL_INFO, service: 'api', message: 'Handled request' },
    { timestamp: NaN, levelCode: LEVEL_ERROR, service: 'db', message: 'No timestamp error' },
    { timestamp: 4000, levelCode: LEVEL_DEBUG, service: 'db', message: 'query ok' },
  ];
  for (const r of rows) builder.add({ ...r, unknownLevel: false });
  return builder.finish();
}

function filter(overrides: Partial<FilterState> = {}): FilterState {
  return {
    levels: new Set<Level>(['ERROR', 'WARN', 'INFO', 'DEBUG']),
    keyword: '',
    timeFrom: null,
    timeTo: null,
    service: null,
    ...overrides,
  };
}

const store = buildStore();

describe('computeHits', () => {
  it('默认无限制时命中全部行，且只统计 ERROR', () => {
    const hits = computeHits(store, filter());

    expect(hits.hitCount).toBe(5);
    expect([...hits.indices]).toEqual([0, 1, 2, 3, 4]);
    expect(hits.errorCount).toBe(2);
  });

  it('级别集合为空 → 零命中（AC-3.1）', () => {
    const hits = computeHits(store, filter({ levels: new Set() }));

    expect(hits.hitCount).toBe(0);
    expect(hits.indices.length).toBe(0);
    expect(hits.errorCount).toBe(0);
  });

  it('按级别过滤', () => {
    const hits = computeHits(store, filter({ levels: new Set<Level>(['ERROR']) }));

    expect([...hits.indices]).toEqual([0, 3]);
    expect(hits.errorCount).toBe(2);
  });

  it('关键词子串匹配，大小写不敏感（AC-3.2）', () => {
    const hits = computeHits(store, filter({ keyword: 'ERROR' }));

    // 命中 "Boom happened"？否；"No timestamp error" 含 error；只此一行
    expect([...hits.indices]).toEqual([3]);
  });

  it('关键词在消息中间也能命中', () => {
    const hits = computeHits(store, filter({ keyword: 'response' }));

    expect([...hits.indices]).toEqual([1]);
  });

  it('时间范围过滤：无时间戳行在有时间过滤时不命中（AC-3.3）', () => {
    const hits = computeHits(store, filter({ timeFrom: 2000, timeTo: 3500 }));

    // row3 无时间戳被排除；row0(1000) 与 row4(4000) 越界
    expect([...hits.indices]).toEqual([1, 2]);
  });

  it('时间范围任一端留空表示该端不限制', () => {
    expect([...computeHits(store, filter({ timeFrom: 3000 })).indices]).toEqual([2, 4]);
    expect([...computeHits(store, filter({ timeTo: 2000 })).indices]).toEqual([0, 1]);
  });

  it('服务过滤生效（AC-3.4）', () => {
    const hits = computeHits(store, filter({ service: 'api' }));

    expect([...hits.indices]).toEqual([0, 2]);
  });

  it('选择了数据中不存在的服务 → 零命中', () => {
    const hits = computeHits(store, filter({ service: 'nope' }));

    expect(hits.hitCount).toBe(0);
  });

  it('ignoreLevels 时忽略级别条件（级别构成条专用，spec §5.6）', () => {
    const hits = computeHits(store, filter({ levels: new Set() }), { ignoreLevels: true });

    expect(hits.hitCount).toBe(5);
  });

  it('多条件取交集', () => {
    const hits = computeHits(store, filter({ levels: new Set<Level>(['ERROR', 'WARN']), service: 'db' }));

    expect([...hits.indices]).toEqual([3]);
    expect(hits.errorCount).toBe(1);
  });
});
