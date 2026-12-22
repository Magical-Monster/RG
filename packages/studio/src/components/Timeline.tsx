import {
  Copy,
  Film,
  Image as ImageIcon,
  Magnet,
  Maximize2,
  Menu,
  Music,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  VolumeX,
  Captions,
  Minus,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Clip, MediaAsset, Project, SubtitleCue, Track } from '@yingjian/platform';
import {
  activeVisualClip,
  assetById,
  clamp,
  clipEnd,
  getProjectDuration,
  roundTime,
  roundToFrame,
  sortCues,
} from '@yingjian/platform';
import { thumbUrl } from '../api';
import {
  audioTracks,
  clipSnapCandidates,
  clipsOnTrack,
  cueSnapCandidates,
  firstFreeStartAfter,
  nearestFreeStart,
  orderedTracks,
  snapTime,
} from '../timelineOps';
import { useEditorStore } from '../store';
import { Waveform } from './Waveform';

const MIN_TRIM = 0.05;
const MIN_CUE = 0.15;
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

function rulerLabel(time: number, major: number): string {
  if (major < 1) return `0:${time.toFixed(1).padStart(4, '0')}`;
  const total = Math.floor(time + 1e-6);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function trackHeightClass(track: Track): string {
  return track.kind === 'video' ? 'h-video' : track.kind === 'audio' ? 'h-audio' : 'h-subtitle';
}

function trackIcon(track: Track) {
  if (track.kind === 'video') return <Film size={13} />;
  if (track.kind === 'audio') return <Music size={13} />;
  return <Captions size={13} />;
}

function audioColorIndex(project: Project, trackId: string): number {
  return Math.max(0, audioTracks(project).findIndex((track) => track.id === trackId));
}

interface ClipBlockProps {
  clip: Clip;
  asset: MediaAsset;
  selected: boolean;
  colorIndex: number;
  pps: number;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => void;
  onTrim: (event: ReactPointerEvent<HTMLSpanElement>, clip: Clip, edge: 'start' | 'end') => void;
}

function ClipBlock({ clip, asset, selected, colorIndex, pps, onGrab, onTrim }: ClipBlockProps) {
  const width = Math.max(8, clip.duration * pps);
  const duration = clip.duration;
  const from = asset.duration > 0 ? clamp(clip.sourceStart / asset.duration, 0, 1) : 0;
  const to = asset.duration > 0 ? clamp((clip.sourceStart + clip.duration * clip.speed) / asset.duration, 0, 1) : 1;
  const style: CSSProperties = {
    left: `${clip.start * pps}px`,
    width: `${width}px`,
  };
  const isImage = asset.kind === 'image';
  const classes = [
    'clip-block',
    isImage ? 'clip-visual clip-image' : asset.kind === 'video' ? 'clip-visual clip-video' : 'clip-audio',
    asset.kind === 'audio' ? `audio-color-${colorIndex % 3}` : '',
    selected ? 'is-selected' : '',
  ].filter(Boolean).join(' ');
  const title = `${asset.name}\n${clip.start.toFixed(2)}s → ${(clip.start + clip.duration).toFixed(2)}s\n拖动移动 · 拖两端修剪`;
  const showSpeed = (asset.kind === 'video' || asset.kind === 'audio') && Math.abs(clip.speed - 1) > 0.001;
  const showMute = Boolean(clip.muted) && asset.kind !== 'image';
  return (
    <div
      className={classes}
      style={style}
      title={title}
      role="button"
      tabIndex={-1}
      onPointerDown={(event) => onGrab(event, clip)}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {asset.kind !== 'audio' && (
        <>
          {asset.thumb ? (
            <img className="clip-thumb" src={thumbUrl(asset.id)} alt="" draggable={false} />
          ) : (
            <div className="clip-thumb clip-thumb-empty">
              {asset.kind === 'video' ? <Film size={18} /> : <ImageIcon size={18} />}
            </div>
          )}
          <div className="clip-thumb-shade" />
        </>
      )}
      {asset.kind === 'audio' && (
        <Waveform
          values={asset.waveform}
          className="clip-wave clip-wave-audio"
          from={from}
          to={to}
        />
      )}
      {asset.kind === 'video' && asset.hasAudio && asset.waveform && !clip.muted && width > 42 && (
        <Waveform values={asset.waveform} className="clip-wave clip-wave-video" from={from} to={to} />
      )}
      <div className="clip-topline">
        <span className={`clip-kind ${asset.kind}`}>
          {asset.kind === 'video' ? <Film size={11} /> : asset.kind === 'audio' ? <Music size={11} /> : <ImageIcon size={11} />}
        </span>
        {showSpeed && <span className="clip-badge">{clip.speed.toFixed(clip.speed % 1 === 0 ? 0 : 2)}×</span>}
        {showMute && <span className="clip-badge muted"><VolumeX size={10} /></span>}
        <span className="clip-duration">{duration < 10 ? `${duration.toFixed(1)}s` : `${Math.round(duration)}s`}</span>
      </div>
      <div className="clip-title-row">
        <span className="clip-title">{asset.name}</span>
      </div>
      {selected && (
        <>
          <span
            className="trim-handle trim-handle-left"
            title="拖动修剪片段起点"
            onPointerDown={(event) => onTrim(event, clip, 'start')}
          />
          <span
            className="trim-handle trim-handle-right"
            title="拖动修剪片段终点"
            onPointerDown={(event) => onTrim(event, clip, 'end')}
          />
        </>
      )}
    </div>
  );
}

interface CueBlockProps {
  cue: SubtitleCue;
  selected: boolean;
  pps: number;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, cue: SubtitleCue) => void;
  onTrim: (event: ReactPointerEvent<HTMLSpanElement>, cue: SubtitleCue, edge: 'start' | 'end') => void;
}

function CueBlock({ cue, selected, pps, onGrab, onTrim }: CueBlockProps) {
  return (
    <div
      className={`cue-block ${selected ? 'is-selected' : ''}`}
      style={{ left: `${cue.start * pps}px`, width: `${Math.max(10, (cue.end - cue.start) * pps)}px` }}
      title={`字幕 · ${cue.start.toFixed(2)}s → ${cue.end.toFixed(2)}s\n拖动移动 · 两端修剪`}
      role="button"
      tabIndex={-1}
      onPointerDown={(event) => onGrab(event, cue)}
    >
      <span className="cue-glyph">字</span>
      <span className="cue-text">{cue.text.replace(/\s+/g, ' ')}</span>
      {selected && (
        <>
          <span
            className="trim-handle trim-handle-left"
            title="修剪字幕起点"
            onPointerDown={(event) => onTrim(event, cue, 'start')}
          />
          <span
            className="trim-handle trim-handle-right"
            title="修剪字幕终点"
            onPointerDown={(event) => onTrim(event, cue, 'end')}
          />
        </>
      )}
    </div>
  );
}

export function Timeline() {
  const project = useEditorStore((state) => state.project);
  const selection = useEditorStore((state) => state.selection);
  const playhead = useEditorStore((state) => state.playhead);
  const playing = useEditorStore((state) => state.playing);
  const zoom = useEditorStore((state) => state.zoom);
  const snap = useEditorStore((state) => state.snap);
  const pastLength = useEditorStore((state) => state.past.length);
  const futureLength = useEditorStore((state) => state.future.length);
  const setSelection = useEditorStore((state) => state.setSelection);
  const seekTo = useEditorStore((state) => state.seekTo);
  const setZoom = useEditorStore((state) => state.setZoom);
  const setSnap = useEditorStore((state) => state.setSnap);
  const splitAtPlayhead = useEditorStore((state) => state.splitAtPlayhead);
  const duplicateSelection = useEditorStore((state) => state.duplicateSelection);
  const removeSelection = useEditorStore((state) => state.removeSelection);
  const addAudioTrack = useEditorStore((state) => state.addAudioTrack);
  const removeAudioTrack = useEditorStore((state) => state.removeAudioTrack);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const showToast = useEditorStore((state) => state.showToast);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(900);

  const duration = getProjectDuration(project);
  const fps = project.settings.fps;
  const tracks = useMemo(() => orderedTracks(project), [project]);
  const audioTrackList = useMemo(() => audioTracks(project), [project]);
  const selectedClipId = selection?.type === 'clip' ? selection.id : null;
  const selectedCueId = selection?.type === 'cue' ? selection.id : null;

  const contentWidth = Math.max(viewportWidth, Math.max(duration + 3, 10) * zoom);
  const contentDuration = contentWidth / zoom;
  const major = TICK_STEPS.find((step) => step * zoom >= 72) ?? 300;
  const minor = major >= 2 ? major / 4 : major / 2;
  const ticks = useMemo(() => {
    const majors: number[] = [];
    const minors: number[] = [];
    for (let i = 0; i * major <= contentDuration + 1e-6; i += 1) majors.push(roundTime(i * major));
    for (let i = 0; i * minor <= contentDuration + 1e-6; i += 1) {
      const value = roundTime(i * minor);
      if (Math.abs(value / major - Math.round(value / major)) > 1e-4) minors.push(value);
    }
    return { majors, minors };
  }, [contentDuration, major, minor]);

  const playheadX = playhead * zoom;
  const canSplit = useMemo(
    () => project.clips.some((clip) => playhead > clip.start + MIN_TRIM && playhead < clipEnd(clip) - MIN_TRIM),
    [project.clips, playhead],
  );

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setViewportWidth(Math.max(320, element.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = playhead * zoom;
    const start = scroller.scrollLeft;
    const end = start + scroller.clientWidth;
    if (x > end - 72) scroller.scrollLeft = Math.max(0, x - scroller.clientWidth * 0.32);
    else if (x < start + 12) scroller.scrollLeft = Math.max(0, x - 48);
  }, [playhead, playing, zoom]);

  const timeAtClientX = (clientX: number): number => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return clamp((clientX - rect.left) / zoom, 0, duration);
  };

  const startScrub = (event: ReactPointerEvent<HTMLDivElement | HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    const element = event.currentTarget as HTMLElement;
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    const state = useEditorStore.getState();
    state.pause();
    const seekAt = (clientX: number) => {
      const current = useEditorStore.getState();
      current.seekTo(roundToFrame(timeAtClientX(clientX), current.project.settings.fps));
    };
    seekAt(event.clientX);
    const onMove = (moveEvent: PointerEvent) => seekAt(moveEvent.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const finishGesture = () => {
    document.body.style.cursor = '';
    useEditorStore.getState().endGesture();
  };

  const handleClipGrab = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    const initial = useEditorStore.getState();
    initial.pause();
    initial.setSelection({ type: 'clip', id: clip.id });
    initial.beginGesture();
    const originX = event.clientX;
    const originalStart = clip.start;
    const originalDuration = clip.duration;
    const fpsNow = initial.project.settings.fps;
    let lastStart = originalStart;
    document.body.style.cursor = 'grabbing';
    const onMove = (moveEvent: PointerEvent) => {
      const current = useEditorStore.getState();
      const dx = moveEvent.clientX - originX;
      const desired = originalStart + dx / current.zoom;
      const candidates = [...clipSnapCandidates(current.project, clip.trackId, clip.id), current.playhead];
      const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
      const resolved = nearestFreeStart(current.project.clips, clip.trackId, snapped, originalDuration, clip.id);
      if (Math.abs(resolved - lastStart) > 0.0005) {
        lastStart = resolved;
        current.previewEdit((draft) => {
          const target = draft.clips.find((item) => item.id === clip.id);
          if (target) target.start = resolved;
        });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      finishGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleClipTrim = (event: ReactPointerEvent<HTMLSpanElement>, clip: Clip, edge: 'start' | 'end') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    const initial = useEditorStore.getState();
    initial.pause();
    initial.setSelection({ type: 'clip', id: clip.id });
    initial.beginGesture();
    const startProject = initial.project;
    const asset = assetById(startProject, clip.assetId);
    const fpsNow = startProject.settings.fps;
    const originX = event.clientX;
    const origStart = clip.start;
    const origEnd = clip.start + clip.duration;
    const origSourceStart = clip.sourceStart;
    const origDuration = clip.duration;
    const speed = clip.speed;
    const others = clipsOnTrack(startProject.clips, clip.trackId, clip.id);
    const prevEnd = Math.max(
      0,
      ...others.filter((other) => other.start + other.duration <= origStart + 1e-4).map((other) => other.start + other.duration),
    );
    const nextStart = Math.min(
      Infinity,
      ...others.filter((other) => other.start >= origEnd - 1e-4).map((other) => other.start),
    );
    document.body.style.cursor = 'ew-resize';
    let last = { start: origStart, duration: origDuration, sourceStart: origSourceStart };
    const onMove = (moveEvent: PointerEvent) => {
      const current = useEditorStore.getState();
      const dx = moveEvent.clientX - originX;
      const candidates = [...clipSnapCandidates(current.project, clip.trackId, clip.id), current.playhead];
      if (edge === 'start') {
        let lower = prevEnd;
        if (asset && asset.kind !== 'image' && speed > 0) lower = Math.max(lower, origStart - origSourceStart / speed);
        const desired = origStart + dx / current.zoom;
        const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
        const maxAllowedDuration = Math.max(MIN_TRIM, Math.floor((origEnd - lower) * fpsNow + 1e-6) / fpsNow);
        let newDuration = roundToFrame(origEnd - snapped, fpsNow);
        newDuration = clamp(newDuration, MIN_TRIM, maxAllowedDuration);
        const newStart = origEnd - newDuration;
        const newSource = asset && asset.kind !== 'image'
          ? Math.max(0, origSourceStart + (newStart - origStart) * speed)
          : origSourceStart;
        if (Math.abs(newStart - last.start) > 1e-4) {
          last = { start: newStart, duration: newDuration, sourceStart: newSource };
          current.previewEdit((draft) => {
            const target = draft.clips.find((item) => item.id === clip.id);
            if (!target) return;
            target.start = newStart;
            target.duration = newDuration;
            target.sourceStart = newSource;
          });
        }
      } else {
        let upper = nextStart;
        if (asset && asset.kind !== 'image' && speed > 0) {
          upper = Math.min(upper, origStart + Math.max(0, asset.duration - origSourceStart) / speed);
        }
        const desiredEnd = origEnd + dx / current.zoom;
        const snapped = snapTime(desiredEnd, candidates, 9 / current.zoom, current.snap, fpsNow, Number.isFinite(upper) ? upper : Infinity);
        const maxFrameDuration = Number.isFinite(upper)
          ? Math.max(MIN_TRIM, Math.floor((upper - origStart) * fpsNow + 1e-6) / fpsNow)
          : Infinity;
        const newDuration = clamp(roundToFrame(snapped - origStart, fpsNow), MIN_TRIM, maxFrameDuration);
        if (Math.abs(newDuration - last.duration) > 1e-4) {
          last = { ...last, duration: newDuration };
          current.previewEdit((draft) => {
            const target = draft.clips.find((item) => item.id === clip.id);
            if (target) target.duration = newDuration;
          });
        }
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      finishGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleCueGrab = (event: ReactPointerEvent<HTMLDivElement>, cue: SubtitleCue) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    const initial = useEditorStore.getState();
    initial.pause();
    initial.setSelection({ type: 'cue', id: cue.id });
    initial.beginGesture();
    const startProject = initial.project;
    const fpsNow = startProject.settings.fps;
    const originX = event.clientX;
    const origStart = cue.start;
    const origEnd = cue.end;
    const cueDuration = origEnd - origStart;
    const others = startProject.subtitles.filter((item) => item.id !== cue.id);
    const prevEnd = Math.max(0, ...others.filter((item) => item.end <= origStart + 1e-4).map((item) => item.end));
    const nextStart = Math.min(Infinity, ...others.filter((item) => item.start >= origEnd - 1e-4).map((item) => item.start));
    document.body.style.cursor = 'grabbing';
    let lastStart = origStart;
    const onMove = (moveEvent: PointerEvent) => {
      const current = useEditorStore.getState();
      const dx = moveEvent.clientX - originX;
      const desired = origStart + dx / current.zoom;
      const candidates = [...cueSnapCandidates(current.project.subtitles, cue.id), current.playhead];
      const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
      const maxStart = Number.isFinite(nextStart) ? nextStart - cueDuration : Infinity;
      const newStart = clamp(roundToFrame(snapped, fpsNow), prevEnd, Math.max(prevEnd, maxStart));
      if (Math.abs(newStart - lastStart) > 1e-4) {
        lastStart = newStart;
        current.previewEdit((draft) => {
          const target = draft.subtitles.find((item) => item.id === cue.id);
          if (!target) return;
          target.start = newStart;
          target.end = newStart + cueDuration;
        });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      finishGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleCueTrim = (event: ReactPointerEvent<HTMLSpanElement>, cue: SubtitleCue, edge: 'start' | 'end') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    const initial = useEditorStore.getState();
    initial.pause();
    initial.setSelection({ type: 'cue', id: cue.id });
    initial.beginGesture();
    const startProject = initial.project;
    const fpsNow = startProject.settings.fps;
    const originX = event.clientX;
    const origStart = cue.start;
    const origEnd = cue.end;
    const others = startProject.subtitles.filter((item) => item.id !== cue.id);
    const prevEnd = Math.max(0, ...others.filter((item) => item.end <= origStart + 1e-4).map((item) => item.end));
    const nextStart = Math.min(Infinity, ...others.filter((item) => item.start >= origEnd - 1e-4).map((item) => item.start));
    document.body.style.cursor = 'ew-resize';
    let last = { start: origStart, end: origEnd };
    const onMove = (moveEvent: PointerEvent) => {
      const current = useEditorStore.getState();
      const dx = moveEvent.clientX - originX;
      const candidates = [...cueSnapCandidates(current.project.subtitles, cue.id), current.playhead];
      if (edge === 'start') {
        const desired = origStart + dx / current.zoom;
        const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
        const newStart = clamp(roundToFrame(snapped, fpsNow), prevEnd, origEnd - MIN_CUE);
        if (Math.abs(newStart - last.start) > 1e-4) {
          last = { ...last, start: newStart };
          current.previewEdit((draft) => {
            const target = draft.subtitles.find((item) => item.id === cue.id);
            if (target) target.start = newStart;
          });
        }
      } else {
        const desired = origEnd + dx / current.zoom;
        const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
        const upper = Number.isFinite(nextStart) ? nextStart : Infinity;
        const newEnd = clamp(roundToFrame(snapped, fpsNow), origStart + MIN_CUE, upper);
        if (Math.abs(newEnd - last.end) > 1e-4) {
          last = { ...last, end: newEnd };
          current.previewEdit((draft) => {
            const target = draft.subtitles.find((item) => item.id === cue.id);
            if (target) target.end = newEnd;
          });
        }
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      finishGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const fitTimeline = () => {
    const element = scrollRef.current;
    if (!element) return;
    if (duration <= 0.02) {
      setZoom(72);
    } else {
      setZoom(clamp((element.clientWidth - 36) / duration, 20, 220));
    }
    element.scrollTo({ left: 0, behavior: 'smooth' });
  };

  const orderedCues = useMemo(() => sortCues(project.subtitles), [project.subtitles]);

  return (
    <section className="timeline-panel">
      <div className="timeline-toolbar">
        <div className="tl-tool-group">
          <div className="tl-title">
            <span className="panel-kicker">TIMELINE</span>
            <strong>时间线</strong>
          </div>
          <div className="tl-divider" />
          <button type="button" className="icon-btn" disabled={pastLength === 0} onClick={undo} title="撤销（Ctrl+Z）" aria-label="撤销">
            <Undo2 size={16} />
          </button>
          <button type="button" className="icon-btn" disabled={futureLength === 0} onClick={redo} title="重做（Ctrl+Shift+Z）" aria-label="重做">
            <Redo2 size={16} />
          </button>
          <div className="tl-divider" />
          <button
            type="button"
            className="tool-btn"
            disabled={!canSplit}
            onClick={() => {
              if (!splitAtPlayhead()) showToast('请先把播放头移到片段内部。', 'info');
            }}
            title="在播放头处分割（S）"
          >
            <Scissors size={15} />
            <span>分割</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!selection}
            onClick={removeSelection}
            title="删除选中（Delete）"
            aria-label="删除选中"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={selection?.type !== 'clip'}
            onClick={() => {
              if (!duplicateSelection()) showToast('请先选中一个画面或音频片段。', 'info');
            }}
            title="复制选中片段"
            aria-label="复制选中片段"
          >
            <Copy size={15} />
          </button>
          <div className="tl-divider" />
          <button
            type="button"
            className="tool-btn tl-add-track"
            disabled={audioTrackList.length >= 3}
            onClick={addAudioTrack}
            title={audioTrackList.length >= 3 ? '最多 3 条音频轨' : '新增一条音频轨'}
          >
            <Plus size={14} />
            <Music size={14} />
            <span>音轨</span>
          </button>
        </div>

        <div className="tl-tool-group tl-tool-right">
          <button
            type="button"
            className={`tool-btn tl-snap-btn ${snap ? 'is-active' : ''}`}
            onClick={() => setSnap(!snap)}
            title={snap ? '已开启吸附：靠近播放头和其他片段边缘时自动对齐' : '已关闭吸附'}
            aria-pressed={snap}
          >
            <Magnet size={15} />
            <span>吸附</span>
          </button>
          <div className="tl-zoom">
            <button type="button" className="tl-zoom-btn" onClick={() => setZoom(zoom - 12)} title="缩小时间线" aria-label="缩小时间线">
              <Minus size={13} />
            </button>
            <input
              type="range"
              className="range range-zoom"
              min={20}
              max={220}
              step={1}
              value={Math.min(220, zoom)}
              aria-label="时间线缩放"
              onChange={(event) => setZoom(Number(event.target.value))}
            />
            <button type="button" className="tl-zoom-btn" onClick={() => setZoom(zoom + 12)} title="放大时间线" aria-label="放大时间线">
              <Plus size={13} />
            </button>
          </div>
          <button type="button" className="tool-btn tl-fit-btn" onClick={fitTimeline} title="缩放到适合当前项目长度">
            <Maximize2 size={14} />
            <span>适合</span>
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="tl-labels">
          <div className="tl-ruler-spacer">
            <Menu size={12} />
            <span>轨道</span>
          </div>
          {tracks.map((track) => (
            <div key={track.id} className={`tl-label ${trackHeightClass(track)} kind-${track.kind}`}>
              <span className="tl-label-icon">{trackIcon(track)}</span>
              <span className="tl-label-name">{track.name}</span>
              {track.kind === 'audio' && (
                <button
                  type="button"
                  className="tl-label-remove"
                  onClick={() => removeAudioTrack(track.id)}
                  title={`删除音轨「${track.name}」`}
                  aria-label={`删除音轨 ${track.name}`}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="tl-scroll" ref={scrollRef}>
          <div
            className="tl-content"
            ref={contentRef}
            style={{ width: `${contentWidth}px`, '--grid-step': `${major * zoom}px` } as CSSProperties}
          >
            <div
              className="tl-ruler"
              onPointerDown={startScrub}
              title="点击或拖动以移动播放头"
            >
              {ticks.minors.map((tick) => (
                <span key={`minor-${tick}`} className="tl-tick minor" style={{ left: `${tick * zoom}px` }} />
              ))}
              {ticks.majors.map((tick) => (
                <span key={`major-${tick}`} className="tl-tick major" style={{ left: `${tick * zoom}px` }}>
                  <span className="tl-tick-label">{rulerLabel(tick, major)}</span>
                </span>
              ))}
            </div>

            <div className="tl-lanes">
              {tracks.map((track) => {
                const trackClips = project.clips.filter((clip) => clip.trackId === track.id);
                const cues = track.kind === 'subtitle' ? orderedCues : [];
                const empty = track.kind === 'subtitle' ? cues.length === 0 : trackClips.length === 0;
                return (
                  <div
                    key={track.id}
                    className={`tl-lane ${trackHeightClass(track)} lane-${track.kind}`}
                    onPointerDown={startScrub}
                  >
                    {empty && (
                      <div className="lane-empty-hint">
                        {track.kind === 'video'
                          ? '点击左侧素材卡片，把画面放上时间线'
                          : track.kind === 'audio'
                            ? '空音轨 · 可放入背景音乐或旁白'
                            : '自动字幕后，字幕片段会出现在这里'}
                      </div>
                    )}
                    {track.kind === 'subtitle'
                      ? cues.map((cue) => (
                          <CueBlock
                            key={cue.id}
                            cue={cue}
                            selected={selectedCueId === cue.id}
                            pps={zoom}
                            onGrab={handleCueGrab}
                            onTrim={handleCueTrim}
                          />
                        ))
                      : trackClips.map((clip) => {
                          const asset = assetById(project, clip.assetId);
                          if (!asset) return null;
                          return (
                            <ClipBlock
                              key={clip.id}
                              clip={clip}
                              asset={asset}
                              selected={selectedClipId === clip.id}
                              colorIndex={track.kind === 'audio' ? audioColorIndex(project, track.id) : 0}
                              pps={zoom}
                              onGrab={handleClipGrab}
                              onTrim={handleClipTrim}
                            />
                          );
                        })}
                  </div>
                );
              })}
            </div>

            <div className="tl-playhead" style={{ left: `${playheadX}px` }} aria-hidden="true">
              <span className="tl-playhead-head" />
              <span className="tl-playhead-line" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
