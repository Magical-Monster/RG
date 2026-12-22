import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AppTools,
  Clip,
  ExportProgress,
  ExportQuality,
  ExportResult,
  ImportProgress,
  ImportResult,
  MediaAsset,
  MediaKind,
  Project,
} from '../shared/types';
import {
  assetById,
  getProjectDuration,
  makeId,
  normalizeCues,
  roundTime,
  sanitizeProject,
  visualClips,
  wrapCaptionLines,
} from '../shared/timeline';
import type { StudioStore } from './store';

const execFileAsync = promisify(execFile);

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
  const ext = extensionOf(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  if (kind === 'image' && /^\d+$/.test(base)) {
    return `${path.basename(path.dirname(filePath))} · ${base}`;
  }
  const stripped = base.replace(/^\d{1,3}[\s._、-]+/, '').trim();
  return stripped || base;
}

function normalizedPath(filePath: string): string {
  return path.resolve(filePath).toLowerCase();
}

function clampNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bytesToSeconds(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function safeFileStem(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 70) || '作品';
}

function atempoChain(speed: number): string[] {
  let remaining = Math.max(0.1, Math.min(8, speed));
  const parts: string[] = [];
  while (remaining > 2.001) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.499) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.002) parts.push(`atempo=${remaining.toFixed(5)}`);
  return parts;
}

function num(value: number, digits = 6): string {
  return Number.isFinite(value) ? value.toFixed(digits).replace(/\.?0+$/, '') || '0' : '0';
}

function colorHex(hex: string): string {
  return `0x${hex.replace('#', '').toLowerCase()}`;
}

function execErrorText(error: unknown): string {
  if (!error) return '未知错误';
  if (typeof error === 'object') {
    const e = error as { stderr?: string; stdout?: string; message?: string };
    const stderr = (e.stderr ?? '').toString().trim();
    if (stderr) return stderr.split(/\r?\n/).slice(-4).join(' | ').slice(0, 500);
    if (e.message) return e.message.slice(0, 500);
  }
  return String(error).slice(0, 500);
}

export interface ToolStatus extends AppTools {
  ffmpegPath: string;
  ffprobePath: string;
}

/**
 * FFmpeg child processes may be restricted to the application directory by
 * host security software. Keep all intermediate FFmpeg files there (falling
 * back to the OS temp directory when the app folder is not writable).
 */
function resolveTempBase(vendorDir: string): string {
  const candidates = [
    process.env.YINGJIAN_TEMP_DIR,
    path.join(path.dirname(path.resolve(vendorDir)), '.studio-tmp'),
    path.join(os.tmpdir(), 'yingjian-studio'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      mkdirSync(candidate, { recursive: true });
      const probe = path.join(candidate, `.write-probe-${process.pid}`);
      writeFileSync(probe, 'ok');
      rmSync(probe, { force: true });
      return candidate;
    } catch {
      /* try the next candidate */
    }
  }
  const fallback = path.join(os.tmpdir(), 'yingjian-studio');
  mkdirSync(fallback, { recursive: true });
  return fallback;
}

export interface ExportInternalOptions {
  quality: ExportQuality;
  burnSubtitles: boolean;
}

/**
 * Native media pipeline: probe/import media, generate thumbnails and
 * waveforms, render the timeline with FFmpeg and extract audio for ASR.
 */
export class MediaService {
  readonly ffmpegPath: string;
  readonly ffprobePath: string;
  readonly vendorDir: string;
  readonly tempBaseDir: string;
  private readonly store: StudioStore;
  private activeExport: {
    child: ChildProcessWithoutNullStreams;
    canceled: boolean;
  } | null = null;

  constructor(vendorDir: string, store: StudioStore) {
    const exe = process.platform === 'win32' ? '.exe' : '';
    this.vendorDir = vendorDir;
    this.store = store;
    this.ffmpegPath = path.join(vendorDir, 'bin', `ffmpeg${exe}`);
    this.ffprobePath = path.join(vendorDir, 'bin', `ffprobe${exe}`);
    this.tempBaseDir = resolveTempBase(vendorDir);
  }

  async createTaskDir(prefix: string): Promise<string> {
    await fs.mkdir(this.tempBaseDir, { recursive: true });
    return await fs.mkdtemp(path.join(this.tempBaseDir, prefix));
  }

  toolsStatus(): ToolStatus {
    return {
      ffmpeg: existsSync(this.ffmpegPath),
      ffprobe: existsSync(this.ffprobePath),
      whisper: existsSync(path.join(this.vendorDir, 'whisper', 'bin', 'Release', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli')),
      ffmpegPath: this.ffmpegPath,
      ffprobePath: this.ffprobePath,
    };
  }

  private requireFfmpeg(): void {
    if (!existsSync(this.ffmpegPath)) {
      throw new Error('未找到 FFmpeg。请确认 vendor/bin/ffmpeg.exe 存在，或重新安装工具链。');
    }
  }

  private async runFfprobe(filePath: string): Promise<any> {
    if (!existsSync(this.ffprobePath)) throw new Error('未找到 FFprobe。请确认 vendor/bin/ffprobe.exe 存在。');
    try {
      const { stdout } = await execFileAsync(
        this.ffprobePath,
        ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
        { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      );
      return JSON.parse(stdout.toString());
    } catch (error) {
      throw new Error(`读取媒体信息失败：${execErrorText(error)}`);
    }
  }

  private async runFfmpeg(args: string[], options: { cwd?: string; timeout?: number } = {}): Promise<void> {
    this.requireFfmpeg();
    try {
      await execFileAsync(this.ffmpegPath, args, {
        windowsHide: true,
        cwd: options.cwd,
        timeout: options.timeout ?? 10 * 60 * 1000,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      throw new Error(`FFmpeg 执行失败：${execErrorText(error)}`);
    }
  }

  /* ------------------------------ Importing ------------------------------ */

  async importPaths(
    inputPaths: string[],
    options: { demo?: boolean; onProgress?: (progress: ImportProgress) => void } = {},
  ): Promise<ImportResult> {
    const filesToImport: string[] = [];
    const errors: Array<{ path: string; message: string }> = [];
    let skipped = 0;
    const seen = new Set<string>();
    for (const asset of this.store.listAssets()) seen.add(normalizedPath(asset.path));

    const addFile = (filePath: string, explicit: boolean) => {
      const kind = supportedKind(filePath);
      if (!kind) {
        if (explicit) errors.push({ path: filePath, message: '不支持的文件类型' });
        return;
      }
      const key = normalizedPath(filePath);
      if (seen.has(key)) {
        skipped += 1;
        return;
      }
      seen.add(key);
      filesToImport.push(filePath);
    };

    const collect = async (target: string, explicit: boolean) => {
      let stat;
      try {
        stat = await fs.stat(target);
      } catch {
        errors.push({ path: target, message: '文件或文件夹不存在' });
        return;
      }
      if (stat.isDirectory()) {
        const walk = async (dir: string) => {
          let entries;
          try {
            entries = await fs.readdir(dir, { withFileTypes: true });
          } catch {
            return;
          }
          entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
          for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) await walk(full);
            else if (entry.isFile()) addFile(full, false);
          }
        };
        const before = filesToImport.length;
        await walk(target);
        if (explicit && filesToImport.length === before) {
          errors.push({ path: target, message: '文件夹内没有受支持的媒体文件' });
        }
      } else if (stat.isFile()) {
        addFile(target, explicit);
      } else if (explicit) {
        errors.push({ path: target, message: '不是普通文件或文件夹' });
      }
    };

    for (const input of inputPaths) {
      if (typeof input !== 'string' || !input.trim()) continue;
      await collect(path.resolve(input), true);
    }

    const total = filesToImport.length;
    const assets: MediaAsset[] = [];
    let done = 0;
    const worker = async (filePath: string) => {
      try {
        const asset = await this.createAsset(filePath);
        assets.push(asset);
      } catch (error) {
        errors.push({ path: filePath, message: execErrorText(error) });
      } finally {
        done += 1;
        options.onProgress?.({ done, total, name: path.basename(filePath) });
      }
    };

    let cursor = 0;
    const workers = Array.from({ length: Math.min(3, Math.max(1, total)) }, async () => {
      while (cursor < filesToImport.length) {
        const file = filesToImport[cursor];
        cursor += 1;
        await worker(file);
      }
    });
    options.onProgress?.({ done: 0, total, name: total ? path.basename(filesToImport[0]) : '' });
    await Promise.all(workers);
    assets.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }));
    this.store.registerAssets(assets);
    return { assets, skipped, errors, demo: options.demo };
  }

  private async createAsset(filePath: string): Promise<MediaAsset> {
    const kind = supportedKind(filePath);
    if (!kind) throw new Error('不支持的文件类型');
    const ext = extensionOf(filePath);
    const stat = await fs.stat(filePath);
    const probe = await this.runFfprobe(filePath);
    const streams: any[] = Array.isArray(probe.streams) ? probe.streams : [];
    const format = probe.format ?? {};
    const videoStream = streams.find((s) => s.codec_type === 'video' && !(s.disposition?.attached_pic === 1 && kind === 'audio'));
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    let duration = bytesToSeconds(format.duration);
    if (!duration) {
      for (const stream of streams) duration = Math.max(duration, bytesToSeconds(stream.duration));
    }
    let width: number | undefined;
    let height: number | undefined;
    let hasAudio = false;
    if (kind === 'video') {
      if (!videoStream) throw new Error('文件中没有视频轨道');
      width = clampNumber(videoStream.width, 0) || undefined;
      height = clampNumber(videoStream.height, 0) || undefined;
      hasAudio = Boolean(audioStream);
      if (duration <= 0.05) throw new Error('无法读取视频时长');
    } else if (kind === 'audio') {
      if (!audioStream) throw new Error('文件中没有音频轨道');
      hasAudio = true;
      if (duration <= 0.05) throw new Error('无法读取音频时长');
    } else {
      width = clampNumber(videoStream?.width, 0) || undefined;
      height = clampNumber(videoStream?.height, 0) || undefined;
      duration = 0;
      hasAudio = false;
    }
    const id = makeId('media');
    const asset: MediaAsset = {
      id,
      kind,
      name: prettyName(filePath, kind),
      path: filePath,
      ext,
      duration: roundTime(duration),
      width,
      height,
      hasAudio,
      size: stat.size,
      addedAt: Date.now(),
    };
    const thumbPath = this.store.getThumbPath(id);
    const jobs: Array<Promise<void>> = [];
    if (kind === 'video' || kind === 'image') {
      jobs.push((async () => {
        try {
          await this.makeThumbnail(asset, thumbPath);
          asset.thumb = true;
        } catch (error) {
          console.warn('[thumbnail]', asset.name, execErrorText(error));
          asset.thumb = false;
        }
      })());
    }
    if (hasAudio) {
      jobs.push((async () => {
        try {
          asset.waveform = await this.makeWaveform(asset.path, asset.duration);
        } catch (error) {
          console.warn('[waveform]', asset.name, execErrorText(error));
        }
      })());
    }
    await Promise.all(jobs);
    return asset;
  }

  private async makeThumbnail(asset: MediaAsset, output: string): Promise<void> {
    const workDir = await this.createTaskDir('thumb-');
    try {
      const tempOutput = path.join(workDir, 'thumb.jpg');
      const args = ['-hide_banner', '-loglevel', 'error', '-y'];
      if (asset.kind === 'video') {
        const position = Math.max(0.1, Math.min(asset.duration * 0.22, Math.max(0, asset.duration - 0.2)));
        args.push('-ss', position.toFixed(3));
      }
      args.push('-i', asset.path, '-frames:v', '1', '-vf', 'scale=480:-2:flags=lanczos', '-q:v', '4', tempOutput);
      await this.runFfmpeg(args, { timeout: 90_000 });
      const stat = await fs.stat(tempOutput).catch(() => null);
      if (!stat || stat.size < 100) throw new Error('缩略图为空');
      await fs.mkdir(path.dirname(output), { recursive: true });
      await fs.copyFile(tempOutput, output);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private makeWaveform(filePath: string, duration: number): Promise<number[] | undefined> {
    return new Promise((resolve, reject) => {
      if (!existsSync(this.ffmpegPath)) {
        reject(new Error('未找到 FFmpeg'));
        return;
      }
      const chunks: Buffer[] = [];
      const args = ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'];
      if (duration > 2400) args.splice(4, 0, '-t', '2400');
      const child = spawn(this.ffmpegPath, args, { windowsHide: true });
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(stderr.split(/\r?\n/).slice(-2).join(' | ') || `退出码 ${code}`));
          return;
        }
        const pcm = Buffer.concat(chunks);
        const samples = Math.floor(pcm.length / 2);
        if (samples < 10) {
          resolve(undefined);
          return;
        }
        const buckets = 120;
        const peaks = new Array<number>(buckets).fill(0);
        for (let b = 0; b < buckets; b += 1) {
          const from = Math.floor((b * samples) / buckets);
          const to = Math.max(from + 1, Math.floor(((b + 1) * samples) / buckets));
          const stride = Math.max(1, Math.floor((to - from) / 80));
          let peak = 0;
          for (let i = from; i < to; i += stride) {
            const sample = Math.abs(pcm.readInt16LE(i * 2));
            if (sample > peak) peak = sample;
          }
          peaks[b] = peak / 32768;
        }
        const max = Math.max(...peaks);
        if (max < 0.0008) {
          resolve(peaks.map(() => 0.03));
          return;
        }
        resolve(peaks.map((peak) => Math.max(0.04, Math.round(Math.sqrt(peak / max) * 100) / 100)));
      });
    });
  }

  /* ------------------------------- Export -------------------------------- */

  cancelExport(): void {
    if (this.activeExport) {
      this.activeExport.canceled = true;
      try {
        this.activeExport.child.kill();
      } catch {
        /* already exited */
      }
    }
  }

  private qualitySettings(quality: ExportQuality): { preset: string; crf: number } {
    if (quality === 'fast') return { preset: 'veryfast', crf: 26 };
    if (quality === 'high') return { preset: 'slow', crf: 18 };
    return { preset: 'medium', crf: 21 };
  }

  private findCaptionFont(): string | null {
    const windir = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows';
    const candidates = process.platform === 'win32'
      ? [
          path.join(windir, 'Fonts', 'msyh.ttc'),
          path.join(windir, 'Fonts', 'msyhbd.ttc'),
          path.join(windir, 'Fonts', 'simhei.ttf'),
          path.join(windir, 'Fonts', 'simsun.ttc'),
        ]
      : [
          '/System/Library/Fonts/PingFang.ttc',
          '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        ];
    return candidates.find((candidate) => existsSync(candidate)) ?? null;
  }

  private async buildExportGraph(
    project: Project,
    options: ExportInternalOptions,
    workDir: string,
  ): Promise<{
    inputs: string[];
    filter: string;
    videoLabel: string;
    audioLabel: string;
    duration: number;
    width: number;
    height: number;
    fps: number;
    subtitleCount: number;
    warning?: string;
  }> {
    const total = getProjectDuration(project);
    if (total <= 0.04) throw new Error('时间线为空，请先添加素材。');
    const width = Math.max(2, Math.round(project.settings.width / 2) * 2);
    const height = Math.max(2, Math.round(project.settings.height / 2) * 2);
    const fps = Math.max(1, Math.round(project.settings.fps));
    const background = colorHex(project.settings.background);
    const inputs: string[] = [];
    const filters: string[] = [];
    let inputCount = 0;
    const addInput = (args: string[]): number => {
      inputs.push(...args);
      inputCount += 1;
      return inputCount - 1;
    };
    const addColorGap = (duration: number) => {
      const label = `seg${segmentCount++}`;
      const idx = addInput(['-f', 'lavfi', '-t', num(duration), '-i', `color=c=${background}:s=${width}x${height}:r=${fps}`]);
      filters.push(`[${idx}:v]trim=duration=${num(duration)},setpts=PTS-STARTPTS,fps=${fps},setsar=1,format=yuv420p[${label}]`);
      segmentLabels.push(label);
    };

    const videoTrackIds = new Set(project.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
    const visualIds = new Set(project.assets.filter((a) => a.kind === 'video' || a.kind === 'image').map((a) => a.id));
    const visuals = visualClips(project).filter((clip) => videoTrackIds.has(clip.trackId) && visualIds.has(clip.assetId));
    const segmentLabels: string[] = [];
    let segmentCount = 0;
    let cursor = 0;
    const clipInputMap = new Map<string, number>();

    for (const clip of visuals) {
      const asset = assetById(project, clip.assetId);
      if (!asset) throw new Error('片段引用的素材不存在，请重新导入。');
      if (!existsSync(asset.path)) throw new Error(`找不到素材文件：${asset.name}`);
      if (clip.start < cursor - 0.02) throw new Error('主画面轨存在重叠片段，请先调整时间线。');
      if (clip.start - cursor > 0.001) addColorGap(clip.start - cursor);
      const sourceDuration = clip.duration * clip.speed;
      let idx: number;
      if (asset.kind === 'video') {
        idx = addInput(['-ss', num(clip.sourceStart), '-t', num(sourceDuration), '-i', asset.path]);
      } else {
        idx = addInput(['-loop', '1', '-framerate', String(fps), '-t', num(clip.duration), '-i', asset.path]);
      }
      clipInputMap.set(clip.id, idx);
      const chain: string[] = [];
      chain.push(`trim=duration=${num(asset.kind === 'video' ? sourceDuration : clip.duration)}`);
      chain.push(clip.speed !== 1 ? `setpts=(PTS-STARTPTS)/${num(clip.speed)}` : 'setpts=PTS-STARTPTS');
      chain.push(`fps=${fps}`);
      if (clip.fit === 'cover') {
        chain.push(`scale=${width}:${height}:force_original_aspect_ratio=increase`);
        chain.push(`crop=${width}:${height}`);
      } else {
        chain.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease`);
        chain.push(`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${background}`);
      }
      chain.push('setsar=1', 'format=yuv420p');
      filters.push(`[${idx}:v]${chain.join(',')}[seg${segmentCount++}]`);
      segmentLabels.push(`seg${segmentCount - 1}`);
      cursor = clip.start + clip.duration;
    }

    if (total - cursor > 0.001) addColorGap(total - cursor);
    if (segmentLabels.length === 1) {
      filters.push(`[${segmentLabels[0]}]null[vcat]`);
    } else {
      filters.push(`${segmentLabels.map((label) => `[${label}]`).join('')}concat=n=${segmentLabels.length}:v=1:a=0[vcat]`);
    }

    // Audio: all audible audio clips plus the audio of visual video clips.
    const audioTrackIds = new Set(project.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
    const trackById = new Map(project.tracks.map((t) => [t.id, t]));
    const contributions: string[] = [];
    let audioIndex = 0;
    for (const clip of project.clips) {
      const asset = assetById(project, clip.assetId);
      if (!asset || asset.kind === 'image' || !asset.hasAudio) continue;
      const track = trackById.get(clip.trackId);
      if (!track) continue;
      const isVisualClip = asset.kind === 'video' && videoTrackIds.has(clip.trackId);
      if (!isVisualClip && !audioTrackIds.has(clip.trackId)) continue;
      if (track.muted || clip.muted || clip.volume <= 0.0001) continue;
      if (!existsSync(asset.path)) throw new Error(`找不到素材文件：${asset.name}`);
      let idx = clipInputMap.get(clip.id);
      if (idx === undefined) {
        const sourceDuration = clip.duration * clip.speed;
        idx = addInput(['-ss', num(clip.sourceStart), '-t', num(sourceDuration), '-i', asset.path]);
        clipInputMap.set(clip.id, idx);
      }
      const sourceDuration = clip.duration * clip.speed;
      const chain: string[] = [];
      chain.push(`[${idx}:a]atrim=duration=${num(sourceDuration)}`);
      chain.push('asetpts=PTS-STARTPTS');
      chain.push(...atempoChain(clip.speed));
      chain.push(`volume=${num(clip.volume, 3)}`);
      const delayMs = Math.max(0, Math.round(clip.start * 1000));
      if (delayMs > 0) chain.push(`adelay=${delayMs}:all=1`);
      chain.push(`apad=whole_dur=${num(clip.duration)}`);
      chain.push(`atrim=duration=${num(clip.duration)}`);
      chain.push('aresample=48000');
      chain.push('aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo');
      const contributionLabel = `aud${audioIndex}`;
      audioIndex += 1;
      filters.push(`${chain.join(',')}[${contributionLabel}]`);
      contributions.push(contributionLabel);
    }
    const baseAudioIdx = addInput(['-f', 'lavfi', '-t', num(total), '-i', 'anullsrc=r=48000:cl=stereo']);
    filters.push(`[${baseAudioIdx}:a]atrim=duration=${num(total)},asetpts=PTS-STARTPTS[abase]`);
    let audioLabel = 'abase';
    if (contributions.length > 0) {
      filters.push(
        `[abase]${contributions.map((c) => `[${c}]`).join('')}amix=inputs=${contributions.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=duration=${num(total)}[aout]`,
      );
      audioLabel = 'aout';
    }

    let videoLabel = 'vcat';
    let subtitleCount = 0;
    let warning: string | undefined;
    if (options.burnSubtitles && project.subtitles.length > 0) {
      const cues = normalizeCues(project.subtitles, total);
      const font = this.findCaptionFont();
      if (font) {
        const ext = path.extname(font) || '.ttf';
        const fontCopy = path.join(workDir, `caption${ext}`);
        await fs.copyFile(font, fontCopy);
        const fontName = path.basename(fontCopy);
        const fontPx = Math.max(10, Math.round((project.settings.subtitleStyle.fontSize * height) / 1080));
        const bottomPx = Math.round((project.settings.subtitleStyle.bottom * height) / 1080);
        const lineSpacing = Math.max(2, Math.round(fontPx * 0.16));
        const boxBorder = Math.max(4, Math.round(fontPx * 0.3));
        const maxUnits = Math.max(7, Math.min(26, (width * 0.86) / fontPx));
        const style = project.settings.subtitleStyle;
        let current = 'vcat';
        let i = 0;
        for (const cue of cues) {
          const lines = wrapCaptionLines(cue.text, maxUnits);
          if (!lines.length) continue;
          const textFile = `caption-${i}.txt`;
          await fs.writeFile(path.join(workDir, textFile), lines.join('\n'), 'utf8');
          const next = `vsub${i}`;
          filters.push(
            `[${current}]drawtext=textfile=${textFile}:expansion=none:fontfile=${fontName}:fontsize=${fontPx}:fontcolor=${colorHex(style.color)}:line_spacing=${lineSpacing}:box=1:boxcolor=${colorHex(style.background)}@${style.backgroundOpacity.toFixed(2)}:boxborderw=${boxBorder}:x=(w-text_w)/2:y=h-text_h-${bottomPx}:enable='between(t,${cue.start.toFixed(3)},${cue.end.toFixed(3)})'[${next}]`,
          );
          current = next;
          i += 1;
          subtitleCount += 1;
        }
        videoLabel = current;
      } else {
        warning = '未找到可用的中文字体，本次导出没有烧录字幕。';
      }
    }

    return {
      inputs,
      filter: filters.join(';\n') + ';\n',
      videoLabel,
      audioLabel,
      duration: total,
      width,
      height,
      fps,
      subtitleCount,
      warning,
    };
  }

  async exportProject(
    rawProject: Project,
    options: ExportInternalOptions,
    outputPath: string,
    onProgress?: (progress: ExportProgress) => void,
  ): Promise<ExportResult> {
    this.requireFfmpeg();
    const project = sanitizeProject(rawProject);
    const total = getProjectDuration(project);
    if (total <= 0.04) throw new Error('时间线为空，请先添加素材。');
    const workDir = await this.createTaskDir('export-');
    const filterFile = 'filter_complex.txt';
    const stagedOutput = path.join(workDir, 'render.mp4');
    let child: ChildProcessWithoutNullStreams | null = null;
    try {
      onProgress?.({ percent: 1, message: '正在准备渲染任务…' });
      const graph = await this.buildExportGraph(project, options, workDir);
      await fs.writeFile(path.join(workDir, filterFile), graph.filter, 'utf8');
      const quality = this.qualitySettings(options.quality);
      const args = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'warning',
        '-nostats',
        '-progress',
        'pipe:1',
        ...graph.inputs,
        '-filter_complex_script',
        filterFile,
        '-map',
        `[${graph.videoLabel}]`,
        '-map',
        `[${graph.audioLabel}]`,
        '-t',
        num(graph.duration, 3),
        '-r',
        String(graph.fps),
        '-c:v',
        'libx264',
        '-preset',
        quality.preset,
        '-crf',
        String(quality.crf),
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        stagedOutput,
      ];
      child = spawn(this.ffmpegPath, args, { cwd: workDir, windowsHide: true });
      this.activeExport = { child, canceled: false };
      let stderr = '';
      let stdoutBuffer = '';
      let lastPercent = 1;
      const startedAt = Date.now();
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuffer += chunk.toString();
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          const match = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
          if (match) {
            const seconds = Number(match[1]) / 1_000_000;
            const percent = Math.max(1, Math.min(99, Math.round((seconds / graph.duration) * 100)));
            if (percent !== lastPercent) {
              lastPercent = percent;
              onProgress?.({ percent, message: `正在渲染… ${percent}%` });
            }
          }
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
        if (stderr.length > 120_000) stderr = stderr.slice(-60_000);
      });
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child!.once('error', reject);
        child!.once('close', (code) => resolve(code));
      });
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
      if (this.activeExport?.canceled) {
        return { canceled: true };
      }
      if (exitCode !== 0) {
        const detail = stderr.split(/\r?\n/).filter((line) => line.trim()).slice(-5).join(' | ');
        throw new Error(`导出失败（FFmpeg 退出码 ${exitCode}）：${detail || '未知错误'}`);
      }
      const stagedStat = await fs.stat(stagedOutput).catch(() => null);
      if (!stagedStat || stagedStat.size < 100) throw new Error('导出失败：FFmpeg 没有生成有效的成片文件。');
      onProgress?.({ percent: 99, message: '正在写入成片文件…' });
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.copyFile(stagedOutput, outputPath);
      onProgress?.({ percent: 100, message: `渲染完成 · 用时 ${elapsed} 秒` });
      return {
        outputPath,
        duration: graph.duration,
        subtitleCount: graph.subtitleCount,
        warning: graph.warning,
      };
    } catch (error) {
      if (child && !this.activeExport?.canceled) {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      }
      throw error;
    } finally {
      this.activeExport = null;
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /* --------------------------- Audio for Whisper -------------------------- */

  async extractSpeechAudio(
    rawProject: Project,
    mode: 'timeline' | 'clip',
    clipId: string | undefined,
    outputWav: string,
    workDir: string,
  ): Promise<{ offset: number; duration: number }> {
    this.requireFfmpeg();
    const project = sanitizeProject(rawProject);
    const trackById = new Map(project.tracks.map((t) => [t.id, t]));
    const totalAll = getProjectDuration(project);
    let entries: Array<{ clip: Clip; asset: NonNullable<ReturnType<typeof assetById>> }> = [];
    let offset = 0;
    let total = totalAll;
    if (mode === 'clip') {
      if (!clipId) throw new Error('没有选中可转写的音频片段。');
      const clip = project.clips.find((c) => c.id === clipId);
      if (!clip) throw new Error('选中的片段不存在。');
      const asset = assetById(project, clip.assetId);
      if (!asset || asset.kind === 'image' || !asset.hasAudio) throw new Error('所选片段没有音频，无法生成字幕。');
      const track = trackById.get(clip.trackId);
      if (track?.muted || clip.muted) throw new Error('所选片段已静音，请先取消静音。');
      if (clip.volume <= 0.0001) throw new Error('所选片段音量为 0，请先调高音量。');
      entries = [{ clip, asset }];
      offset = clip.start;
      total = clip.duration;
    } else {
      if (totalAll <= 0.04) throw new Error('时间线为空，请先添加带声音的素材。');
      for (const clip of project.clips) {
        const asset = assetById(project, clip.assetId);
        if (!asset || asset.kind === 'image' || !asset.hasAudio) continue;
        const track = trackById.get(clip.trackId);
        if (!track || !['video', 'audio'].includes(track.kind)) continue;
        if (track.muted || clip.muted || clip.volume <= 0.0001) continue;
        entries.push({ clip, asset });
      }
      entries.sort((a, b) => a.clip.start - b.clip.start);
      if (entries.length === 0) throw new Error('时间线上没有可转写的音频，请先添加带声音的素材并检查静音设置。');
    }
    const inputs: string[] = [];
    const filters: string[] = [];
    const labels: string[] = [];
    let inputCount = 0;
    const addInput = (args: string[]): number => {
      inputs.push(...args);
      inputCount += 1;
      return inputCount - 1;
    };
    entries.forEach(({ clip, asset }, i) => {
      if (!existsSync(asset.path)) throw new Error(`找不到素材文件：${asset.name}`);
      const sourceDuration = clip.duration * clip.speed;
      const idx = addInput(['-ss', num(clip.sourceStart), '-t', num(sourceDuration), '-i', asset.path]);
      const chain: string[] = [];
      chain.push(`[${idx}:a]atrim=duration=${num(sourceDuration)}`);
      chain.push('asetpts=PTS-STARTPTS');
      chain.push(...atempoChain(clip.speed));
      if (mode === 'timeline') {
        const delayMs = Math.max(0, Math.round(clip.start * 1000));
        if (delayMs > 0) chain.push(`adelay=${delayMs}:all=1`);
      }
      chain.push(`apad=whole_dur=${num(clip.duration)}`);
      chain.push(`atrim=duration=${num(clip.duration)}`);
      chain.push('aresample=16000');
      chain.push('aformat=sample_fmts=fltp:sample_rates=16000:channel_layouts=mono');
      filters.push(`${chain.join(',')}[sp${i}]`);
      labels.push(`sp${i}`);
    });
    const baseIdx = addInput(['-f', 'lavfi', '-t', num(total), '-i', 'anullsrc=r=16000:cl=mono']);
    filters.push(`[${baseIdx}:a]atrim=duration=${num(total)},asetpts=PTS-STARTPTS[abase]`);
    filters.push(
      `[abase]${labels.map((label) => `[${label}]`).join('')}amix=inputs=${labels.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=duration=${num(total)}[aout]`,
    );
    const filterFile = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.filter.txt`;
    await fs.writeFile(path.join(workDir, filterFile), filters.join(';\n') + ';\n', 'utf8');
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      ...inputs,
      '-filter_complex_script',
      filterFile,
      '-map',
      '[aout]',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      outputWav,
    ];
    this.requireFfmpeg();
    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.ffmpegPath, args, { cwd: workDir, windowsHide: true });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
      child.once('error', reject);
      child.once('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`提取音频失败：${stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(' | ') || `退出码 ${code}`}`));
      });
    });
    return { offset, duration: total };
  }
}

export { safeFileStem };
