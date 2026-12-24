import {
  Copy,
  Film,
  Image as ImageIcon,
  Lock,
  LockOpen,
  Magnet,
  Maximize2,
  Menu,
  Music,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Volume2,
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
  primaryVideoTrack,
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
  DEFAULT_IMAGE_CLIP_DURATION,
  findDropTargetClip,
  firstFreeStartAfter,
  MAX_AUDIO_TRACKS,
  MAX_VIDEO_TRACKS,
  nearestFreeStart,
  orderedTracks,
  resolveSwapDrop,
  snapTime,
} from '../timelineOps';
import { useEditorStore } from '../store';
import { Waveform } from './Waveform';

const MIN_TRIM = 0.05;
const MIN_CUE = 0.15;
const DRAG_THRESHOLD = 3;
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

type DragVisual = {
  kind: 'clip' | 'cue';
  id: string;
  deltaX: number;
  deltaY: number;
  sourceTrackId?: string;
  targetTrackId?: string;
};

type LibraryDrop = {
  trackId: string;
  start: number;
  duration: number;
  createAudioTrack: boolean;
};

const LANE_HEIGHTS: Record<Track['kind'], number> = { video: 54, audio: 42, subtitle: 36 };

function laneTopOffset(tracks: Track[], trackId: string): number {
  let top = 0;
  for (const track of tracks) {
    if (track.id === trackId) return top;
    top += LANE_HEIGHTS[track.kind];
  }
  return 0;
}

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
  dragDeltaX: number | null;
  dragDeltaY: number;
  locked: boolean;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => void;
  onTrim: (event: ReactPointerEvent<HTMLSpanElement>, clip: Clip, edge: 'start' | 'end') => void;
}

function ClipBlock({ clip, asset, selected, colorIndex, pps, dragDeltaX, dragDeltaY, locked, onGrab, onTrim }: ClipBlockProps) {
  const width = Math.max(8, clip.duration * pps);
  const duration = clip.duration;
  const from = asset.duration > 0 ? clamp(clip.sourceStart / asset.duration, 0, 1) : 0;
  const to = asset.duration > 0 ? clamp((clip.sourceStart + clip.duration * clip.speed) / asset.duration, 0, 1) : 1;
  const dragging = dragDeltaX !== null;
  const style = {
    left: `${clip.start * pps}px`,
    width: `${width}px`,
    ...(dragging ? { '--drag-x': `${dragDeltaX}px`, '--drag-y': `${dragDeltaY}px` } : {}),
  } as CSSProperties;
  const isImage = asset.kind === 'image';
  const classes = [
    'clip-block',
    isImage ? 'clip-visual clip-image' : asset.kind === 'video' ? 'clip-visual clip-video' : 'clip-audio',
    asset.kind === 'audio' ? `audio-color-${colorIndex % 3}` : '',
    selected ? 'is-selected' : '',
    dragging ? 'is-dragging' : '',
    locked ? 'is-locked' : '',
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
      {selected && !locked && (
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
  dragDeltaX: number | null;
  onGrab: (event: ReactPointerEvent<HTMLDivElement>, cue: SubtitleCue) => void;
  onTrim: (event: ReactPointerEvent<HTMLSpanElement>, cue: SubtitleCue, edge: 'start' | 'end') => void;
}

function CueBlock({ cue, selected, pps, dragDeltaX, onGrab, onTrim }: CueBlockProps) {
  const dragging = dragDeltaX !== null;
  const style = {
    left: `${cue.start * pps}px`,
    width: `${Math.max(10, (cue.end - cue.start) * pps)}px`,
    ...(dragging ? { '--drag-x': `${dragDeltaX}px` } : {}),
  } as CSSProperties;
  return (
    <div
      className={`cue-block ${selected ? 'is-selected' : ''} ${dragging ? 'is-dragging' : ''}`}
      style={style}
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
  const addVideoTrack = useEditorStore((state) => state.addVideoTrack);
  const removeVideoTrack = useEditorStore((state) => state.removeVideoTrack);
  const addAssetToTimeline = useEditorStore((state) => state.addAssetToTimeline);
  const draggingAssetId = useEditorStore((state) => state.draggingAssetId);
  const setDraggingAssetId = useEditorStore((state) => state.setDraggingAssetId);
  const renameTrack = useEditorStore((state) => state.renameTrack);
  const toggleTrackMute = useEditorStore((state) => state.toggleTrackMute);
  const toggleTrackLock = useEditorStore((state) => state.toggleTrackLock);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const showToast = useEditorStore((state) => state.showToast);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(900);
  const [dragVisual, setDragVisual] = useState<DragVisual | null>(null);
  const [libraryDrop, setLibraryDrop] = useState<LibraryDrop | null>(null);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [trackNameDraft, setTrackNameDraft] = useState('');

  const duration = getProjectDuration(project);
  const fps = project.settings.fps;
  const tracks = useMemo(() => orderedTracks(project), [project]);
  const audioTrackList = useMemo(() => audioTracks(project), [project]);
  const videoTrackList = useMemo(
    () => project.tracks.filter((track) => track.kind === 'video'),
    [project.tracks],
  );
  const mainVideoTrackId = primaryVideoTrack(project).id;
  const draggedAsset = useMemo(
    () => (draggingAssetId ? project.assets.find((asset) => asset.id === draggingAssetId) : undefined),
    [project.assets, draggingAssetId],
  );
  const selectedClipId = selection?.type === 'clip' ? selection.id : null;
  const selectedCueId = selection?.type === 'cue' ? selection.id : null;
  const selectedClipLocked = Boolean(
    selection?.type === 'clip'
      && project.clips.some(
        (clip) => clip.id === selection.id && project.tracks.find((track) => track.id === clip.trackId)?.locked,
      ),
  );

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
  const canSplit = useMemo(() => {
    const lockedTrackIds = new Set(
      project.tracks.filter((track) => track.locked).map((track) => track.id),
    );
    return project.clips.some(
      (clip) =>
        !lockedTrackIds.has(clip.trackId)
        && playhead > clip.start + MIN_TRIM
        && playhead < clipEnd(clip) - MIN_TRIM,
    );
  }, [project.clips, project.tracks, playhead]);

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
    if (!draggingAssetId) setLibraryDrop(null);
  }, [draggingAssetId]);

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

  const trackAtClientY = (clientY: number, trackList: Track[]): Track | null => {
    const lanes = lanesRef.current;
    if (!lanes) return null;
    const rect = lanes.getBoundingClientRect();
    const y = clientY - rect.top;
    let top = 0;
    for (const track of trackList) {
      const height = LANE_HEIGHTS[track.kind];
      if (y >= top && y < top + height) return track;
      top += height;
    }
    return null;
  };

  const libraryDropAt = (clientX: number, track: Track): LibraryDrop | null => {
    if (!draggedAsset || track.locked || track.kind === 'subtitle') return null;
    const isVisual = draggedAsset.kind === 'video' || draggedAsset.kind === 'image';
    let createAudioTrack = false;
    if (isVisual) {
      if (track.kind !== 'video') return null;
    } else if (track.kind !== 'audio') {
      if (audioTrackList.length > 0 || audioTrackList.length >= MAX_AUDIO_TRACKS) return null;
      createAudioTrack = true;
    }
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const clipDuration = draggedAsset.kind === 'image'
      ? DEFAULT_IMAGE_CLIP_DURATION
      : Math.max(0.1, roundTime(draggedAsset.duration));
    const fpsNow = project.settings.fps;
    let desired = roundToFrame(Math.max(0, (clientX - rect.left) / zoom), fpsNow);
    if (snap) {
      const candidates = [
        ...(createAudioTrack ? [0] : clipSnapCandidates(project, track.id)),
        playhead,
      ];
      desired = snapTime(desired, candidates, 9 / zoom, true, fpsNow);
    }
    const start = createAudioTrack
      ? desired
      : nearestFreeStart(project.clips, track.id, desired, clipDuration);
    return { trackId: track.id, start, duration: clipDuration, createAudioTrack };
  };

  const handleClipGrab = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const initial = useEditorStore.getState();
    const sourceTrack = initial.project.tracks.find((track) => track.id === clip.trackId);
    if (sourceTrack?.locked) {
      initial.showToast('轨道已锁定，解锁后才能拖动片段。', 'info');
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    initial.pause();
    initial.setSelection({ type: 'clip', id: clip.id });
    const originX = event.clientX;
    const originY = event.clientY;
    const originalStart = clip.start;
    const originalDuration = clip.duration;
    const fpsNow = initial.project.settings.fps;
    const canChangeTrack = sourceTrack?.kind === 'audio' || sourceTrack?.kind === 'video';
    let totalDx = 0;
    let totalDy = 0;
    let targetTrackId = clip.trackId;
    let dragging = false;
    document.body.style.cursor = 'grabbing';
    const onMove = (moveEvent: PointerEvent) => {
      totalDx = moveEvent.clientX - originX;
      totalDy = moveEvent.clientY - originY;
      if (!dragging) {
        if (Math.abs(totalDx) < DRAG_THRESHOLD && !(canChangeTrack && Math.abs(totalDy) >= DRAG_THRESHOLD)) return;
        dragging = true;
      }
      const current = useEditorStore.getState();
      const zoomNow = current.zoom;
      const dx = Math.max(totalDx, -originalStart * zoomNow);
      let deltaY = 0;
      let nextTargetId = clip.trackId;
      if (canChangeTrack) {
        const trackList = orderedTracks(current.project);
        const hovered = trackAtClientY(moveEvent.clientY, trackList);
        if (hovered && hovered.kind === sourceTrack?.kind && !hovered.locked) {
          nextTargetId = hovered.id;
          deltaY = laneTopOffset(trackList, hovered.id) - laneTopOffset(trackList, clip.trackId);
        }
      }
      targetTrackId = nextTargetId;
      setDragVisual({
        kind: 'clip',
        id: clip.id,
        deltaX: dx,
        deltaY,
        sourceTrackId: clip.trackId,
        targetTrackId: nextTargetId,
      });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.cursor = '';
      setDragVisual(null);
    };
    const onCancel = () => cleanup();
    const onUp = () => {
      cleanup();
      if (!dragging) return;
      const current = useEditorStore.getState();
      const zoomNow = current.zoom;
      const desired = originalStart + totalDx / zoomNow;
      const targetTrack = current.project.tracks.find((track) => track.id === targetTrackId);
      if (!targetTrack || targetTrack.locked) return;
      if (targetTrackId === clip.trackId) {
        const targetClip = findDropTargetClip(current.project.clips, clip.trackId, clip.id, desired, originalDuration);
        if (targetClip) {
          const changes = resolveSwapDrop(current.project.clips, clip.trackId, clip.id, targetClip.id);
          if (changes.length > 0) {
            current.beginGesture();
            current.previewEdit((draft) => {
              for (const change of changes) {
                const target = draft.clips.find((item) => item.id === change.id);
                if (target) target.start = change.start;
              }
            });
            current.endGesture();
            return;
          }
        }
      }
      const candidates = [...clipSnapCandidates(current.project, targetTrackId, clip.id), current.playhead];
      const snapped = snapTime(desired, candidates, 9 / zoomNow, current.snap, fpsNow);
      const resolved = nearestFreeStart(current.project.clips, targetTrackId, snapped, originalDuration, clip.id);
      const trackChanged = targetTrackId !== clip.trackId;
      if (!trackChanged && Math.abs(resolved - originalStart) <= 0.0005) return;
      current.beginGesture();
      current.previewEdit((draft) => {
        const target = draft.clips.find((item) => item.id === clip.id);
        if (!target) return;
        target.start = resolved;
        target.trackId = targetTrackId;
      });
      current.endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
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
    if (initial.project.tracks.find((track) => track.id === clip.trackId)?.locked) {
      initial.showToast('轨道已锁定，解锁后才能修剪片段。', 'info');
      return;
    }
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
    const startProject = initial.project;
    const fpsNow = startProject.settings.fps;
    const originX = event.clientX;
    const origStart = cue.start;
    const origEnd = cue.end;
    const cueDuration = origEnd - origStart;
    const others = startProject.subtitles.filter((item) => item.id !== cue.id);
    const prevEnd = Math.max(0, ...others.filter((item) => item.end <= origStart + 1e-4).map((item) => item.end));
    const nextStart = Math.min(Infinity, ...others.filter((item) => item.start >= origEnd - 1e-4).map((item) => item.start));
    let totalDx = 0;
    let dragging = false;
    document.body.style.cursor = 'grabbing';
    const onMove = (moveEvent: PointerEvent) => {
      totalDx = moveEvent.clientX - originX;
      if (!dragging) {
        if (Math.abs(totalDx) < DRAG_THRESHOLD) return;
        dragging = true;
      }
      const zoomNow = useEditorStore.getState().zoom;
      const dx = Math.max(totalDx, -origStart * zoomNow);
      setDragVisual({ kind: 'cue', id: cue.id, deltaX: dx, deltaY: 0 });
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.cursor = '';
      setDragVisual(null);
    };
    const onCancel = () => cleanup();
    const onUp = () => {
      cleanup();
      if (!dragging) return;
      const current = useEditorStore.getState();
      const desired = origStart + totalDx / current.zoom;
      const candidates = [...cueSnapCandidates(current.project.subtitles, cue.id), current.playhead];
      const snapped = snapTime(desired, candidates, 9 / current.zoom, current.snap, fpsNow);
      const maxStart = Number.isFinite(nextStart) ? nextStart - cueDuration : Infinity;
      const newStart = clamp(roundToFrame(snapped, fpsNow), prevEnd, Math.max(prevEnd, maxStart));
      if (Math.abs(newStart - origStart) <= 1e-4) return;
      current.beginGesture();
      current.previewEdit((draft) => {
        const target = draft.subtitles.find((item) => item.id === cue.id);
        if (!target) return;
        target.start = newStart;
        target.end = newStart + cueDuration;
      });
      current.endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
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
              if (!splitAtPlayhead()) showToast('请先把播放头移到未锁定的片段内部。', 'info');
            }}
            title="在播放头处分割（S）"
          >
            <Scissors size={15} />
            <span>分割</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!selection || selectedClipLocked}
            onClick={removeSelection}
            title={selectedClipLocked ? '轨道已锁定，解锁后才能删除' : '删除选中（Delete）'}
            aria-label="删除选中"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={selection?.type !== 'clip' || selectedClipLocked}
            onClick={() => {
              if (useEditorStore.getState().selection?.type !== 'clip') {
                showToast('请先选中一个画面或音频片段。', 'info');
                return;
              }
              duplicateSelection();
            }}
            title={selectedClipLocked ? '轨道已锁定，解锁后才能复制' : '复制选中片段'}
            aria-label="复制选中片段"
          >
            <Copy size={15} />
          </button>
          <div className="tl-divider" />
          <button
            type="button"
            className="tool-btn tl-add-track"
            disabled={videoTrackList.length >= MAX_VIDEO_TRACKS}
            onClick={addVideoTrack}
            title={
              videoTrackList.length >= MAX_VIDEO_TRACKS
                ? `最多 ${MAX_VIDEO_TRACKS} 条画面轨（含主画面轨）`
                : '新增一条叠加画面轨（位于画面轨最上层）'
            }
          >
            <Plus size={14} />
            <Film size={14} />
            <span>画面轨</span>
          </button>
          <button
            type="button"
            className="tool-btn tl-add-track"
            disabled={audioTrackList.length >= MAX_AUDIO_TRACKS}
            onClick={addAudioTrack}
            title={audioTrackList.length >= MAX_AUDIO_TRACKS ? `最多 ${MAX_AUDIO_TRACKS} 条音频轨` : '新增一条音频轨'}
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
            <div
              key={track.id}
              className={`tl-label ${trackHeightClass(track)} kind-${track.kind} ${track.locked ? 'is-locked' : ''}`}
            >
              <span className="tl-label-icon">{trackIcon(track)}</span>
              {editingTrackId === track.id ? (
                <input
                  className="tl-label-input"
                  value={trackNameDraft}
                  autoFocus
                  maxLength={24}
                  aria-label={`重命名轨道 ${track.name}`}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setTrackNameDraft(event.target.value)}
                  onBlur={(event) => {
                    renameTrack(track.id, event.currentTarget.value);
                    setEditingTrackId(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      event.currentTarget.value = track.name;
                      event.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <span
                  className="tl-label-name"
                  title={`${track.name}（双击重命名）`}
                  onDoubleClick={() => {
                    setTrackNameDraft(track.name);
                    setEditingTrackId(track.id);
                  }}
                >
                  {track.name}
                </span>
              )}
              {track.kind !== 'subtitle' && (
                <button
                  type="button"
                  className={`tl-label-btn tl-label-mute ${track.muted ? 'is-on' : ''}`}
                  onClick={() => toggleTrackMute(track.id)}
                  title={track.muted ? `取消静音「${track.name}」` : `静音「${track.name}」的声音`}
                  aria-label={track.muted ? `取消静音 ${track.name}` : `静音 ${track.name}`}
                  aria-pressed={Boolean(track.muted)}
                >
                  {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                </button>
              )}
              {track.kind !== 'subtitle' && (
                <button
                  type="button"
                  className={`tl-label-btn tl-label-lock ${track.locked ? 'is-on' : ''}`}
                  onClick={() => toggleTrackLock(track.id)}
                  title={track.locked ? `解锁轨道「${track.name}」` : `锁定轨道「${track.name}」`}
                  aria-label={track.locked ? `解锁轨道 ${track.name}` : `锁定轨道 ${track.name}`}
                  aria-pressed={Boolean(track.locked)}
                >
                  {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
                </button>
              )}
              {track.kind === 'video' && track.id !== mainVideoTrackId && (
                <button
                  type="button"
                  className="tl-label-remove"
                  disabled={Boolean(track.locked)}
                  onClick={() => removeVideoTrack(track.id)}
                  title={track.locked ? '轨道已锁定，先解锁再删除' : `删除叠加画面轨「${track.name}」`}
                  aria-label={`删除画面轨 ${track.name}`}
                >
                  <X size={12} />
                </button>
              )}
              {track.kind === 'audio' && (
                <button
                  type="button"
                  className="tl-label-remove"
                  disabled={Boolean(track.locked)}
                  onClick={() => removeAudioTrack(track.id)}
                  title={track.locked ? '轨道已锁定，先解锁再删除' : `删除音轨「${track.name}」`}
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

            <div className="tl-lanes" ref={lanesRef}>
              {tracks.map((track) => {
                const trackClips = project.clips.filter((clip) => clip.trackId === track.id);
                const cues = track.kind === 'subtitle' ? orderedCues : [];
                const empty = track.kind === 'subtitle' ? cues.length === 0 : trackClips.length === 0;
                const isDropTarget = (dragVisual?.kind === 'clip'
                  && dragVisual.sourceTrackId !== undefined
                  && dragVisual.sourceTrackId !== track.id
                  && dragVisual.targetTrackId === track.id)
                  || Boolean(libraryDrop && libraryDrop.trackId === track.id);
                return (
                  <div
                    key={track.id}
                    className={`tl-lane ${trackHeightClass(track)} lane-${track.kind}${track.locked ? ' is-locked' : ''}${track.muted && track.kind !== 'subtitle' ? ' is-muted' : ''}${isDropTarget ? ' is-drop-target' : ''}`}
                    onPointerDown={startScrub}
                    onDragOver={(event) => {
                      if (!draggedAsset) return;
                      const drop = libraryDropAt(event.clientX, track);
                      if (!drop) {
                        setLibraryDrop((prev) => (prev ? null : prev));
                        return;
                      }
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'copy';
                      setLibraryDrop((prev) => (
                        prev
                        && prev.trackId === drop.trackId
                        && prev.start === drop.start
                        && prev.duration === drop.duration
                        && prev.createAudioTrack === drop.createAudioTrack
                          ? prev
                          : drop
                      ));
                    }}
                    onDragLeave={(event) => {
                      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                      setLibraryDrop((prev) => (prev && prev.trackId === track.id ? null : prev));
                    }}
                    onDrop={(event) => {
                      if (!draggedAsset) return;
                      const drop = libraryDropAt(event.clientX, track);
                      if (!drop) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const assetId = draggedAsset.id;
                      setLibraryDrop(null);
                      setDraggingAssetId(null);
                      addAssetToTimeline(assetId, {
                        trackId: drop.createAudioTrack ? undefined : track.id,
                        start: drop.start,
                      });
                    }}
                  >
                    {empty && (
                      <div className="lane-empty-hint">
                        {track.kind === 'video'
                          ? '点击左侧素材卡片或拖入素材，把画面放上时间线'
                          : track.kind === 'audio'
                            ? '空音轨 · 可拖入背景音乐或旁白'
                            : '自动字幕后，字幕片段会出现在这里'}
                      </div>
                    )}
                    {libraryDrop && libraryDrop.trackId === track.id && draggedAsset && (
                      <div
                        className={`lane-drop-ghost kind-${draggedAsset.kind}`}
                        style={{
                          left: `${libraryDrop.start * zoom}px`,
                          width: `${Math.max(18, libraryDrop.duration * zoom)}px`,
                        }}
                      >
                        {draggedAsset.name}
                        {libraryDrop.createAudioTrack ? ' · 松开新建音轨' : ''}
                      </div>
                    )}
                    {track.kind === 'subtitle'
                      ? cues.map((cue) => (
                          <CueBlock
                            key={cue.id}
                            cue={cue}
                            selected={selectedCueId === cue.id}
                            pps={zoom}
                            dragDeltaX={dragVisual?.kind === 'cue' && dragVisual.id === cue.id ? dragVisual.deltaX : null}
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
                              dragDeltaX={dragVisual?.kind === 'clip' && dragVisual.id === clip.id ? dragVisual.deltaX : null}
                              dragDeltaY={dragVisual?.kind === 'clip' && dragVisual.id === clip.id ? dragVisual.deltaY : 0}
                              locked={Boolean(track.locked)}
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
