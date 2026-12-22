import type { SubtitleCue } from '@yingjian/platform';
import { normalizeCues, roundTime } from '@yingjian/platform';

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
