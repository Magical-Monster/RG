import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  Download,
  FolderOpen,
  LoaderCircle,
  Minus,
  Save,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { getProjectDuration } from '@yingjian/platform';
import { api, errorMessage } from '../api';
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
  const showToast = useEditorStore((state) => state.showToast);
  const applyImportedProject = useEditorStore((state) => state.applyImportedProject);
  const [draft, setDraft] = useState(name);
  const [maximized, setMaximized] = useState(false);
  const [projectBusy, setProjectBusy] = useState<'import' | 'export' | null>(null);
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

  const handleImportProject = async () => {
    if (projectBusy) return;
    const state = useEditorStore.getState();
    if (state.dirty && !window.confirm('当前项目有未保存的修改，导入项目将替换当前项目。是否继续？')) return;
    setProjectBusy('import');
    try {
      const result = await api.importProjectFile();
      if (result.canceled || !result.project) return;
      state.applyImportedProject(result.project, result.savedAt, result.missingAssets);
    } catch (error) {
      showToast(`导入项目失败：${errorMessage(error)}`, 'error');
    } finally {
      setProjectBusy(null);
    }
  };

  const handleExportProject = async () => {
    if (projectBusy) return;
    setProjectBusy('export');
    try {
      const result = await api.exportProjectFile(useEditorStore.getState().project);
      if (result.canceled || !result.outputPath) return;
      showToast(`项目已导出：${result.fileName ?? result.outputPath}`, 'success');
    } catch (error) {
      showToast(`导出项目失败：${errorMessage(error)}`, 'error');
    } finally {
      setProjectBusy(null);
    }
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
          className="btn btn-subtle titlebar-project-btn"
          disabled={projectBusy !== null}
          onClick={() => void handleImportProject()}
          title="导入 .yjproj 项目文件（替换当前项目，素材仍按原路径引用）"
          data-testid="titlebar-import-project"
        >
          {projectBusy === 'import' ? <LoaderCircle size={15} className="spin" /> : <FolderOpen size={15} />}
          <span>导入项目</span>
        </button>
        <button
          type="button"
          className="btn btn-subtle titlebar-project-btn"
          disabled={projectBusy !== null}
          onClick={() => void handleExportProject()}
          title="导出当前项目为 .yjproj 文件（不含素材副本）"
          data-testid="titlebar-export-project"
        >
          {projectBusy === 'export' ? <LoaderCircle size={15} className="spin" /> : <Archive size={15} />}
          <span>导出项目</span>
        </button>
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
