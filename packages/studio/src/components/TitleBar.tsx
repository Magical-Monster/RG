import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  LoaderCircle,
  Minus,
  Save,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { getProjectDuration } from '@yingjian/platform';
import { api } from '../api';
import { useEditorStore } from '../store';

function formatSavedTime(time: number | null): string {
  if (!time) return '';
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function TitleBar() {
  const name = useEditorStore((state) => state.project.name);
  const duration = useEditorStore((state) => getProjectDuration(state.project));
  const saveStatus = useEditorStore((state) => state.saveStatus);
  const dirty = useEditorStore((state) => state.dirty);
  const lastSavedAt = useEditorStore((state) => state.lastSavedAt);
  const saveCurrent = useEditorStore((state) => state.saveCurrent);
  const setProjectName = useEditorStore((state) => state.setProjectName);
  const setModal = useEditorStore((state) => state.setModal);
  const [draft, setDraft] = useState(name);
  const [maximized, setMaximized] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(name);
  }, [name]);

  useEffect(() => {
    let active = true;
    api.isWindowMaximized().then((value) => {
      if (active) setMaximized(value);
    }).catch(() => undefined);
    const unsubscribe = api.onWindowMaximized((value) => setMaximized(value));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const commitName = () => {
    const trimmed = draft.trim() || '未命名作品';
    setDraft(trimmed);
    if (trimmed !== name) setProjectName(trimmed);
  };

  const savedText = saveStatus === 'saving'
    ? '正在保存…'
    : saveStatus === 'error'
      ? '保存失败'
      : saveStatus === 'unsaved'
        ? '未保存'
        : saveStatus === 'saved'
          ? `已保存${lastSavedAt ? ` ${formatSavedTime(lastSavedAt)}` : ''}`
          : '准备就绪';

  return (
    <header
      className="titlebar"
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button, input')) return;
        api.windowToggleMaximize().then(setMaximized).catch(() => undefined);
      }}
    >
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <i />
        </div>
        <div className="brand-words">
          <strong>映间</strong>
          <em>YINGJIAN</em>
        </div>
        <div className="brand-divider" />
        <div className="brand-studio">
          剪辑台
          <span>STUDIO</span>
        </div>
      </div>

      <div className="project-name-wrap">
        <input
          ref={inputRef}
          className="project-name-input"
          value={draft}
          aria-label="作品名称"
          spellCheck={false}
          maxLength={80}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              inputRef.current?.blur();
            } else if (event.key === 'Escape') {
              setDraft(name);
              inputRef.current?.blur();
            }
          }}
        />
        <div className={`save-status save-${saveStatus}`} title={savedText}>
          {saveStatus === 'saving' ? (
            <LoaderCircle size={12} className="spin" />
          ) : saveStatus === 'error' || saveStatus === 'unsaved' ? (
            <AlertCircle size={12} />
          ) : (
            <Check size={12} />
          )}
          <span>{savedText}</span>
        </div>
      </div>

      <div className="titlebar-spacer" />

      <div className="titlebar-actions">
        <button
          type="button"
          className="btn btn-subtle titlebar-save-btn"
          disabled={!dirty || saveStatus === 'saving'}
          onClick={() => void saveCurrent()}
          title={dirty ? '保存项目 (Ctrl+S)' : '没有未保存的修改'}
          data-testid="titlebar-save"
        >
          {saveStatus === 'saving' ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />}
          <span>保存</span>
        </button>
        <button
          type="button"
          className="btn btn-subtle titlebar-caption-btn"
          onClick={() => setModal('asr')}
          title="为时间线或选中片段自动添加字幕"
        >
          <Sparkles size={15} />
          <span>自动字幕</span>
        </button>
        <button
          type="button"
          className="btn btn-primary titlebar-export-btn"
          disabled={duration <= 0.02}
          onClick={() => setModal('export')}
          title={duration <= 0.02 ? '时间线为空，先添加素材' : '用本地 FFmpeg 渲染 MP4 成片'}
        >
          <Download size={15} />
          <span>渲染 MP4</span>
        </button>
      </div>

      <div className="window-controls">
        <button type="button" className="window-btn" aria-label="最小化" title="最小化" onClick={() => api.windowMinimize()}>
          <Minus size={15} />
        </button>
        <button
          type="button"
          className="window-btn"
          aria-label={maximized ? '还原' : '最大化'}
          title={maximized ? '还原' : '最大化'}
          onClick={() => api.windowToggleMaximize().then(setMaximized).catch(() => undefined)}
        >
          <Square size={12} />
        </button>
        <button type="button" className="window-btn window-btn-close" aria-label="关闭" title="关闭" onClick={() => api.windowClose()}>
          <X size={16} />
        </button>
      </div>
    </header>
  );
}
