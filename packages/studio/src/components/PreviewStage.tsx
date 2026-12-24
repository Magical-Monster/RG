import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Captions,
  Clapperboard,
  Film,
  FolderOpen,
  LoaderCircle,
  Music,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { Clip, MediaAsset, Project, SubtitleCue } from '@yingjian/platform';
import {
  activeCuesAt,
  activeVisualClip,
  assetById,
  formatDuration,
  formatTimecode,
  getProjectDuration,
  visualClips,
} from '@yingjian/platform';
import { api, assetUrl, thumbUrl } from '../api';
import { useEditorStore } from '../store';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${Number.isFinite(r) ? r : 0}, ${Number.isFinite(g) ? g : 0}, ${Number.isFinite(b) ? b : 0}, ${alpha})`;
}

/** Advances the timeline clock while playing. Media elements follow this clock. */
function usePlaybackDriver(): void {
  const playing = useEditorStore((state) => state.playing);

  useEffect(() => {
    if (!playing) return;
    const store = useEditorStore;
    let anchorTime = store.getState().playhead;
    let anchorPerf = performance.now();
    let raf = 0;
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.seekVersion !== previous.seekVersion) {
        anchorTime = state.playhead;
        anchorPerf = performance.now();
      }
    });
    const tick = (now: number) => {
      const state = store.getState();
      if (!state.playing) return;
      const duration = getProjectDuration(state.project);
      if (duration <= 0.02) {
        state.setPlaying(false);
        return;
      }
      const time = anchorTime + (now - anchorPerf) / 1000;
      if (time >= duration) {
        state.seekTo(duration);
        state.setPlaying(false);
        return;
      }
      state.setPlayheadPlayback(time);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
    };
  }, [playing]);
}

function clipSourceTime(clip: Clip, asset: MediaAsset, playhead: number): number {
  const relative = Math.max(0, playhead - clip.start);
  const maxSource = Math.max(0, asset.duration - 0.02);
  return Math.max(0, Math.min(maxSource, clip.sourceStart + relative * clip.speed));
}

/**
 * The first render often happens before media metadata is available, so the
 * initial `currentTime` assignment is ignored. Re-align once the browser has
 * enough data; otherwise a paused preview can stay on frame 0 (often black)
 * even though the playhead and project duration are correct.
 */
function syncVideoFrame(element: HTMLVideoElement, clip: Clip, asset: MediaAsset): void {
  const state = useEditorStore.getState();
  if (state.playing) return;
  if (state.playhead < clip.start - 1e-6 || state.playhead >= clip.start + clip.duration - 1e-6) return;
  const target = clipSourceTime(clip, asset, state.playhead);
  if (Math.abs(element.currentTime - target) > 0.02) {
    try {
      element.currentTime = target;
    } catch {
      /* metadata may still be incomplete */
    }
  }
}

function syncAudioPosition(element: HTMLAudioElement, clip: Clip, asset: MediaAsset): void {
  const state = useEditorStore.getState();
  if (state.playing) return;
  if (state.playhead < clip.start - 1e-6 || state.playhead >= clip.start + clip.duration - 1e-6) return;
  const target = clipSourceTime(clip, asset, state.playhead);
  if (Math.abs(element.currentTime - target) > 0.025) {
    try {
      element.currentTime = target;
    } catch {
      /* metadata may still be incomplete */
    }
  }
}

interface CaptionLayerProps {
  cues: SubtitleCue[];
  project: Project;
  stageHeight: number;
}

function CaptionLayer({ cues, project, stageHeight }: CaptionLayerProps) {
  if (cues.length === 0 || stageHeight <= 0) return null;
  const scale = stageHeight / 1080;
  const style = project.settings.subtitleStyle;
  const fontSize = Math.max(10, style.fontSize * scale);
  return (
    <div className="caption-layer" aria-hidden="true">
      {cues.map((cue) => (
        <div
          key={cue.id}
          className="caption-box"
          style={{
            fontSize,
            lineHeight: 1.36,
            color: style.color,
            backgroundColor: hexToRgba(style.background, style.backgroundOpacity),
            marginBottom: style.bottom * scale,
            padding: `${fontSize * 0.28}px ${fontSize * 0.46}px`,
            borderRadius: Math.max(3, fontSize * 0.14),
          }}
        >
          {cue.text}
        </div>
      ))}
    </div>
  );
}

export function PreviewStage() {
  const project = useEditorStore((state) => state.project);
  const playhead = useEditorStore((state) => state.playhead);
  const playing = useEditorStore((state) => state.playing);
  const masterVolume = useEditorStore((state) => state.masterVolume);
  const masterMuted = useEditorStore((state) => state.masterMuted);
  const importing = useEditorStore((state) => state.importing);
  const demoAvailable = useEditorStore((state) => state.demoAvailable);
  const loadDemoProject = useEditorStore((state) => state.loadDemoProject);
  const importFromPicker = useEditorStore((state) => state.importFromPicker);
  const seekTo = useEditorStore((state) => state.seekTo);
  const pause = useEditorStore((state) => state.pause);

  usePlaybackDriver();

  const duration = getProjectDuration(project);
  const activeClip = activeVisualClip(project, playhead);
  const activeCueList = activeCuesAt(project.subtitles, playhead);
  const visual = useMemo(() => visualClips(project), [project]);
  const visualsWithAssets = useMemo(
    () =>
      visual
        .map((clip) => ({ clip, asset: assetById(project, clip.assetId) }))
        .filter((item): item is { clip: Clip; asset: MediaAsset } => Boolean(item.asset)),
    [project, visual],
  );
  const audioTrackIds = useMemo(
    () => new Set(project.tracks.filter((track) => track.kind === 'audio').map((track) => track.id)),
    [project.tracks],
  );
  const audioWithAssets = useMemo(
    () =>
      project.clips
        .filter((clip) => audioTrackIds.has(clip.trackId))
        .map((clip) => ({ clip, asset: assetById(project, clip.assetId) }))
        .filter((item): item is { clip: Clip; asset: MediaAsset } => Boolean(item.asset && item.asset.hasAudio)),
    [project, audioTrackIds],
  );
  const tracksById = useMemo(() => new Map(project.tracks.map((track) => [track.id, track])), [project.tracks]);

  const videoRefs = useRef(new Map<string, HTMLVideoElement>());
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const fitRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = fitRef.current;
    if (!element) return;
    const aspect = project.settings.width / Math.max(1, project.settings.height);
    const measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      let width = rect.width;
      let height = width / aspect;
      if (height > rect.height) {
        height = rect.height;
        width = height * aspect;
      }
      setStageSize({ width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(height)) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [project.settings.width, project.settings.height]);

  useEffect(() => {
    for (const { clip, asset } of visualsWithAssets) {
      if (asset.kind !== 'video') continue;
      const element = videoRefs.current.get(clip.id);
      if (!element) continue;
      const track = tracksById.get(clip.trackId);
      const inRange = playhead >= clip.start - 1e-6 && playhead < clip.start + clip.duration - 1e-6;
      const sourceTime = clipSourceTime(clip, asset, playhead);
      element.playbackRate = Math.min(4, Math.max(0.25, clip.speed));
      element.volume = Math.min(1, Math.max(0, masterVolume * clip.volume));
      element.muted = Boolean(clip.muted || masterMuted || track?.muted);
      if (!inRange) {
        if (!element.paused) element.pause();
        continue;
      }
      if (!playing) {
        if (!element.paused) element.pause();
        if (Math.abs(element.currentTime - sourceTime) > 0.025) {
          try {
            element.currentTime = sourceTime;
          } catch {
            /* metadata may not be ready yet */
          }
        }
      } else if (element.paused) {
        try {
          element.currentTime = sourceTime;
        } catch {
          /* ignore */
        }
        void element.play().catch(() => undefined);
      } else if (Math.abs(element.currentTime - sourceTime) > 0.18) {
        try {
          element.currentTime = sourceTime;
        } catch {
          /* ignore */
        }
      }
    }
    for (const { clip, asset } of audioWithAssets) {
      const element = audioRefs.current.get(clip.id);
      if (!element) continue;
      const track = tracksById.get(clip.trackId);
      const active = playhead >= clip.start - 1e-6 && playhead < clip.start + clip.duration - 1e-6;
      const sourceTime = clipSourceTime(clip, asset, playhead);
      element.playbackRate = Math.min(4, Math.max(0.25, clip.speed));
      element.volume = Math.min(1, Math.max(0, masterVolume * clip.volume));
      element.muted = Boolean(clip.muted || masterMuted || track?.muted);
      if (!active) {
        if (!element.paused) element.pause();
        continue;
      }
      if (!playing) {
        if (!element.paused) element.pause();
        if (Math.abs(element.currentTime - sourceTime) > 0.025) {
          try {
            element.currentTime = sourceTime;
          } catch {
            /* ignore */
          }
        }
      } else if (element.paused) {
        try {
          element.currentTime = sourceTime;
        } catch {
          /* ignore */
        }
        void element.play().catch(() => undefined);
      } else if (Math.abs(element.currentTime - sourceTime) > 0.18) {
        try {
          element.currentTime = sourceTime;
        } catch {
          /* ignore */
        }
      }
    }
  }, [visualsWithAssets, audioWithAssets, tracksById, activeClip, playhead, playing, masterVolume, masterMuted]);

  const hasContent = project.clips.length > 0 || project.subtitles.length > 0;
  const hasVisualClips = visual.length > 0;
  const nextVisual = useMemo(
    () => visualsWithAssets.find(({ clip }) => clip.start > playhead + 0.001),
    [visualsWithAssets, playhead],
  );

  return (
    <section className="preview-panel">
      <div className="preview-header">
        <div className="preview-heading">
          <span className="preview-live-dot" />
          <span className="panel-kicker">COMPOSITION PREVIEW</span>
          <span className="preview-title">画面预览</span>
        </div>
        <div className="preview-meta">
          <span className="meta-pill">{project.settings.width} × {project.settings.height}</span>
          <span className="meta-pill">{project.settings.fps} FPS</span>
          <span className="meta-pill meta-pill-time">{formatTimecode(playhead, project.settings.fps)}</span>
        </div>
      </div>

      <div className="preview-body">
        <div className="preview-fit" ref={fitRef}>
          <div
            className="stage-canvas"
            style={{
              width: stageSize.width || undefined,
              height: stageSize.height || undefined,
              backgroundColor: project.settings.background,
            }}
          >
            {visualsWithAssets.map(({ clip, asset }) => {
              const active = activeClip?.id === clip.id;
              if (asset.kind === 'image') {
                return (
                  <img
                    key={clip.id}
                    src={assetUrl(asset.id)}
                    alt=""
                    className={`stage-visual ${active ? 'is-active' : ''}`}
                    style={{ objectFit: clip.fit === 'cover' ? 'cover' : 'contain' }}
                    draggable={false}
                  />
                );
              }
              return (
                <video
                  key={clip.id}
                  ref={(element) => {
                    if (element) videoRefs.current.set(clip.id, element);
                    else videoRefs.current.delete(clip.id);
                  }}
                  src={assetUrl(asset.id)}
                  className={`stage-visual ${active ? 'is-active' : ''}`}
                  style={{ objectFit: clip.fit === 'cover' ? 'cover' : 'contain' }}
                  preload="auto"
                  playsInline
                  poster={asset.thumb ? thumbUrl(asset.id) : undefined}
                  onLoadedMetadata={(event) => syncVideoFrame(event.currentTarget, clip, asset)}
                  onLoadedData={(event) => syncVideoFrame(event.currentTarget, clip, asset)}
                  tabIndex={-1}
                />
              );
            })}

            {audioWithAssets.map(({ clip, asset }) => (
              <audio
                key={clip.id}
                ref={(element) => {
                  if (element) audioRefs.current.set(clip.id, element);
                  else audioRefs.current.delete(clip.id);
                }}
                src={assetUrl(asset.id)}
                preload="auto"
                onLoadedMetadata={(event) => syncAudioPosition(event.currentTarget, clip, asset)}
              />
            ))}

            {hasContent && hasVisualClips && !activeClip && (
              <div className="stage-gap" data-testid="stage-gap">
                <Clapperboard size={Math.max(22, stageSize.height * 0.045)} />
                <strong>此刻没有画面</strong>
                <span>
                  {nextVisual
                    ? `下一段画面从 ${formatDuration(nextVisual.clip.start)} 开始`
                    : '画面片段已经结束'}
                </span>
                {nextVisual && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm stage-gap-btn"
                    onClick={() => {
                      pause();
                      seekTo(nextVisual.clip.start);
                    }}
                  >
                    <ArrowRight size={13} />
                    跳到下一段画面
                  </button>
                )}
              </div>
            )}

            {!hasVisualClips && hasContent && (
              <div className="stage-audio-only">
                {audioWithAssets.length > 0
                  ? <Music size={Math.max(22, stageSize.height * 0.045)} />
                  : <Captions size={Math.max(22, stageSize.height * 0.045)} />}
                <strong>{audioWithAssets.length > 0 ? '声音作品' : '仅字幕'}</strong>
                <span>
                  {audioWithAssets.length > 0
                    ? `${audioWithAssets.length} 个音频片段 · ${formatDuration(duration)}`
                    : '当前作品没有画面或声音素材'}
                </span>
              </div>
            )}

            {hasContent && (
              <CaptionLayer cues={activeCueList} project={project} stageHeight={stageSize.height} />
            )}

            {!hasContent && (
              <div className="stage-empty">
                <div className="stage-empty-badge">
                  <Film size={stageSize.height < 280 ? 20 : 25} />
                </div>
                <span className="stage-empty-kicker">NEW STORY · FRAME 000</span>
                <h3>{project.assets.length === 0 ? '从一个镜头开始' : '把素材放上时间线'}</h3>
                <p>
                  {project.assets.length === 0
                    ? '像搭积木一样组合画面、声音与字幕，所有处理都在本机完成。'
                    : '点击或拖动左侧素材卡片到时间线；支持多条画面轨与音轨，拖动边缘修剪，找好节奏后再渲染成片。'}
                </p>
                <div className="stage-empty-actions">
                  {demoAvailable && (
                    <button
                      type="button"
                      className="btn btn-primary btn-md"
                      disabled={importing}
                      onClick={() => loadDemoProject()}
                    >
                      {importing ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                      {importing ? '正在准备示例…' : '载入示例作品'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-md"
                    disabled={importing}
                    onClick={() => importFromPicker('files')}
                  >
                    <Upload size={15} />
                    导入我的素材
                  </button>
                </div>
                <span className="stage-empty-tip">支持 MP4 / MOV / WebM / MP3 / WAV / JPG / PNG 等</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
