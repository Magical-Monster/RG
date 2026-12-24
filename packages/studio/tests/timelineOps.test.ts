import test from 'node:test';
import assert from 'node:assert/strict';
import type { Clip } from '@yingjian/platform';
import { createDefaultProject } from '@yingjian/platform';
import {
  clipSnapCandidates,
  clipsOnTrack,
  cueNeighbors,
  cueSnapCandidates,
  findDropTargetClip,
  firstFreeStartAfter,
  hasOverlapAt,
  nearestFreeStart,
  orderedTracks,
  resolveSwapDrop,
  snapTime,
} from '../src/timelineOps';

function makeClip(id: string, start: number, duration: number, trackId = 'track-video'): Clip {
  return {
    id,
    assetId: 'asset',
    trackId,
    start,
    duration,
    sourceStart: 0,
    speed: 1,
    volume: 1,
    fit: 'contain',
  };
}

test('nearestFreeStart finds the closest non-overlapping start', () => {
  const clips = [makeClip('a', 0, 5), makeClip('b', 8, 2)];
  assert.equal(nearestFreeStart(clips, 'track-video', 3, 2), 5);
  assert.equal(nearestFreeStart(clips, 'track-video', 7, 2), 6);
  assert.equal(nearestFreeStart(clips, 'track-video', 20, 2), 20);
  assert.equal(nearestFreeStart(clips, 'track-video', 3, 2, 'a'), 3);
});

test('firstFreeStartAfter searches forward for a valid duplicate position', () => {
  const clips = [makeClip('a', 0, 5), makeClip('b', 8, 2)];
  assert.equal(firstFreeStartAfter(clips, 'track-video', 5, 2), 5);
  assert.equal(firstFreeStartAfter(clips, 'track-video', 7, 2), 10);
});

test('hasOverlapAt respects track, range and exclusions', () => {
  const project = createDefaultProject();
  project.clips = [makeClip('a', 0, 5), makeClip('b', 5, 3, 'track-subtitles')];
  assert.equal(hasOverlapAt(project, 'track-video', 4, 2), true);
  assert.equal(hasOverlapAt(project, 'track-video', 5, 2), false);
  assert.equal(hasOverlapAt(project, 'track-video', 4, 2, 'a'), false);
  assert.equal(clipsOnTrack(project.clips, 'track-subtitles').length, 1);
});

test('snapTime snaps, rounds to frame and clamps', () => {
  assert.equal(snapTime(4.9, [5], 0.2, true, 30), 5);
  assert.equal(snapTime(4.9, [5], 0.05, true, 30), 4.9);
  assert.equal(snapTime(4.99, [], 0.2, false, 30), 5);
  assert.equal(snapTime(-4, [0], 0.2, true, 30), 0);
  assert.equal(snapTime(9, [], 0.2, false, 30, 5), 5);
});

test('clipSnapCandidates collect clip edges on all timeline tracks', () => {
  const project = createDefaultProject();
  project.tracks.push({ id: 'audio-1', kind: 'audio', name: '音频 1' });
  project.clips = [makeClip('a', 0, 5), makeClip('b', 5, 3), makeClip('c', 1, 2, 'audio-1')];
  const candidates = clipSnapCandidates(project, 'track-video', 'a');
  assert.ok(candidates.includes(0));
  assert.ok(candidates.includes(5));
  assert.ok(candidates.includes(8));
  assert.ok(candidates.includes(1));
  assert.ok(candidates.includes(3));
  assert.ok(!candidates.includes(0.0001));
});

test('cueNeighbors and cueSnapCandidates use chronological order', () => {
  const cues = [
    { id: 'b', start: 5, end: 7, text: 'B' },
    { id: 'a', start: 0, end: 2, text: 'A' },
    { id: 'c', start: 9, end: 10, text: 'C' },
  ];
  const neighbors = cueNeighbors(cues, 'b');
  assert.equal(neighbors.prev?.id, 'a');
  assert.equal(neighbors.next?.id, 'c');
  const candidates = cueSnapCandidates(cues, 'b');
  assert.ok(candidates.includes(0));
  assert.ok(candidates.includes(2));
  assert.ok(candidates.includes(9));
  assert.ok(candidates.includes(10));
  assert.ok(!candidates.includes(5));
});

test('orderedTracks groups video, audio and subtitle lanes', () => {
  const project = createDefaultProject();
  project.tracks = [
    { id: 'v', kind: 'video', name: '主画面' },
    { id: 's', kind: 'subtitle', name: '字幕' },
    { id: 'a1', kind: 'audio', name: '音频 1' },
    { id: 'a2', kind: 'audio', name: '音频 2' },
  ];
  assert.deepEqual(orderedTracks(project).map((track) => track.id), ['v', 'a1', 'a2', 's']);
});

test('findDropTargetClip picks the most overlapped clip on the same track', () => {
  const clips = [
    makeClip('a', 0, 5),
    makeClip('b', 8, 4),
    makeClip('c', 14, 3),
    makeClip('d', 4, 6, 'audio-1'),
  ];
  assert.equal(findDropTargetClip(clips, 'track-video', 'a', 7.5, 5)?.id, 'b');
  assert.equal(findDropTargetClip(clips, 'track-video', 'a', 10, 5)?.id, 'b');
  assert.equal(findDropTargetClip(clips, 'track-video', 'a', 12.5, 5)?.id, 'c');
  assert.equal(findDropTargetClip(clips, 'track-video', 'a', 20, 5), undefined);
  assert.equal(findDropTargetClip(clips, 'track-video', 'a', 11.9, 2), undefined);
  assert.equal(findDropTargetClip(clips, 'track-video', 'b', 7.5, 5), undefined);
  assert.equal(findDropTargetClip(clips, 'audio-1', 'a', 4, 2)?.id, 'd');
});

test('resolveSwapDrop swaps equal-length clips on a track', () => {
  const clips = [makeClip('a', 0, 5), makeClip('b', 5, 5)];
  const changes = new Map(resolveSwapDrop(clips, 'track-video', 'a', 'b').map((item) => [item.id, item.start]));
  assert.equal(changes.get('a'), 5);
  assert.equal(changes.get('b'), 0);
  assert.equal(changes.size, 2);
});

test('resolveSwapDrop swaps unequal clips and pushes overlapping clips forward', () => {
  const clips = [makeClip('a', 0, 5), makeClip('b', 5, 10)];
  const changes = new Map(resolveSwapDrop(clips, 'track-video', 'a', 'b').map((item) => [item.id, item.start]));
  assert.equal(changes.get('b'), 0);
  assert.equal(changes.get('a'), 10);

  const withNeighbor = [
    makeClip('a', 0, 5),
    makeClip('b', 8, 4),
    makeClip('c', 12, 2),
  ];
  const pushed = new Map(resolveSwapDrop(withNeighbor, 'track-video', 'a', 'b').map((item) => [item.id, item.start]));
  assert.equal(pushed.get('b'), 0);
  assert.equal(pushed.get('a'), 8);
  assert.equal(pushed.get('c'), 13);
});

test('resolveSwapDrop ignores clips outside the track and invalid ids', () => {
  const clips = [makeClip('a', 0, 5), makeClip('b', 5, 5), makeClip('x', 0, 5, 'audio-1')];
  const changes = new Map(resolveSwapDrop(clips, 'track-video', 'a', 'b').map((item) => [item.id, item.start]));
  assert.ok(!changes.has('x'));
  assert.equal(changes.get('a'), 5);
  assert.equal(changes.get('b'), 0);
  assert.equal(resolveSwapDrop(clips, 'track-video', 'a', 'a').length, 0);
  assert.equal(resolveSwapDrop(clips, 'track-video', 'a', 'missing').length, 0);
});
