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

export function primaryVideoTrack(project: Project): Track {
  return project.tracks.find((t) => t.kind === 'video') ?? { id: DEFAULT_VIDEO_TRACK_ID, kind: 'video', name: '主画面' };
}

export function visualClips(project: Project): Clip[] {
  const videoIds = new Set(project.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
  const visualAssetIds = new Set(project.assets.filter((a) => a.kind === 'video' || a.kind === 'image').map((a) => a.id));
  return project.clips
    .filter((c) => videoIds.has(c.trackId) && visualAssetIds.has(c.assetId))
    .sort((a, b) => a.start - b.start);
}

export function activeVisualClip(project: Project, time: number): Clip | undefined {
  return visualClips(project).find((c) => time >= c.start - 1e-6 && time < c.start + c.duration - 1e-6);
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

/* ----------------------------- SRT / VTT parsing ---------------------------- */

const TIMESTAMP = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`;
const TIMING_RE = new RegExp(String.raw`^\s*${TIMESTAMP}\s*-->\s*${TIMESTAMP}(?:\s+.*)?$`);

function parseTimestamp(h: string | undefined, m: string, s: string, ms: string | undefined): number {
  const frac = ms ? Number(ms.padEnd(3, '0').slice(0, 3)) / 1000 : 0;
  return (Number(h ?? 0) * 3600) + (Number(m) * 60) + Number(s) + frac;
}

function cleanSubtitleMarkup(text: string): string {
  return text
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\{\\[^}]+\}/g, '')
    .trim();
}

export function parseSubtitleText(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  let inlineIndex = 0;
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd());
    if (!lines.length) continue;
    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0]) || /^STYLE\b/i.test(lines[0])) {
      const rest = lines.slice(1);
      if (!rest.some((line) => TIMING_RE.test(line))) continue;
    }
    const timingIndex = lines.findIndex((line) => TIMING_RE.test(line));
    if (timingIndex < 0) continue;
    const match = TIMING_RE.exec(lines[timingIndex])!;
    const start = parseTimestamp(match[1], match[2], match[3], match[4]);
    const end = parseTimestamp(match[5], match[6], match[7], match[8]);
    const text = cleanSubtitleMarkup(lines.slice(timingIndex + 1).join('\n'));
    if (!text || end <= start) continue;
    inlineIndex += 1;
    cues.push({ id: `cue_imp_${Date.now().toString(36)}${inlineIndex}`, start, end, text });
  }
  return normalizeCues(cues);
}

export function srtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function vttTimestamp(seconds: number): string {
  return srtTimestamp(seconds).replace(',', '.');
}

export function formatSrt(cues: SubtitleCue[]): string {
  const sorted = normalizeCues(cues);
  return sorted
    .map((cue, index) => `${index + 1}\n${srtTimestamp(cue.start)} --> ${srtTimestamp(cue.end)}\n${cue.text.trim()}`)
    .join('\n\n') + (sorted.length ? '\n' : '');
}

export function formatVtt(cues: SubtitleCue[]): string {
  const sorted = normalizeCues(cues);
  return 'WEBVTT\n\n' + sorted
    .map((cue) => `${vttTimestamp(cue.start)} --> ${vttTimestamp(cue.end)}\n${cue.text.trim()}`)
    .join('\n\n') + (sorted.length ? '\n' : '');
}

/* -------------------------- Caption text layout --------------------------- */

export function charUnits(ch: string): number {
  if (!ch) return 0;
  if (/\s/.test(ch)) return 0.32;
  if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch)) return 1;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[ilI1.,:;'!|]/.test(ch)) return 0.3;
  if (/[mwMW@]/.test(ch)) return 0.85;
  return 0.56;
}

export function visualUnits(text: string): number {
  let total = 0;
  for (const ch of text) total += charUnits(ch);
  return total;
}

function splitParagraphs(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** Greedy word/character-aware wrapping used for FFmpeg drawtext and sample layouts. */
export function wrapCaption(text: string, maxUnits: number): string {
  const limit = Math.max(4, maxUnits);
  const output: string[] = [];
  for (const paragraph of splitParagraphs(text)) {
    const tokens: string[] = [];
    let buffer = '';
    for (const ch of paragraph) {
      if (/\s/.test(ch)) {
        if (buffer) {
          tokens.push(buffer);
          buffer = '';
        }
        tokens.push(' ');
      } else if (charUnits(ch) >= 1) {
        if (buffer) {
          tokens.push(buffer);
          buffer = '';
        }
        tokens.push(ch);
      } else {
        buffer += ch;
      }
    }
    if (buffer) tokens.push(buffer);
    const lines: string[] = [];
    let line = '';
    let units = 0;
    for (const token of tokens) {
      if (token === ' ') {
        if (line) {
          line += ' ';
          units += 0.32;
        }
        continue;
      }
      const tokenUnits = visualUnits(token);
      if (line && units + tokenUnits > limit) {
        lines.push(line.trimEnd());
        line = token;
        units = tokenUnits;
      } else {
        line += token;
        units += tokenUnits;
      }
    }
    if (line.trim()) lines.push(line.trimEnd());
    output.push(...(lines.length ? lines : ['']));
  }
  return output.join('\n');
}

export function wrapCaptionLines(text: string, maxUnits: number): string[] {
  return wrapCaption(text, maxUnits).split('\n').filter((line) => line.length > 0);
}

function tokenizeForSplit(text: string): string[] {
  // Clauses ending in punctuation, then further split over-long clauses.
  const clauses = text.match(/[^。！？!?；;，,、：:.]+[。！？!?；;，,、：:.]*/g) ?? [text];
  return clauses.map((c) => c.trim()).filter(Boolean);
}

function hardSplit(token: string, maxUnits: number): string[] {
  const chars = [...token];
  const pieces: string[] = [];
  let current = '';
  let units = 0;
  for (const ch of chars) {
    const u = charUnits(ch);
    if (current && units + u > maxUnits) {
      pieces.push(current);
      current = ch;
      units = u;
    } else {
      current += ch;
      units += u;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

/**
 * Split an ASR segment into shorter, readable cues. Timing is apportioned by
 * visible text length so captions stay within the original spoken interval.
 */
export function splitCueByLength(cue: SubtitleCue, maxUnits = 24): SubtitleCue[] {
  const text = cue.text.trim();
  if (!text) return [];
  if (visualUnits(text) <= maxUnits) return [cue];
  const chunks: string[] = [];
  let current = '';
  for (const clause of tokenizeForSplit(text)) {
    const parts = visualUnits(clause) > maxUnits ? hardSplit(clause, maxUnits) : [clause];
    for (const part of parts) {
      const sep = current && /[A-Za-z0-9]$/.test(current) && /^[A-Za-z0-9]/.test(part) ? ' ' : '';
      if (current && visualUnits(current + sep + part) > maxUnits) {
        chunks.push(current.trim());
        current = part;
      } else {
        current += sep + part;
      }
    }
  }
  if (current.trim()) chunks.push(current.trim());
  const usable = chunks.filter(Boolean);
  if (usable.length <= 1) return [cue];
  const weights = usable.map((chunk) => Math.max(1, visualUnits(chunk)));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalDuration = cue.end - cue.start;
  const result: SubtitleCue[] = [];
  let cursor = cue.start;
  for (let i = 0; i < usable.length; i += 1) {
    const duration = i === usable.length - 1
      ? cue.end - cursor
      : Math.max(0.3, (totalDuration * weights[i]) / totalWeight);
    const end = i === usable.length - 1 ? cue.end : Math.min(cue.end, cursor + duration);
    result.push({
      id: `${cue.id}_${i}`,
      start: roundTime(cursor),
      end: roundTime(end),
      text: usable[i],
    });
    cursor = end;
  }
  return result.filter((c) => c.end - c.start > 0.04);
}

export function splitLongCues(cues: SubtitleCue[], maxUnits = 24): SubtitleCue[] {
  return normalizeCues(cues.flatMap((cue) => splitCueByLength(cue, maxUnits)));
}

/** Normalize punctuation spoken text from ASR into clean Chinese typography. */
export function polishAsrText(input: string): string {
  let text = input.replace(/\s+/g, ' ').trim();
  if (!/[\u3400-\u9fff]/.test(text)) return text;
  text = text
    .replace(/([\u3400-\u9fff])\s*,\s*/g, '$1，')
    .replace(/,(\s*)(?=[\u3400-\u9fff])/g, '，')
    .replace(/([\u3400-\u9fff])\s*;\s*/g, '$1；')
    .replace(/;(\s*)(?=[\u3400-\u9fff])/g, '；')
    .replace(/([\u3400-\u9fff])\s*:\s*/g, '$1：')
    .replace(/:(\s*)(?=[\u3400-\u9fff])/g, '：')
    .replace(/\.(\s*)(?=[\u3400-\u9fff])/g, '。')
    .replace(/\?(\s*)(?=[\u3400-\u9fff])/g, '？')
    .replace(/!(\s*)(?=[\u3400-\u9fff])/g, '！')
    .replace(/([\u3400-\u9fff])[ \t]+([\u3400-\u9fff])/g, '$1$2')
    .replace(/\s+([，。！？；：、])/g, '$1')
    .replace(/([，。！？；：、])\s+/g, '$1');
  return text;
}

export const NON_SPEECH_RE = /^(?:[\(\[（【].{0,24}(?:音乐|音樂|music|字幕|subtitle|掌声|掌聲|applause|笑声|笑聲|laughter|silence)[^)\]）】]*[\)\]）】]|[♪♫\s]+)$/i;

export function stripNonSpeechCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues.filter((cue) => !NON_SPEECH_RE.test(cue.text.trim()));
}

export function assetDurationLabel(asset: MediaAsset): string {
  return asset.kind === 'image' ? '图片' : formatDuration(asset.duration);
}
