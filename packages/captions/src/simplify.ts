import * as OpenCC from 'opencc-js';

const convertTraditional = OpenCC.Converter({ from: 't', to: 'cn' });

/** Convert Traditional Chinese text to Simplified Chinese (China standard). */
export function toSimplifiedChinese(text: string): string {
  if (!text) return text;
  return convertTraditional(text);
}

const HAN_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const KANA_OR_HANGUL_RE = /[\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af]/;

/** A conservative fallback for when Whisper does not report the detected language. */
export function looksLikeChinese(text: string): boolean {
  return HAN_RE.test(text) && !KANA_OR_HANGUL_RE.test(text);
}

/**
 * Decide whether generated cues should be normalized to Simplified Chinese.
 * Explicit non-Chinese selections are never converted; automatic mode only
 * converts when Whisper detected Chinese (or, as a fallback, the output looks
 * like Chinese rather than Japanese/Korean).
 */
export function shouldSimplifyChinese(
  requestedLanguage: string,
  detectedLanguage: string | undefined,
  sampleText = '',
): boolean {
  const requested = (requestedLanguage || 'auto').toLowerCase();
  const detected = detectedLanguage?.toLowerCase();
  const effective = requested === 'auto' ? detected : requested;
  if (effective) {
    if (effective === 'zh' || effective.startsWith('zh-') || effective === 'yue') return true;
    return false;
  }
  // Auto mode without a detected language: only use a conservative Han-only heuristic.
  return requested === 'auto' && looksLikeChinese(sampleText);
}
