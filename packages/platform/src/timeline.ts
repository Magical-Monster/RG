import type {
  Clip,
  MediaAsset,
  Project,
  ProjectSettings,
  SubtitleCue,
  Track,
} from './types';

export const SCHEMA_VERSION = 2 as const;

export const DEFAULT_SUBTITLE_STYLE = {
  fontSize: 52,
  color: '#ffffff',
  background: '#000000',
  backgroundOpacity: 0.58,
  bottom: 72,
};

export const RESOLUTION_PRESETS = [
  { id: '16:9', label: '横屏 16:9', width: 1920, height: 1080 },
  { id: '9:16', label: '竖屏 9:16', width: 1080, height: 1920 },
  { id: '1:1', label: '方形 1:1', width: 1080, height: 1080 },
  { id: '4:3', label: '经典 4:3', width: 1440, height: 1080 },
] as const;

export const DEFAULT_SETTINGS: ProjectSettings = {
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0b0b0c',
  subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
};

export const DEFAULT_VIDEO_TRACK_ID = 'track-video';
export const DEFAULT_SUBTITLE_TRACK_ID = 'track-subtitles';

export function makeId(prefix: string): string {
  const bytes = new Uint8Array(5);
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  const random = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}${random}`;
}

export function createDefaultTracks(): Track[] {
  return [
    { id: DEFAULT_VIDEO_TRACK_ID, kind: 'video', name: '主画面' },
    { id: DEFAULT_SUBTITLE_TRACK_ID, kind: 'subtitle', name: '字幕' },
  ];
}

export function createDefaultProject(): Project {
  const now = Date.now();
  return {
    schema: SCHEMA_VERSION,
    id: makeId('project'),
    name: '未命名作品',
    settings: {
      ...DEFAULT_SETTINGS,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
    },
    assets: [],
    tracks: createDefaultTracks(),
    clips: [],
    subtitles: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Repairs a project loaded from disk or received from the renderer. */
export function sanitizeProject(raw: unknown): Project {
  const fallback = createDefaultProject();
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Partial<Project> & Record<string, unknown>;
  const settings = (src.settings ?? {}) as Partial<ProjectSettings>;
  const subtitleStyle = (settings.subtitleStyle ?? {}) as Partial<ProjectSettings['subtitleStyle']>;
  const num = (value: unknown, def: number, min: number, max: number) => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const color = (value: unknown, def: string) =>
    typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : def;
  const tracks = Array.isArray(src.tracks) && src.tracks.length > 0
    ? (src.tracks as Track[]).filter((t) => t && typeof t.id === 'string' && ['video', 'audio', 'subtitle'].includes(t.kind))
    : fallback.tracks;
  if (!tracks.some((t) => t.kind === 'video')) tracks.unshift(fallback.tracks[0]);
  if (!tracks.some((t) => t.kind === 'subtitle')) tracks.push(fallback.tracks[1]);
  const trackIds = new Set(tracks.map((t) => t.id));
  const tracksFixed = tracks.map((t) => ({ ...t, name: typeof t.name === 'string' ? t.name : t.kind }));
  const assets = Array.isArray(src.assets)
    ? (src.assets as MediaAsset[]).filter((a) => a && typeof a.id === 'string' && typeof a.path === 'string')
    : [];
  const assetIds = new Set(assets.map((a) => a.id));
  const clips = Array.isArray(src.clips)
    ? (src.clips as Clip[])
        .filter((c) => c && typeof c.id === 'string' && assetIds.has(c.assetId) && trackIds.has(c.trackId))
        .map((c) => ({
          ...c,
          start: num(c.start, 0, 0, 24 * 3600),
          duration: num(c.duration, 0.1, 0.02, 24 * 3600),
          sourceStart: num(c.sourceStart, 0, 0, 24 * 3600),
          speed: num(c.speed, 1, 0.1, 8),
          volume: num(c.volume, 1, 0, 2),
        }))
    : [];
  const subtitles = Array.isArray(src.subtitles)
    ? normalizeCues(
        (src.subtitles as SubtitleCue[]).filter(
          (c) => c && typeof c.id === 'string' && typeof c.start === 'number' && typeof c.end === 'number' && typeof c.text === 'string',
        ),
      )
    : [];
  const project: Project = {
    schema: SCHEMA_VERSION,
    id: typeof src.id === 'string' ? src.id : fallback.id,
    name: typeof src.name === 'string' && src.name.trim() ? src.name.slice(0, 80) : fallback.name,
    settings: {
      width: Math.round(num(settings.width, 1920, 240, 7680) / 2) * 2,
      height: Math.round(num(settings.height, 1080, 240, 7680) / 2) * 2,
      fps: Math.round(num(settings.fps, 30, 1, 120)),
      background: color(settings.background, DEFAULT_SETTINGS.background),
      subtitleStyle: {
        fontSize: num(subtitleStyle.fontSize, 52, 12, 240),
        color: color(subtitleStyle.color, '#ffffff'),
        background: color(subtitleStyle.background, '#000000'),
        backgroundOpacity: num(subtitleStyle.backgroundOpacity, 0.58, 0, 1),
        bottom: num(subtitleStyle.bottom, 72, 0, 800),
      },
    },
    assets,
    tracks: tracksFixed,
    clips,
    subtitles,
    createdAt: typeof src.createdAt === 'number' ? src.createdAt : fallback.createdAt,
    updatedAt: Date.now(),
  };
  return project;
}

export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}

export function getProjectDuration(project: Project): number {
  let max = 0;
  for (const clip of project.clips) max = Math.max(max, clip.start + clip.duration);
  for (const cue of project.subtitles) max = Math.max(max, cue.end);
  return roundTime(Math.max(0, max));
}

export function roundTime(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

export function roundToFrame(seconds: number, fps: number): number {
  return Math.round(seconds * fps) / fps;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatTimecode(seconds: number, fps: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalFrames = Math.round(safe * fps);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(hours)}:${p(mins)}:${p(secs)}:${p(frames)}`;
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const total = Math.floor(safe + 1e-6);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0';
  if (seconds < 60) {
    const s = seconds.toFixed(1).padStart(4, '0');
    return `0:${s}`;
  }
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function formatPrecise(seconds: number): string {
  return `${seconds.toFixed(3)}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes > 100 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function assetById(project: Project, assetId: string): MediaAsset | undefined {
  return project.assets.find((a) => a.id === assetId);
}

export function clipById(project: Project, clipId: string): Clip | undefined {
  return project.clips.find((c) => c.id === clipId);
}

export function trackById(project: Project, trackId: string): Track | undefined {
  return project.tracks.find((t) => t.id === trackId);
}

export function videoTracks(project: Project): Track[] {
  return project.tracks.filter((t) => t.kind === 'video');
}

/** The default main video track; overlay tracks may be listed before it in project.tracks (top to bottom). */
export function primaryVideoTrack(project: Project): Track {
  return project.tracks.find((t) => t.kind === 'video' && t.id === DEFAULT_VIDEO_TRACK_ID)
    ?? project.tracks.find((t) => t.kind === 'video')
    ?? { id: DEFAULT_VIDEO_TRACK_ID, kind: 'video', name: '主画面' };
}

export function visualClips(project: Project): Clip[] {
  const videoIds = new Set(project.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
  const visualAssetIds = new Set(project.assets.filter((a) => a.kind === 'video' || a.kind === 'image').map((a) => a.id));
  return project.clips
    .filter((c) => videoIds.has(c.trackId) && visualAssetIds.has(c.assetId))
    .sort((a, b) => a.start - b.start);
}

/** Topmost active visual clip at `time` (video tracks are ordered top to bottom in project.tracks). */
export function activeVisualClip(project: Project, time: number): Clip | undefined {
  const visualAssetIds = new Set(project.assets.filter((a) => a.kind === 'video' || a.kind === 'image').map((a) => a.id));
  for (const track of videoTracks(project)) {
    const active = project.clips.find(
      (c) =>
        c.trackId === track.id
        && visualAssetIds.has(c.assetId)
        && time >= c.start - 1e-6
        && time < c.start + c.duration - 1e-6,
    );
    if (active) return active;
  }
  return undefined;
}

export interface VisibleVisualSegment {
  clipId: string | null;
  start: number;
  end: number;
}

/**
 * Flattens multiple video tracks into what the viewer actually sees: the topmost
 * active clip wins, gaps become `clipId: null`. Segments are contiguous from 0
 * to the last visual clip end and merge adjacent intervals with the same clip.
 */
export function visibleVisualSegments(project: Project): VisibleVisualSegment[] {
  const tracks = videoTracks(project);
  const videoIds = new Set(tracks.map((t) => t.id));
  const visualAssetIds = new Set(project.assets.filter((a) => a.kind === 'video' || a.kind === 'image').map((a) => a.id));
  const clips = project.clips.filter((c) => videoIds.has(c.trackId) && visualAssetIds.has(c.assetId));
  if (clips.length === 0) return [];
  const points = new Set<number>([0]);
  for (const clip of clips) {
    points.add(roundTime(clip.start));
    points.add(roundTime(clip.start + clip.duration));
  }
  const bounds = [...points].filter((p) => p >= 0).sort((a, b) => a - b);
  const segments: VisibleVisualSegment[] = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (end - start <= 1e-6) continue;
    const mid = (start + end) / 2;
    let winnerId: string | null = null;
    for (const track of tracks) {
      const active = clips.find(
        (c) => c.trackId === track.id && mid >= c.start - 1e-6 && mid < c.start + c.duration - 1e-6,
      );
      if (active) {
        winnerId = active.id;
        break;
      }
    }
    const last = segments[segments.length - 1];
    if (last && last.clipId === winnerId && Math.abs(last.end - start) <= 1e-6) {
      last.end = end;
    } else {
      segments.push({ clipId: winnerId, start, end });
    }
  }
  return segments;
}

export function audioClips(project: Project): Clip[] {
  const audioTrackIds = new Set(project.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
  return project.clips.filter((c) => audioTrackIds.has(c.trackId)).sort((a, b) => a.start - b.start);
}

export function activeSubtitle(project: Project, time: number): SubtitleCue | undefined {
  return project.subtitles.find((cue) => time >= cue.start - 1e-6 && time < cue.end - 1e-6);
}

export function activeCuesAt(cues: SubtitleCue[], time: number): SubtitleCue[] {
  return cues.filter((cue) => time >= cue.start - 1e-6 && time < cue.end - 1e-6);
}

export function sortCues(cues: SubtitleCue[]): SubtitleCue[] {
  return [...cues].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Clamp, sort and de-overlap cues. Earlier cues win when two cues overlap. */
export function normalizeCues(cues: SubtitleCue[], duration?: number): SubtitleCue[] {
  const cleaned = cues
    .map((cue) => ({
      ...cue,
      text: cue.text.replace(/\r\n?/g, '\n').trim(),
      start: Math.max(0, Number.isFinite(cue.start) ? cue.start : 0),
      end: Number.isFinite(cue.end) ? cue.end : 0,
    }))
    .filter((cue) => cue.text && cue.end - cue.start > 0.02)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const result: SubtitleCue[] = [];
  for (const cue of cleaned) {
    let start = roundTime(cue.start);
    let end = roundTime(cue.end);
    if (duration && duration > 0) {
      if (start >= duration) continue;
      end = Math.min(end, duration);
    }
    const prev = result[result.length - 1];
    if (prev) {
      if (start < prev.end) start = prev.end;
      if (end - start < 0.12) continue;
    }
    if (end - start < 0.05) continue;
    result.push({ ...cue, start, end });
  }
  return result;
}

export function assetDurationLabel(asset: MediaAsset): string {
  return asset.kind === 'image' ? '图片' : formatDuration(asset.duration);
}
