import { useEffect, useState } from 'react';
import { AlertCircle, LoaderCircle, Upload } from 'lucide-react';
import { getProjectDuration, roundToFrame } from '../shared/timeline';
import { api, errorMessage } from './api';
import { AsrModal } from './components/AsrModal';
import { ExportModal } from './components/ExportModal';
import { Inspector } from './components/Inspector';
import { MediaPanel } from './components/MediaPanel';
import { PreviewStage } from './components/PreviewStage';
import { Timeline } from './components/Timeline';
import { TitleBar } from './components/TitleBar';
import { ToastHost } from './components/ToastHost';
import { Transport } from './components/Transport';
import { useEditorStore } from './store';

function LoadingView() {
  return (
    <div className="startup-view">
      <div className="startup-orbit">
        <LoaderCircle size={26} className="spin" />
      </div>
      <span className="panel-kicker">YINGJIAN STUDIO</span>
      <h1>正在打开剪辑台</h1>
      <p>整理本地素材与项目数据…</p>
    </div>
  );
}

function InitErrorView({ message }: { message: string }) {
  return (
    <div className="startup-view">
      <div className="startup-orbit error"><AlertCircle size={26} /></div>
      <span className="panel-kicker">STARTUP FAILED</span>
      <h1>剪辑台未能正常启动</h1>
      <p>{message}</p>
      <button type="button" className="btn btn-primary btn-md" onClick={() => window.location.reload()}>
        重新载入
      </button>
    </div>
  );
}

function hasFiles(event: React.DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

export function App() {
  const ready = useEditorStore((state) => state.ready);
  const initError = useEditorStore((state) => state.initError);
  const modal = useEditorStore((state) => state.modal);
  const project = useEditorStore((state) => state.project);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    let alive = true;
    const unsubscribe = api.onImportProgress((progress) => useEditorStore.getState().setImportProgress(progress));
    api.bootstrap()
      .then((bootstrap) => {
        if (alive) useEditorStore.getState().init(bootstrap);
      })
      .catch((error) => {
        if (alive) useEditorStore.getState().setInitError(errorMessage(error));
      });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  // Keyboard shortcuts are global; text fields keep their native editing keys.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const state = useEditorStore.getState();
      if (!state.ready || state.modal) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const fps = state.project.settings.fps;
      const duration = getProjectDuration(state.project);
      if (modifier && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if (modifier && key === 'y') {
        event.preventDefault();
        state.redo();
        return;
      }
      if (modifier || event.altKey) return;
      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) state.togglePlay();
        return;
      }
      if (key === 'delete' || key === 'backspace') {
        if (state.selection) {
          event.preventDefault();
          state.removeSelection();
        }
        return;
      }
      if (key === 's' && !event.repeat) {
        event.preventDefault();
        if (!state.splitAtPlayhead()) state.showToast('请先把播放头移到片段内部，再按 S 分割。', 'info');
        return;
      }
      if (key === 'm' && !event.repeat) {
        event.preventDefault();
        state.toggleMasterMute();
        return;
      }
      if (key === 'arrowleft' || key === 'arrowright') {
        event.preventDefault();
        const direction = key === 'arrowleft' ? -1 : 1;
        const step = event.shiftKey ? 1 : 1 / fps;
        state.seekTo(roundToFrame(state.playhead, fps) + direction * step);
        return;
      }
      if (key === 'home') {
        event.preventDefault();
        state.seekTo(0);
        return;
      }
      if (key === 'end') {
        event.preventDefault();
        state.seekTo(duration);
        return;
      }
      if (key === 'escape') {
        state.setSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Debounced autosave: every project edit is persisted to the local project file.
  useEffect(() => {
    if (!ready) return;
    const state = useEditorStore.getState();
    state.setSaveStatus('saving');
    const snapshot = state.project;
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.saveProject(snapshot);
        const current = useEditorStore.getState();
        if (current.project === snapshot) current.setSaveStatus('saved', result.savedAt);
      } catch (error) {
        const current = useEditorStore.getState();
        if (current.project === snapshot) {
          current.setSaveStatus('error');
          current.showToast(`自动保存失败：${errorMessage(error)}`, 'error');
        }
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [ready, project]);

  const handleDrop = (event: React.DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    const paths = files.map((file) => {
      try {
        return api.pathForFile(file);
      } catch {
        return '';
      }
    }).filter(Boolean);
    if (paths.length === 0) {
      useEditorStore.getState().showToast('没有读取到可导入的文件路径。', 'error');
      return;
    }
    void useEditorStore.getState().importPaths(paths);
  };

  return (
    <div
      className="app-shell"
      data-ready={ready ? 'true' : 'false'}
      onDragEnter={(event) => {
        if (hasFiles(event)) setDragActive(true);
      }}
      onDragOver={(event) => {
        if (hasFiles(event)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        const related = event.relatedTarget as Node | null;
        if (!related || !(event.currentTarget as HTMLElement).contains(related)) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      <TitleBar />

      {!ready ? (
        <LoadingView />
      ) : initError ? (
        <InitErrorView message={initError} />
      ) : (
        <>
          <div className="workspace">
            <MediaPanel />
            <main className="center-column">
              <PreviewStage />
              <Transport />
            </main>
            <Inspector />
          </div>
          <Timeline />
          {modal === 'asr' && <AsrModal />}
          {modal === 'export' && <ExportModal />}
        </>
      )}

      {dragActive && (
        <div className="dnd-overlay" aria-hidden="true">
          <div className="dnd-card">
            <div className="dnd-icon">
              <Upload size={30} />
            </div>
            <strong>松开即可导入素材</strong>
            <span>视频、音频、图片与文件夹都可以拖进来</span>
          </div>
        </div>
      )}

      <ToastHost />
    </div>
  );
}
