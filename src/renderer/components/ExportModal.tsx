import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileVideo,
  FolderOpen,
  LoaderCircle,
  MonitorPlay,
  Sparkles,
  Timer,
  Type,
  X,
} from 'lucide-react';
import type { ExportProgress, ExportResult, ExportQuality } from '../../shared/types';
import { formatDuration, getProjectDuration } from '../../shared/timeline';
import { api, errorMessage } from '../api';
import { useEditorStore } from '../store';

const QUALITY_OPTIONS: Array<{ id: ExportQuality; title: string; caption: string; detail: string }> = [
  { id: 'fast', title: '快速', caption: 'veryfast · CRF 26', detail: '渲染更快，文件更小，适合预览和即时分享。' },
  { id: 'balanced', title: '标准', caption: 'medium · CRF 21', detail: '画质与速度平衡，推荐作为日常成片。' },
  { id: 'high', title: '高画质', caption: 'slow · CRF 18', detail: '编码更慢，细节保留更好，适合最终交付。' },
];

type Phase = 'idle' | 'choosing' | 'rendering' | 'done' | 'canceled' | 'error';

export function ExportModal() {
  const project = useEditorStore((state) => state.project);
  const closeModal = useEditorStore((state) => state.closeModal);
  const showToast = useEditorStore((state) => state.showToast);

  const duration = getProjectDuration(project);
  const cues = project.subtitles;
  const hasCues = cues.length > 0;
  const hasVisual = useMemo(() => {
    const visualIds = new Set(project.assets.filter((asset) => asset.kind === 'video' || asset.kind === 'image').map((asset) => asset.id));
    const videoTrackIds = new Set(project.tracks.filter((track) => track.kind === 'video').map((track) => track.id));
    return project.clips.some((clip) => visualIds.has(clip.assetId) && videoTrackIds.has(clip.trackId));
  }, [project]);
  const [quality, setQuality] = useState<ExportQuality>('balanced');
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [outputPath, setOutputPath] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);
  const runningRef = useRef(false);
  runningRef.current = phase === 'rendering' || phase === 'choosing';

  useEffect(() => {
    const unsubscribe = api.onExportProgress((value) => setProgress(value));
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !runningRef.current) closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeModal]);

  const canRender = duration > 0.04 && phase !== 'choosing' && phase !== 'rendering';
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));

  const startRender = async () => {
    if (!canRender) return;
    setError(null);
    setResult(null);
    setCanceledState(false);
    setPhase('choosing');
    setProgress({ percent: 0, message: '等待选择导出位置…' });
    try {
      const picked = await api.chooseExportPath(project.name || '映间作品');
      if (picked.canceled || !picked.path) {
        setPhase('idle');
        setProgress(null);
        return;
      }
      setOutputPath(picked.path);
      setPhase('rendering');
      setProgress({ percent: 1, message: '正在开始渲染…' });
      try {
        const response = await api.exportVideo(
          {
            project,
            options: { quality, burnSubtitles: burnSubtitles && hasCues },
          },
          picked.path,
        );
        if (response.canceled) {
          setPhase('canceled');
          setResult(null);
          setProgress(null);
        } else {
          setResult(response);
          setPhase('done');
        }
      } catch (caught) {
        setPhase('error');
        setError(errorMessage(caught));
      }
    } catch (caught) {
      setPhase('error');
      setError(errorMessage(caught));
    }
  };

  function setCanceledState(value: boolean) {
    setCanceling(value);
  }

  const cancelRender = async () => {
    if (phase !== 'rendering' || canceling) return;
    setCanceling(true);
    try {
      await api.cancelExport();
    } catch {
      setCanceling(false);
    }
  };

  const showFolder = async (filePath: string) => {
    try {
      await api.showItemInFolder(filePath);
    } catch (caught) {
      showToast(`无法定位文件：${errorMessage(caught)}`, 'error');
    }
  };

  const playResult = async (filePath: string) => {
    try {
      await api.openExternalPath(filePath);
    } catch (caught) {
      showToast(`无法打开成片：${errorMessage(caught)}`, 'error');
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !runningRef.current) closeModal();
      }}
    >
      <div className="modal-card export-modal" role="dialog" aria-modal="true" aria-labelledby="export-modal-title" data-testid="export-modal">
        <div className="modal-head">
          <div className="modal-title-wrap">
            <div className="modal-icon export-icon">
              <Download size={19} />
            </div>
            <div>
              <span className="panel-kicker">LOCAL RENDER</span>
              <h2 id="export-modal-title">渲染 MP4 成片</h2>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn modal-close"
            disabled={runningRef.current}
            onClick={() => closeModal()}
            aria-label="关闭"
            title="关闭"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div className="export-summary">
            <div className="export-summary-art">
              <FileVideo size={27} />
              <span>MP4</span>
            </div>
            <div className="export-summary-text">
              <strong title={project.name}>{project.name}</strong>
              <div className="export-summary-meta">
                <span><Timer size={13} />{formatDuration(duration)}</span>
                <span><MonitorPlay size={13} />{project.settings.width}×{project.settings.height}</span>
                <span>{project.settings.fps} fps</span>
                <span><Type size={13} />{cues.length} 条字幕</span>
              </div>
            </div>
          </div>

          {phase === 'done' && result?.outputPath ? (
            <div className="export-result-card" data-testid="export-done">
              <div className="export-result-icon">
                <CheckCircle2 size={26} />
              </div>
              <div className="export-result-copy">
                <span className="panel-kicker">RENDER COMPLETE</span>
                <h3>成片已渲染完成</h3>
                <p>
                  {formatDuration(result.duration ?? duration)} · {project.settings.width}×{project.settings.height} · {project.settings.fps} fps
                  {result.subtitleCount ? ` · 已烧录 ${result.subtitleCount} 条字幕` : ' · 未烧录字幕'}
                </p>
                <code title={result.outputPath}>{result.outputPath}</code>
                {result.warning && (
                  <div className="modal-alert warn compact">
                    <AlertCircle size={15} />
                    <div><p>{result.warning}</p></div>
                  </div>
                )}
              </div>
            </div>
          ) : phase === 'rendering' ? (
            <div className="export-progress-card" role="status">
              <div className="export-progress-top">
                <div>
                  <span className="panel-kicker">RENDERING</span>
                  <strong>{canceling ? '正在取消渲染…' : '正在合成画面、混音与字幕…'}</strong>
                </div>
                <span className="export-percent">{percent}%</span>
              </div>
              <div className="progress-track large">
                <div className="progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <p>{canceling ? '等待 FFmpeg 结束当前帧…' : progress?.message || '正在准备渲染…'}</p>
              <div className="export-progress-foot">
                <span>本地 FFmpeg 编码 · 不上传数据</span>
                {outputPath && <code title={outputPath}>{outputPath.split(/[\\/]/).pop()}</code>}
              </div>
            </div>
          ) : phase === 'canceled' ? (
            <div className="modal-alert warn">
              <AlertCircle size={17} />
              <div>
                <strong>渲染已取消</strong>
                <p>没有生成成片文件，你可以调整参数后重新渲染。</p>
              </div>
            </div>
          ) : phase === 'error' ? (
            <div className="modal-alert error">
              <AlertCircle size={17} />
              <div>
                <strong>渲染失败</strong>
                <p>{error || '未知错误，请检查素材文件是否仍然存在。'}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="modal-section-label">
                <span>输出质量</span>
                <em>H.264 / AAC · MP4</em>
              </div>
              <div className="quality-grid">
                {QUALITY_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`quality-card ${quality === option.id ? 'is-active' : ''}`}
                    disabled={phase === 'choosing'}
                    onClick={() => setQuality(option.id)}
                    data-testid={`export-quality-${option.id}`}
                  >
                    <span className="quality-radio" />
                    <strong>{option.title}</strong>
                    <code>{option.caption}</code>
                    <small>{option.detail}</small>
                  </button>
                ))}
              </div>

              <div className={`export-option-row ${!hasCues ? 'is-disabled' : ''}`}>
                <div>
                  <strong>烧录字幕到画面</strong>
                  <p>{hasCues ? `将 ${cues.length} 条字幕以当前样式嵌入成片画面。` : '当前没有字幕，略过此步骤。'}</p>
                </div>
                <label className="switch" title={hasCues ? '烧录字幕' : '没有字幕可烧录'}>
                  <input
                    type="checkbox"
                    checked={burnSubtitles && hasCues}
                    disabled={!hasCues || phase === 'choosing'}
                    onChange={(event) => setBurnSubtitles(event.target.checked)}
                  />
                  <span className="switch-track"><span /></span>
                </label>
              </div>

              <div className="export-notes">
                {!hasVisual && (
                  <div className="modal-inline-note">
                    当前没有画面片段，将输出以作品背景色为底的 MP4，并保留音频与字幕。
                  </div>
                )}
                <div className="modal-inline-note">
                  导出使用 {project.settings.fps} fps 与 {project.settings.width}×{project.settings.height} 画幅；剪辑结果、混音与字幕会一并进入成片。
                </div>
              </div>

              <div className="modal-trust-line">
                <span className="trust-dot" />
                渲染完成后可直接播放成片，或打开所在文件夹。中途取消不会留下半成品。
              </div>
            </>
          )}
        </div>

        <div className="modal-foot export-foot">
          {phase === 'done' && result?.outputPath ? (
            <>
              <button type="button" className="btn btn-secondary btn-md" onClick={() => void showFolder(result.outputPath!)}>
                <FolderOpen size={15} />
                在文件夹中显示
              </button>
              <div className="modal-foot-spacer" />
              <button type="button" className="btn btn-subtle btn-md" onClick={() => closeModal()}>完成</button>
              <button type="button" className="btn btn-primary btn-md" onClick={() => void playResult(result.outputPath!)} data-testid="export-play">
                <ExternalLink size={15} />
                播放成片
              </button>
            </>
          ) : phase === 'rendering' ? (
            <>
              <span className="modal-foot-hint">渲染中请保持应用开启</span>
              <div className="modal-foot-spacer" />
              <button type="button" className="btn btn-danger-ghost btn-md" disabled={canceling} onClick={() => void cancelRender()} data-testid="export-cancel">
                {canceling ? <LoaderCircle size={15} className="spin" /> : <X size={15} />}
                {canceling ? '正在取消…' : '取消渲染'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-secondary btn-md" disabled={phase === 'choosing'} onClick={() => closeModal()}>
                关闭
              </button>
              <div className="modal-foot-spacer" />
              <button
                type="button"
                className="btn btn-primary btn-md"
                disabled={!canRender || duration <= 0.04}
                onClick={() => void startRender()}
                data-testid="export-start"
              >
                {phase === 'choosing' ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                {phase === 'choosing' ? '正在准备…' : phase === 'error' ? '重新渲染' : phase === 'canceled' ? '重新渲染' : '选择位置并渲染'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
