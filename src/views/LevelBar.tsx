// ③ 级别构成条（T207 / FR-012 / AC-6.1/6.2）
// 自绘 4 段（4 个数字用不着图表库）；数据忽略级别条件（spec §5.6，见 view-model 注释）。
import { LEVEL_COLORS, LEVEL_LABELS } from '../data/columnar';
import type { LevelComposition } from '../data/aggregate';
import { useFilterStore } from '../store/filterStore';

export function LevelBar({ composition }: { composition: LevelComposition[] }) {
  const levels = useFilterStore((s) => s.levels);
  const toggleLevel = useFilterStore((s) => s.toggleLevel);
  const total = composition.reduce((sum, item) => sum + item.count, 0);

  return (
    <section className="panel">
      <h2 className="panel-title">级别构成</h2>
      {total === 0 ? (
        <p className="panel-empty">当前过滤条件下无日志</p>
      ) : (
        <>
          <div className="level-bar">
            {composition.map((item) => {
              const label = LEVEL_LABELS[item.level];
              const active = levels.has(label);
              return (
                <button
                  key={label}
                  type="button"
                  className={`level-seg${active ? '' : ' is-off'}`}
                  style={{ flexGrow: item.count, background: LEVEL_COLORS[item.level] }}
                  title={`${label} ${item.count.toLocaleString()} 条（${(item.ratio * 100).toFixed(1)}%）`}
                  onClick={() => toggleLevel(label)}
                >
                  <span>{label} {(item.ratio * 100).toFixed(0)}%</span>
                </button>
              );
            })}
          </div>
          <p className="panel-hint">点击色段可切换该级别过滤（灰掉 = 当前未选中）</p>
        </>
      )}
    </section>
  );
}
