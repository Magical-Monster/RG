import { Captions, SlidersHorizontal } from 'lucide-react';
import { useEditorStore } from '../store';
import { PropertiesPanel } from './PropertiesPanel';
import { SubtitlesPanel } from './SubtitlesPanel';

export function Inspector() {
  const tab = useEditorStore((state) => state.inspectorTab);
  const setTab = useEditorStore((state) => state.setInspectorTab);
  const subtitleCount = useEditorStore((state) => state.project.subtitles.length);

  return (
    <aside className="inspector-panel">
      <div className="inspector-tabs" role="tablist" aria-label="检查器">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'properties'}
          className={`inspector-tab ${tab === 'properties' ? 'is-active' : ''}`}
          onClick={() => setTab('properties')}
        >
          <SlidersHorizontal size={14} />
          <span>属性</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'subtitles'}
          className={`inspector-tab ${tab === 'subtitles' ? 'is-active' : ''}`}
          onClick={() => setTab('subtitles')}
        >
          <Captions size={14} />
          <span>字幕</span>
          {subtitleCount > 0 && <em>{subtitleCount}</em>}
        </button>
      </div>
      <div className={`inspector-content ${tab === 'subtitles' ? 'subtitles-mode' : 'properties-mode'}`}>
        {tab === 'properties' ? <PropertiesPanel /> : <SubtitlesPanel />}
      </div>
    </aside>
  );
}
