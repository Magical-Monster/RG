import path from 'node:path';
import type { MediaKind } from './types';

/** Supported container/extension rules shared by the media engine and renderer plumbing. */
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ts', 'mts', 'm2ts'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wma'];
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
export const SUBTITLE_EXTENSIONS = ['srt', 'vtt'];

const MIME_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ts: 'video/mp2t',
  mts: 'video/mp2t',
  m2ts: 'video/mp2t',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wma: 'audio/x-ms-wma',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  srt: 'application/x-subrip; charset=utf-8',
  vtt: 'text/vtt; charset=utf-8',
};

export function extensionOf(filePath: string): string {
  return path.extname(filePath).slice(1).toLowerCase();
}

export function mimeForExtension(ext: string): string {
  return MIME_TYPES[ext.toLowerCase()] ?? 'application/octet-stream';
}

export function supportedKind(filePath: string): MediaKind | null {
  const ext = extensionOf(filePath);
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  return null;
}

export function isSubtitleFile(filePath: string): boolean {
  return SUBTITLE_EXTENSIONS.includes(extensionOf(filePath));
}

export function prettyName(filePath: string, kind: MediaKind): string {
  const base = path.basename(filePath, path.extname(filePath));
  if (kind === 'image' && /^\d+$/.test(base)) {
    return `${path.basename(path.dirname(filePath))} · ${base}`;
  }
  const stripped = base.replace(/^\d{1,3}[\s._、-]+/, '').trim();
  return stripped || base;
}

function safeFileStem(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 70) || '作品';
}

export { safeFileStem };
