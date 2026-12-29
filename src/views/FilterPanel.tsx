// 过滤面板（T208 / AC-3.1~3.6）：级别多选 / 关键词 / 时间范围 / 服务 / 重置
// 所有改动都写回唯一的 filterState（FR-014）。
import { useEffect, useState } from 'react';
import { LEVEL_LABELS } from '../data/columnar';
import { useFilterStore } from '../store/filterStore';
import { parseDateTimeLocalValue, toDateTimeLocalValue } from './format';

/** 关键词防抖：避免每敲一个字符就重算百万行命中 */
const KEYWORD_DEBOUNCE_MS = 250;

export function FilterPanel({ serviceNames }: { serviceNames: string[] }) {
  const levels = useFilterStore((s) => s.levels);
  const keyword = useFilterStore((s) => s.keyword);
  const caseSensitive = useFilterStore((s) => s.caseSensitive);
  const timeFrom = useFilterStore((s) => s.timeFrom);
  const timeTo = useFilterStore((s) => s.timeTo);
  const service = useFilterStore((s) => s.service);
  const toggleLevel = useFilterStore((s) => s.toggleLevel);
  const setKeyword = useFilterStore((s) => s.setKeyword);
  const setCaseSensitive = useFilterStore((s) => s.setCaseSensitive);
  const setTimeRange = useFilterStore((s) => s.setTimeRange);
  const setService = useFilterStore((s) => s.setService);
  const reset = useFilterStore((s) => s.reset);

  const [keywordDraft, setKeywordDraft] = useState(keyword);

  // 重置/图表联动改动关键词时，同步回输入框
  useEffect(() => {
    setKeywordDraft(keyword);
  }, [keyword]);

  useEffect(() => {
    if (keywordDraft === keyword) return;
    const timer = setTimeout(() => setKeyword(keywordDraft), KEYWORD_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [keywordDraft, keyword, setKeyword]);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">过滤</h2>
        <button type="button" className="link-button" onClick={reset}>
          重置全部
        </button>
      </div>

      <div className="filter-row">
        <span className="filter-label">级别</span>
        <div className="filter-levels">
          {LEVEL_LABELS.map((label, code) => (
            <label key={label} className="filter-check">
              <input type="checkbox" checked={levels.has(label)} onChange={() => toggleLevel(label)} />
              <span className={`log-level log-level-${code}`}>{label}</span>
            </label>
          ))}
        </div>
      </div>
      {levels.size === 0 ? <p className="filter-warning">未选择任何级别 = 零命中</p> : null}

      <div className="filter-row">
        <span className="filter-label">关键词</span>
        <input
          type="text"
          className="filter-input"
          placeholder={caseSensitive ? '消息子串，区分大小写' : '消息子串，大小写不敏感'}
          value={keywordDraft}
          onChange={(event) => setKeywordDraft(event.target.value)}
        />
        <label className="filter-check">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(event) => setCaseSensitive(event.target.checked)}
          />
          <span>区分大小写</span>
        </label>
      </div>

      <div className="filter-row">
        <span className="filter-label">时间</span>
        <div className="filter-times">
          <input
            type="datetime-local"
            step="1"
            value={timeFrom === null ? '' : toDateTimeLocalValue(timeFrom)}
            onChange={(event) => setTimeRange(parseDateTimeLocalValue(event.target.value), timeTo)}
          />
          <span className="filter-tilde">~</span>
          <input
            type="datetime-local"
            step="1"
            value={timeTo === null ? '' : toDateTimeLocalValue(timeTo)}
            onChange={(event) => setTimeRange(timeFrom, parseDateTimeLocalValue(event.target.value))}
          />
        </div>
      </div>

      <div className="filter-row">
        <span className="filter-label">服务</span>
        <select
          className="filter-input"
          value={service ?? ''}
          onChange={(event) => setService(event.target.value === '' ? null : event.target.value)}
        >
          <option value="">全部服务</option>
          {serviceNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}
