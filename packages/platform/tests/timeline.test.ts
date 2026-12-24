import test from 'node:test';
import assert from 'node:assert/strict';
import type { Clip } from '../src/types';
import {
  activeCuesAt,
  activeVisualClip,
  createDefaultProject,
  getProjectDuration,
  normalizeCues,
  formatTimecode,
  sanitizeProject,
  visibleVisualSegments,
  visualClips,
} from '../src/index';

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    trackId: 'track-video',
    start: 0,
    duration: 1,
    sourceStart: 0,
    speed: 1,
    volume: 1,
    fit: 'contain',
    ...overrides,
  };
}

test('sanitizeProject fills defaults for incomplete projects', () => {
  const project = sanitizeProject({ name: '测试', settings: { width: 1001, height: -5 }, clips: [{}], assets: [] });
  assert.equal(project.schema, 2);
  assert.equal(project.name, '测试');
  assert.equal(project.settings.width % 2, 0);
  assert.equal(project.settings.height, 240);
  assert.equal(project.tracks.some((track) => track.kind === 'video'), true);
  assert.equal(project.tracks.some((track) => track.kind === 'subtitle'), true);
  assert.deepEqual(project.clips, []);
});

test('createDefaultProject is independent on each call', () => {
  const a = createDefaultProject();
  const b = createDefaultProject();
  a.clips.push(clip());
  assert.equal(b.clips.length, 0);
  assert.notEqual(a.id, b.id);
});

test('normalizeCues de-overlaps and tightens the later cue', () => {
  const cues = normalizeCues([
    { id: 'a', start: 0, end: 2, text: 'A' },
    { id: 'b', start: 1.5, end: 3, text: 'B' },
    { id: 'c', start: 10, end: 10, text: 'empty duration' },
    { id: 'd', start: 8, end: 9, text: '  D  ' },
  ]);
  assert.deepEqual(cues.map((cue) => cue.id), ['a', 'b', 'd']);
  assert.equal(cues[1].start, 2);
  assert.equal(cues[1].end, 3);
  assert.equal(cues[2].text, 'D');
});

test('normalizeCues clamps to a maximum duration', () => {
  const cues = normalizeCues([{ id: 'a', start: 4, end: 9, text: 'tail' }], 6);
  assert.deepEqual(cues.map((cue) => [cue.start, cue.end]), [[4, 6]]);
});

test('getProjectDuration considers clips, gaps and subtitle tails', () => {
  const project = createDefaultProject();
  project.clips = [clip({ id: 'a', start: 1, duration: 2 }), clip({ id: 'b', start: 5, duration: 3 })];
  assert.equal(getProjectDuration(project), 8);
  project.subtitles = [{ id: 'c', start: 8, end: 9.25, text: 'tail' }];
  assert.equal(getProjectDuration(project), 9.25);
});

test('visualClips returns only video-track visual assets, sorted by start', () => {
  const project = createDefaultProject();
  project.assets = [
    { id: 'asset-1', kind: 'video', name: 'v', path: 'v.mp4', ext: 'mp4', duration: 5, hasAudio: false, size: 1, addedAt: 1 },
    { id: 'asset-2', kind: 'image', name: 'i', path: 'i.jpg', ext: 'jpg', duration: 0, hasAudio: false, size: 1, addedAt: 1 },
    { id: 'asset-3', kind: 'audio', name: 'a', path: 'a.mp3', ext: 'mp3', duration: 5, hasAudio: true, size: 1, addedAt: 1 },
  ];
  project.clips = [
    clip({ id: 'late', assetId: 'asset-2', start: 4, duration: 2 }),
    clip({ id: 'early', assetId: 'asset-1', start: 0, duration: 2 }),
    clip({ id: 'audio', assetId: 'asset-3', start: 0, duration: 2, trackId: 'track-subtitles' }),
  ];
  assert.deepEqual(visualClips(project).map((item) => item.id), ['early', 'late']);
});

test('activeCuesAt finds every cue covering a time', () => {
  const cues = [
    { id: 'a', start: 0, end: 2, text: 'A' },
    { id: 'b', start: 2, end: 4, text: 'B' },
  ];
  assert.deepEqual(activeCuesAt(cues, 1.99).map((cue) => cue.id), ['a']);
  assert.deepEqual(activeCuesAt(cues, 2).map((cue) => cue.id), ['b']);
  assert.deepEqual(activeCuesAt(cues, 4), []);
});

test('formatTimecode uses HH:MM:SS:FF', () => {
  assert.equal(formatTimecode(0, 30), '00:00:00:00');
  assert.equal(formatTimecode(1.5, 30), '00:00:01:15');
  assert.equal(formatTimecode(3661.5, 30), '01:01:01:15');
});

test('activeVisualClip follows top-to-bottom video track order', () => {
  const project = createDefaultProject();
  project.tracks = [
    { id: 'overlay', kind: 'video', name: '叠加画面 1' },
    { id: 'track-video', kind: 'video', name: '主画面' },
    { id: 'track-subtitles', kind: 'subtitle', name: '字幕' },
  ];
  project.assets = [
    { id: 'asset-1', kind: 'video', name: 'v', path: 'v.mp4', ext: 'mp4', duration: 10, hasAudio: false, size: 1, addedAt: 1 },
    { id: 'asset-2', kind: 'image', name: 'i', path: 'i.jpg', ext: 'jpg', duration: 0, hasAudio: false, size: 1, addedAt: 1 },
  ];
  project.clips = [
    clip({ id: 'main', assetId: 'asset-1', trackId: 'track-video', start: 0, duration: 10 }),
    clip({ id: 'overlay', assetId: 'asset-2', trackId: 'overlay', start: 3, duration: 2 }),
  ];
  assert.equal(activeVisualClip(project, 1)?.id, 'main');
  assert.equal(activeVisualClip(project, 4)?.id, 'overlay');
  assert.equal(activeVisualClip(project, 6)?.id, 'main');
  assert.equal(activeVisualClip(project, 12), undefined);
  assert.deepEqual(visibleVisualSegments(project), [
    { clipId: 'main', start: 0, end: 3 },
    { clipId: 'overlay', start: 3, end: 5 },
    { clipId: 'main', start: 5, end: 10 },
  ]);
});

test('visibleVisualSegments keeps gaps and merges contiguous winning intervals', () => {
  const project = createDefaultProject();
  project.tracks = [
    { id: 'overlay', kind: 'video', name: '叠加画面 1' },
    { id: 'track-video', kind: 'video', name: '主画面' },
    { id: 'track-subtitles', kind: 'subtitle', name: '字幕' },
  ];
  project.assets = [
    { id: 'asset-1', kind: 'video', name: 'v', path: 'v.mp4', ext: 'mp4', duration: 10, hasAudio: false, size: 1, addedAt: 1 },
    { id: 'asset-2', kind: 'video', name: 'o', path: 'o.mp4', ext: 'mp4', duration: 10, hasAudio: false, size: 1, addedAt: 1 },
  ];
  project.clips = [
    clip({ id: 'main', assetId: 'asset-1', trackId: 'track-video', start: 2, duration: 4 }),
    clip({ id: 'overlay-a', assetId: 'asset-2', trackId: 'overlay', start: 1, duration: 3 }),
    clip({ id: 'overlay-b', assetId: 'asset-2', trackId: 'overlay', start: 6, duration: 2 }),
  ];
  assert.deepEqual(visibleVisualSegments(project), [
    { clipId: null, start: 0, end: 1 },
    { clipId: 'overlay-a', start: 1, end: 4 },
    { clipId: 'main', start: 4, end: 6 },
    { clipId: 'overlay-b', start: 6, end: 8 },
  ]);
  assert.equal(activeVisualClip(project, 0), undefined);
});
