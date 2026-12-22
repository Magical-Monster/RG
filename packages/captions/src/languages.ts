export const ASR_LANGUAGE_OPTIONS = [
  { code: 'auto', label: '自动检测' },
  { code: 'zh', label: '中文（普通话）' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'ru', label: 'Русский' },
] as const;

export type AsrLanguageCode = (typeof ASR_LANGUAGE_OPTIONS)[number]['code'];
