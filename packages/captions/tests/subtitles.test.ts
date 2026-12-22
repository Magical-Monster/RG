import test from 'node:test';
import assert from 'node:assert/strict';
import { finalizeAsrSrt } from '../src/finalize';
import { parseSubtitleText, formatSrt, formatVtt, polishAsrText, splitLongCues, visualUnits, wrapCaption } from '../src/index';
import { shouldSimplifyChinese, toSimplifiedChinese } from '../src/simplify';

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
    { id: 'b', start: 3, end: 5.5, text: '第二句' },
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

test('toSimplifiedChinese converts Traditional Chinese strings', () => {
  const simplified = toSimplifiedChinese('歡迎來到本地剪輯台。這裡支援時間線剪輯，也可以為聲音自動添加字幕。');
  assert.equal(simplified, '欢迎来到本地剪辑台。这里支援时间线剪辑，也可以为声音自动添加字幕。');
  assert.equal(toSimplifiedChinese('字幕製作：貝爾'), '字幕制作：贝尔');
});

test('shouldSimplifyChinese only converts Chinese outputs', () => {
  assert.equal(shouldSimplifyChinese('auto', 'zh'), true);
  assert.equal(shouldSimplifyChinese('zh', undefined), true);
  assert.equal(shouldSimplifyChinese('auto', 'ja'), false);
  assert.equal(shouldSimplifyChinese('en', 'zh'), false);
  assert.equal(shouldSimplifyChinese('auto', undefined, '歡迎來到本地剪輯台'), true);
  assert.equal(shouldSimplifyChinese('auto', undefined, '東京の駅へようこそ'), false);
});

const TRADITIONAL_SRT = `1
00:00:00,000 --> 00:00:02,500
歡迎來到本地剪輯台，這裡支援時間線剪輯。

2
00:00:03,000 --> 00:00:05,000
也可以為聲音自動添加字幕。

3
00:00:05,500 --> 00:00:06,000
(音樂)
`;

test('finalizeAsrSrt converts auto-detected Chinese subtitles to Simplified Chinese', () => {
  const result = finalizeAsrSrt({
    srt: TRADITIONAL_SRT,
    requestedLanguage: 'auto',
    detectedLanguage: 'zh',
    offset: 0,
    maxEnd: 10,
  });
  assert.equal(result.simplified, true);
  assert.equal(result.language, 'zh');
  assert.deepEqual(result.cues.map((cue) => cue.text), [
    '欢迎来到本地剪辑台，这里支援时间线剪辑。',
    '也可以为声音自动添加字幕。',
  ]);
  const traditionalOnly = ['歡', '這', '裡', '為', '聲', '動', '輯', '臺', '時', '線'];
  assert.ok(result.cues.every((cue) => traditionalOnly.every((char) => !cue.text.includes(char))));
});

test('finalizeAsrSrt keeps Japanese output untouched when detected as Japanese', () => {
  const srt = `1
00:00:00,000 --> 00:00:02,000
東京の駅へようこそ。
`;
  const result = finalizeAsrSrt({
    srt,
    requestedLanguage: 'auto',
    detectedLanguage: 'ja',
    offset: 0,
  });
  assert.equal(result.simplified, false);
  assert.equal(result.language, 'ja');
  assert.equal(result.cues[0].text, '東京の駅へようこそ。');
});

test('finalizeAsrSrt uses a Han-only fallback when auto detection has no language', () => {
  const result = finalizeAsrSrt({
    srt: `1
00:00:00,000 --> 00:00:02,000
歡迎來到本地剪輯台。
`,
    requestedLanguage: 'auto',
    offset: 0,
  });
  assert.equal(result.simplified, true);
  assert.equal(result.cues[0].text, '欢迎来到本地剪辑台。');
});

test('finalizeAsrSrt applies clip offset and shortens long cues', () => {
  const result = finalizeAsrSrt({
    srt: `1
00:00:00,000 --> 00:00:06,000
這是一句非常非常長的字幕，需要在顯示之前自動切分成較短的句子。
`,
    requestedLanguage: 'zh',
    offset: 6,
    maxEnd: 12.2,
    maxUnits: 12,
  });
  assert.ok(result.cues.length >= 2);
  assert.ok(result.cues[0].start >= 6);
  assert.ok(result.cues[result.cues.length - 1].end <= 12.2);
  for (const cue of result.cues) {
    assert.ok(/^[\u4e00-\u9fff，。！？；：、]+$/u.test(cue.text), `unexpected traditional or punctuation in: ${cue.text}`);
  }
});
