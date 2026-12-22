import type { YingjianApi } from '@yingjian/platform';

export const api: YingjianApi = window.yingjian;

export function assetUrl(assetId: string): string {
  return `yj-media://asset/${encodeURIComponent(assetId)}`;
}

export function thumbUrl(assetId: string): string {
  return `yj-media://thumb/${encodeURIComponent(assetId)}`;
}

export function errorMessage(error: unknown): string {
  let message: string;
  if (typeof error === 'string') message = error;
  else if (error instanceof Error) message = error.message;
  else if (error && typeof error === 'object' && 'message' in error) message = String((error as { message: unknown }).message);
  else message = String(error);
  message = message
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
  const firstLine = message.split(/\r?\n/).find((line) => line.trim()) ?? message;
  return firstLine.slice(0, 700);
}
