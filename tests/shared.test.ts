import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultProject,
  formatSrt,
  formatTimecode,
  formatVtt,
  normalizeCues,
  parseSubtitleText,
  polishAsrText,
  sanitizeProject,
  splitLongCues,
  visualUnits,
  wrapCaption,
} from '../src/shared/timeline';

test('parseSubtitleText parses SRT with comma and dot milliseconds', () => {
  const cues = parseSubtitleText(`1
00:00:01,000 --> 00:00:03,500
你好，世界

2
00:00:04.250 --> 00:00:06.000
第二句字幕
`);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues.map((cue) => cue.start), [1, 4.25]);
  assert.equal(cues[0].end, 3.5);
  assert.equal(cues[0].text, '你好，世界');
  assert.equal(cues[1].text, '第二句字幕');
});

test('parseSubtitleText parses VTT timestamps, classes and entities', () => {
  const cues = parseSubtitleText(`WEBVTT

NOTE ignored block

00:01.000 --> 00:02.500 align:start position:10%
<v Speaker>Hello &amp; welcome</v>
`);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].start, 1);
  assert.equal(cues[0].end, 2.5);
  assert.equal(cues[0].text, 'Hello & welcome');
});

test('SRT and VTT serialization round-trips timestamps', () => {
  const cues = [
    { id: 'a', start: 0, end: 2.345, text: '第一句' },
    { id: 'b', start: 3, end: 5.5, text: 'Second line' },
  ];
  const srt = formatSrt(cues);
  assert.match(srt, /00:00:00,000 --> 00:00:02,345/);
  assert.deepEqual(parseSubtitleText(srt).map((cue) => [cue.start, cue.end]), [[0, 2.345], [3, 5.5]]);

  const vtt = formatVtt(cues);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /00:00:03\.000 --> 00:00:05\.500/);
  assert.deepEqual(parseSubtitleText(vtt).map((cue) => [cue.start, cue.end]), [[0, 2.345], [3, 5.5]]);
});

test('polishAsrText normalizes punctuation and spacing around Chinese', () => {
  const polished = polishAsrText('欢迎来到本地剪辑台,把喜欢的画面留在本地,剪成故事。 这里支持字幕。');
  assert.equal(polished, '欢迎来到本地剪辑台，把喜欢的画面留在本地，剪成故事。这里支持字幕。');
  assert.equal(polishAsrText('Hello, world. This stays.'), 'Hello, world. This stays.');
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

test('splitLongCues creates ordered short cues within the original interval', () => {
  const text = '第一句话很长很长很长很长。第二句话也很长很长很长很长。第三句话稍微短一点。';
  const cues = splitLongCues([{ id: 'long', start: 0, end: 12, text }], 10);
  assert.ok(cues.length >= 2, 'expected the long cue to be split');
  assert.equal(new Set(cues.map((cue) => cue.id)).size, cues.length);
  assert.ok(cues[0].start >= 0);
  assert.ok(cues[cues.length - 1].end <= 12.001);
  for (let i = 0; i < cues.length; i += 1) {
    assert.ok(visualUnits(cues[i].text) <= 10.5, `cue ${i} is too long: ${cues[i].text}`);
    if (i > 0) assert.ok(cues[i].start >= cues[i - 1].end - 1e-6);
  }
  assert.ok(cues.map((cue) => cue.text).join('').includes('第三句话'));
});

test('wrapCaption wraps CJK text at the requested unit width', () => {
  const wrapped = wrapCaption('你好世界，这是一个很长很长的句子。', 6);
  const lines = wrapped.split('\n');
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(visualUnits(line) <= 6.01, `line too wide: ${line}`);
  assert.equal(wrapCaption('第一行\n第二行', 8), '第一行\n第二行');
});

test('formatTimecode uses HH:MM:SS:FF', () => {
  assert.equal(formatTimecode(0, 30), '00:00:00:00');
  assert.equal(formatTimecode(1.5, 30), '00:00:01:15');
  assert.equal(formatTimecode(3661.5, 30), '01:01:01:15');
});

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
  a.clips.push({
    id: 'x',
    assetId: 'a',
    trackId: 'track-video',
    start: 0,
    duration: 1,
    sourceStart: 0,
    speed: 1,
    volume: 1,
  });
  assert.equal(b.clips.length, 0);
  assert.notEqual(a.id, b.id);
});
