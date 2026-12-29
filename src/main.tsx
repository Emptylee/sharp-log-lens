import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useDatasetStore } from './store/datasetStore';
import { selectFilterState, useFilterStore } from './store/filterStore';
import { useSelectionStore } from './store/selectionStore';
import { useViewData } from './data/view-model';
import { BucketDetail } from './views/BucketDetail';
import { FilterPanel } from './views/FilterPanel';
import { Heatmap } from './views/Heatmap';
import { Histogram } from './views/Histogram';
import { LevelBar } from './views/LevelBar';
import { LogList } from './views/LogList';
import { NebulaHost } from './views/nebula/NebulaHost';
import { Toolbar } from './views/Toolbar';
import { Waveform } from './views/Waveform';
import './styles/app.css';

/** 全局拖拽打开（AC-1.5）：与文件选择等价的入口 */
function useWindowDrop(onFile: (file: File) => void): boolean {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setDragging((previous) => previous || true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) onFile(file);
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [onFile]);

  return dragging;
}

function App() {
  const load = useDatasetStore((s) => s.load);
  const store = useDatasetStore((s) => s.store);
  const filter = useFilterStore(selectFilterState);
  const clearSelection = useSelectionStore((s) => s.clear);
  const dragging = useWindowDrop(load);
  // 所有视图共用同一份派生数据（spec §5.6）
  const view = useViewData();

  // 数据或过滤条件一变，旧的选中行可能已不在命中集内，清掉以免高亮过期（AC-7.1）
  useEffect(() => {
    clearSelection();
  }, [store, filter, clearSelection]);

  return (
    <div className="app">
      <Toolbar view={view} />
      <div className="workspace">
        {view ? (
          <aside className="diagnostics">
            <FilterPanel serviceNames={view.store.serviceNames} />
            <NebulaHost heatmap={view.heatmap} />
            <Histogram histogram={view.histogram} />
            <Waveform layout={view.waveLayout} counts={view.wave} hitCount={view.stats.hitCount} />
            <Heatmap heatmap={view.heatmap} />
            <LevelBar composition={view.composition} />
            <BucketDetail
              store={view.store}
              hits={view.hits}
              layout={view.layout}
              histogram={view.histogram}
            />
          </aside>
        ) : null}
        <main className="log-area">
          <LogList view={view} />
        </main>
      </div>
      {dragging ? <div className="drop-overlay">松开以打开日志文件</div> : null}
    </div>
  );
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('找不到 #root 挂载点');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
