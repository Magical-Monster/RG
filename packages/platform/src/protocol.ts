import { protocol } from 'electron';
import { createReadStream, promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { mimeForExtension } from './media-types';
import type { StudioStore } from './store';

export const MEDIA_SCHEME = 'yj-media';

/** Must run before app.whenReady(). */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);
}

function parseByteRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const [, a, b] = match;
  if (a === '' && b === '') return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    const suffix = Number(b);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size || size === 0) return 'invalid';
  return { start, end };
}

const COMMON_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

/**
 * Serves only assets registered in the project, resolved by id (never by a
 * caller-supplied path), with HTTP range support for media seeking.
 */
export async function handleMediaRequest(store: StudioStore | null, request: Request): Promise<Response> {
  if (!store) return new Response('Not ready', { status: 503, headers: COMMON_HEADERS });
  try {
    const url = new URL(request.url);
    const kind = url.hostname;
    const rawId = url.pathname.split('/').filter(Boolean)[0];
    if (!rawId || (kind !== 'asset' && kind !== 'thumb')) {
      return new Response('Not found', { status: 404, headers: COMMON_HEADERS });
    }
    const id = decodeURIComponent(rawId);
    const asset = store.findAsset(id);
    if (!asset) return new Response('Not found', { status: 404, headers: COMMON_HEADERS });
    let filePath: string;
    let ext: string;
    let cacheControl: string;
    if (kind === 'thumb') {
      filePath = store.getThumbPath(id);
      ext = 'jpg';
      cacheControl = 'private, max-age=31536000, immutable';
    } else {
      filePath = asset.path;
      ext = asset.ext;
      cacheControl = 'no-cache';
    }
    let info;
    try {
      info = await fs.stat(filePath);
    } catch {
      return new Response('Source file is no longer available', { status: 404, headers: COMMON_HEADERS });
    }
    if (!info.isFile()) return new Response('Not a file', { status: 404, headers: COMMON_HEADERS });
    const size = info.size;
    const baseHeaders: Record<string, string> = {
      ...COMMON_HEADERS,
      'Content-Type': mimeForExtension(ext),
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    };
    const range = parseByteRange(request.headers.get('range'), size);
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` },
      });
    }
    if (range) {
      const headers = {
        ...baseHeaders,
        'Content-Length': String(range.end - range.start + 1),
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      };
      if (request.method === 'HEAD') return new Response(null, { status: 206, headers });
      const stream = createReadStream(filePath, { start: range.start, end: range.end });
      return new Response(Readable.toWeb(stream) as unknown as BodyInit, { status: 206, headers });
    }
    const headers = { ...baseHeaders, 'Content-Length': String(size) };
    if (request.method === 'HEAD' || size === 0) return new Response(null, { status: 200, headers });
    const stream = createReadStream(filePath);
    return new Response(Readable.toWeb(stream) as unknown as BodyInit, { status: 200, headers });
  } catch (error) {
    console.error('[media protocol]', error);
    return new Response('Unable to read media', { status: 500, headers: COMMON_HEADERS });
  }
}

export function registerMediaProtocol(store: StudioStore): void {
  protocol.handle(MEDIA_SCHEME, (request) => handleMediaRequest(store, request));
}
