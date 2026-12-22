import type { SubtitleCue } from '@yingjian/platform';
import { normalizeCues, roundTime } from '@yingjian/platform';
import { parseSubtitleText, polishAsrText, splitLongCues, stripNonSpeechCues } from './subtitle-text';
import { shouldSimplifyChinese, toSimplifiedChinese } from './simplify';

export interface FinalizeAsrOptions {
  srt: string;
  requestedLanguage: string;
  detectedLanguage?: string;
  /** Timeline offset (seconds) added to every cue, used for clip-only transcription. */
  offset: number;
  /** Exclusive upper bound for cue timing. */
  maxEnd?: number;
  /** Maximum visible units per cue before splitting. */
  maxUnits?: number;
}

export interface FinalizedAsr {
  cues: SubtitleCue[];
  language: string;
  simplified: boolean;
}

/**
 * Turn Whisper's raw SRT into app-ready cues:
 * parse -> normalize Chinese punctuation -> Traditional-to-Simplified for
 * Chinese -> strip non-speech labels -> shift for clip mode -> split long cues.
 */
export function finalizeAsrSrt(options: FinalizeAsrOptions): FinalizedAsr {
  const parsed = parseSubtitleText(options.srt).map((cue) => ({ ...cue, text: polishAsrText(cue.text) }));
  const sample = parsed.map((cue) => cue.text).join('\n');
  const simplify = shouldSimplifyChinese(options.requestedLanguage, options.detectedLanguage, sample);
  const normalized = parsed.map((cue) => ({
    ...cue,
    text: simplify ? toSimplifiedChinese(cue.text) : cue.text,
  }));
  const speechCues = stripNonSpeechCues(normalized);
  const shifted = speechCues.map((cue) => ({
    ...cue,
    start: roundTime(cue.start + options.offset),
    end: roundTime(cue.end + options.offset),
  }));
  const split = splitLongCues(shifted, options.maxUnits ?? 24);
  const cues = normalizeCues(split, options.maxEnd);
  const requested = (options.requestedLanguage || 'auto').toLowerCase();
  const effectiveLanguage = requested === 'auto' ? (options.detectedLanguage?.toLowerCase() || 'auto') : requested;
  return { cues, language: effectiveLanguage, simplified: simplify };
}
