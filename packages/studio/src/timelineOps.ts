import type { Clip, Project, SubtitleCue, Track } from '@yingjian/platform';
import { clamp, clipEnd, roundToFrame } from '@yingjian/platform';

const EPS = 1e-6;

/** Total video tracks including the main track. */
export const MAX_VIDEO_TRACKS = 4;
/** Total audio tracks. */
export const MAX_AUDIO_TRACKS = 5;
/** Default duration for image clips dropped/added to the timeline (seconds). */
export const DEFAULT_IMAGE_CLIP_DURATION = 5;

export interface FreeRange {
  start: number;
  end: number;
}

export function clipsOnTrack(clips: Clip[], trackId: string, excludeId?: string): Clip[] {
  return clips
    .filter((clip) => clip.trackId === trackId && clip.id !== excludeId)
    .sort((a, b) => a.start - b.start || a.duration - b.duration);
}

export function freeRanges(clips: Clip[], trackId: string, excludeId?: string): FreeRange[] {
  const others = clipsOnTrack(clips, trackId, excludeId);
  const ranges: FreeRange[] = [];
  let cursor = 0;
  for (const clip of others) {
    if (clip.start > cursor + EPS) ranges.push({ start: cursor, end: clip.start });
    cursor = Math.max(cursor, clip.start + clip.duration);
  }
  ranges.push({ start: cursor, end: Infinity });
  return ranges;
}

function nearestStartInRanges(desired: number, duration: number, ranges: FreeRange[]): number {
  let best: { value: number; distance: number } | null = null;
  for (const range of ranges) {
    if (Number.isFinite(range.end) && range.end - range.start < duration - EPS) continue;
    const maxStart = Number.isFinite(range.end) ? range.end - duration : Infinity;
    if (maxStart < range.start - EPS) continue;
    const candidate = clamp(desired, range.start, maxStart);
    const distance = Math.abs(candidate - desired);
    if (!best || distance < best.distance - EPS) best = { value: candidate, distance };
  }
  return best ? Math.max(0, best.value) : 0;
}

/** Closest start on a track where a clip of `duration` does not overlap anything. */
export function nearestFreeStart(
  clips: Clip[],
  trackId: string,
  desired: number,
  duration: number,
  excludeId?: string,
): number {
  return nearestStartInRanges(Math.max(0, desired), duration, freeRanges(clips, trackId, excludeId));
}

/** Earliest valid start at or after `from` (used for duplicating a clip). */
export function firstFreeStartAfter(
  clips: Clip[],
  trackId: string,
  from: number,
  duration: number,
  excludeId?: string,
): number {
  const ranges = freeRanges(clips, trackId, excludeId);
  for (const range of ranges) {
    if (Number.isFinite(range.end) && range.end < from - EPS) continue;
    const candidate = Math.max(range.start, Math.max(0, from));
    if (!Number.isFinite(range.end) || candidate + duration <= range.end + EPS) return candidate;
  }
  const last = ranges[ranges.length - 1];
  return Math.max(from, last?.start ?? from);
}

/** Clip on the same track that a dragged clip is dropped onto (requires enough overlap). */
export function findDropTargetClip(
  clips: Clip[],
  trackId: string,
  excludeId: string | undefined,
  start: number,
  duration: number,
): Clip | undefined {
  const end = start + duration;
  let best: { clip: Clip; overlap: number } | undefined;
  for (const clip of clipsOnTrack(clips, trackId, excludeId)) {
    const overlap = Math.min(end, clip.start + clip.duration) - Math.max(start, clip.start);
    if (overlap <= EPS) continue;
    if (overlap + EPS < Math.min(duration, clip.duration) * 0.5) continue;
    if (!best || overlap > best.overlap + EPS) best = { clip, overlap };
  }
  return best?.clip;
}

export interface ClipStartChange {
  id: string;
  start: number;
}

/**
 * Swaps the start times of two clips on a track, then pushes later clips forward
 * (keeping their order) so no clip overlaps another.
 */
export function resolveSwapDrop(
  clips: Clip[],
  trackId: string,
  draggedId: string,
  targetId: string,
): ClipStartChange[] {
  if (draggedId === targetId) return [];
  const originals = new Map<string, number>();
  const trackClips: Clip[] = [];
  for (const clip of clips) {
    if (clip.trackId !== trackId) continue;
    originals.set(clip.id, clip.start);
    trackClips.push({ ...clip });
  }
  const dragged = trackClips.find((clip) => clip.id === draggedId);
  const target = trackClips.find((clip) => clip.id === targetId);
  if (!dragged || !target) return [];
  const draggedStart = dragged.start;
  dragged.start = target.start;
  target.start = draggedStart;
  const sorted = [...trackClips].sort(
    (a, b) => a.start - b.start || a.duration - b.duration || a.id.localeCompare(b.id),
  );
  let previousEnd = -Infinity;
  for (const clip of sorted) {
    if (Number.isFinite(previousEnd) && clip.start < previousEnd - EPS) {
      clip.start = previousEnd;
    }
    previousEnd = Math.max(previousEnd, clip.start) + clip.duration;
  }
  return sorted
    .filter((clip) => Math.abs(clip.start - (originals.get(clip.id) ?? 0)) > 1e-6)
    .map((clip) => ({ id: clip.id, start: clip.start }));
}

export function hasOverlapAt(project: Project, trackId: string, start: number, duration: number, excludeId?: string): boolean {
  const end = start + duration;
  return clipsOnTrack(project.clips, trackId, excludeId).some(
    (clip) => start < clip.start + clip.duration - EPS && end > clip.start + EPS,
  );
}

export function snapTime(
  desired: number,
  candidates: number[],
  tolerance: number,
  enabled: boolean,
  fps: number,
  max = Infinity,
): number {
  let value = desired;
  if (enabled) {
    let bestDistance = tolerance + EPS;
    for (const candidate of candidates) {
      if (!Number.isFinite(candidate)) continue;
      const distance = Math.abs(candidate - desired);
      if (distance < bestDistance) {
        bestDistance = distance;
        value = candidate;
      }
    }
  }
  return clamp(roundToFrame(value, fps), 0, max);
}

export function clipSnapCandidates(project: Project, trackId: string, excludeId?: string): number[] {
  const values = [0];
  for (const clip of clipsOnTrack(project.clips, trackId, excludeId)) {
    values.push(clip.start, clip.start + clip.duration);
  }
  for (const track of project.tracks) {
    if (track.kind === 'subtitle') continue;
    for (const clip of project.clips) {
      if (clip.trackId !== track.id || clip.id === excludeId) continue;
      if (track.id !== trackId) values.push(clip.start, clip.start + clip.duration);
    }
  }
  return values;
}

export function cueSnapCandidates(cues: SubtitleCue[], excludeId?: string): number[] {
  const values = [0];
  for (const cue of cues) {
    if (cue.id === excludeId) continue;
    values.push(cue.start, cue.end);
  }
  return values;
}

export function cueNeighbors(cues: SubtitleCue[], cueId: string): { prev?: SubtitleCue; next?: SubtitleCue; cue?: SubtitleCue } {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const index = sorted.findIndex((cue) => cue.id === cueId);
  if (index < 0) return {};
  return { cue: sorted[index], prev: sorted[index - 1], next: sorted[index + 1] };
}

export function orderedTracks(project: Project): Track[] {
  const videos = project.tracks.filter((track) => track.kind === 'video');
  const audios = project.tracks.filter((track) => track.kind === 'audio');
  const subtitles = project.tracks.filter((track) => track.kind === 'subtitle');
  return [...videos, ...audios, ...subtitles];
}

export function audioTracks(project: Project): Track[] {
  return project.tracks.filter((track) => track.kind === 'audio');
}

export function isVisualAsset(asset: { kind: string } | undefined | null): boolean {
  return asset?.kind === 'video' || asset?.kind === 'image';
}

export function audioClipCouldBeTranscribed(project: Project, clip: Clip): boolean {
  const asset = project.assets.find((item) => item.id === clip.assetId);
  if (!asset || asset.kind === 'image' || !asset.hasAudio) return false;
  const track = project.tracks.find((item) => item.id === clip.trackId);
  return Boolean(track) && !track?.muted && !clip.muted && clip.volume > 0.0001;
}

export function audibleSourceClips(project: Project): Clip[] {
  return project.clips
    .filter((clip) => audioClipCouldBeTranscribed(project, clip))
    .sort((a, b) => a.start - b.start);
}

export function splitClipData(clip: Clip, at: number, rightId: string, fps: number): { left: Clip; right: Clip } {
  const leftDuration = roundToFrame(at - clip.start, fps);
  const right: Clip = {
    ...clip,
    id: rightId,
    start: roundToFrame(at, fps),
    duration: Math.max(0, clip.duration - leftDuration),
    sourceStart: clip.sourceStart + leftDuration * clip.speed,
  };
  return {
    left: { ...clip, duration: leftDuration },
    right,
  };
}

export function getClipEnd(clip: Clip): number {
  return clipEnd(clip);
}
