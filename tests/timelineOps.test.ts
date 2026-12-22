import test from 'node:test';
import assert from 'node:assert/strict';
import type { Clip } from '../src/shared/types';
import { createDefaultProject } from '../src/shared/timeline';
import {
  clipSnapCandidates,
  clipsOnTrack,
  cueNeighbors,
  cueSnapCandidates,
  firstFreeStartAfter,
  hasOverlapAt,
  nearestFreeStart,
  orderedTracks,
  snapTime,
} from '../src/renderer/timelineOps';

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
