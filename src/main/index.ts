import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, shell } from 'electron';
import { existsSync, promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  AsrProgress,
  AsrRequest,
  AsrResult,
  Bootstrap,
  ExportPathResult,
  ExportProgress,
  ExportRequest,
  ExportResult,
  ImportProgress,
  ImportResult,
  SaveSubtitleResult,
  SubtitleFileResult,
} from '../shared/types';
import { sanitizeProject } from '../shared/timeline';
import { AsrService } from './asr';
import {
  IMAGE_EXTENSIONS,
  MediaService,
  SUBTITLE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  AUDIO_EXTENSIONS,
  extensionOf,
  isSubtitleFile,
  mimeForExtension,
  safeFileStem,
} from './media';
import { StudioStore } from './store';

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (process.env.YINGJIAN_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.YINGJIAN_USER_DATA));
}

const MEDIA_SCHEME = 'yj-media';
let mainWindow: BrowserWindow | null = null;
let store: StudioStore | null = null;
let media: MediaService | null = null;
let asr: AsrService | null = null;
let toolsStatus: ReturnType<MediaService['toolsStatus']> | null = null;
let demoDir = '';
let asrRunning = false;
let exportRunning = false;

function resolveVendorDir(): string {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    process.env.YINGJIAN_VENDOR_DIR,
    path.join(process.resourcesPath ?? '', 'vendor'),
    path.join(process.resourcesPath ?? '', '..', 'vendor'),
    path.join(app.getAppPath(), 'vendor'),
    path.join(app.getAppPath(), '..', 'vendor'),
    path.join(__dirname, '..', '..', 'vendor'),
    path.join(process.cwd(), 'vendor'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'bin', `ffmpeg${exe}`))) return candidate;
  }
  return candidates[0] ?? path.join(process.cwd(), 'vendor');
}

function resolveDemoDir(): string {
  const candidates = [
    process.env.YINGJIAN_DEMO_DIR,
    path.join(process.resourcesPath ?? '', 'demo-library'),
    path.join(process.resourcesPath ?? '', '..', 'resources', 'demo-library'),
    path.join(app.getAppPath(), 'resources', 'demo-library'),
    path.join(app.getAppPath(), 'demo-library'),
    path.join(__dirname, '..', '..', 'resources', 'demo-library'),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0] ?? '';
}

function registerMediaScheme(): void {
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

async function handleMediaRequest(request: Request): Promise<Response> {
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

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function decodeSubtitleBuffer(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3));
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer);
    }
  }
}

function defaultDirectory(kind: 'videos' | 'documents' | 'downloads'): string {
  try {
    return app.getPath(kind);
  } catch {
    try {
      return app.getPath('documents');
    } catch {
      return app.getPath('desktop');
    }
  }
}

function ensureMp4Extension(filePath: string): string {
  return extensionOf(filePath) === 'mp4' ? filePath : `${filePath}.mp4`;
}

function registerIpc(): void {
  const handle = (channel: string, listener: (...args: any[]) => any) => {
    ipcMain.handle(channel, async (_event, ...args) => listener(...args));
  };

  handle('app:bootstrap', async (): Promise<Bootstrap> => {
    if (!store || !media || !asr || !toolsStatus) throw new Error('应用尚未初始化');
    const asrStatus = await asr.detailedStatus();
    return {
      project: store.getProject(),
      libraryPath: store.studioDir,
      userDataPath: store.userDataDir,
      platform: process.platform,
      version: app.getVersion(),
      tools: { ffmpeg: toolsStatus.ffmpeg, ffprobe: toolsStatus.ffprobe, whisper: toolsStatus.whisper },
      asr: asrStatus,
      demoAvailable: Boolean(demoDir && existsSync(demoDir)),
      recoveredFromBackup: store.recoveredFromBackup,
    };
  });

  handle('project:save', async (project: unknown) => {
    if (!store) throw new Error('应用尚未初始化');
    if (!project || typeof project !== 'object') throw new Error('项目数据无效');
    return await store.saveProject(project);
  });

  const runImport = async (kind: 'files' | 'folder'): Promise<ImportResult | null> => {
    if (!media || !mainWindow) throw new Error('应用尚未初始化');
    const window = mainWindow;
    const options: Electron.OpenDialogOptions = kind === 'folder'
      ? { title: '选择素材文件夹', properties: ['openDirectory'] }
      : {
          title: '导入视频、音频或图片',
          properties: ['openFile', 'multiSelections'],
          filters: [
            {
              name: '所有支持的媒体',
              extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS],
            },
            { name: '视频', extensions: [...VIDEO_EXTENSIONS] },
            { name: '音频', extensions: [...AUDIO_EXTENSIONS] },
            { name: '图片', extensions: [...IMAGE_EXTENSIONS] },
          ],
        };
    const picked = await dialog.showOpenDialog(window, options);
    if (picked.canceled || picked.filePaths.length === 0) return null;
    return await media.importPaths(picked.filePaths, {
      onProgress: (progress: ImportProgress) => send('import:progress', progress),
    });
  };

  handle('media:pickAndImport', async (kind: 'files' | 'folder') => runImport(kind === 'folder' ? 'folder' : 'files'));

  handle('media:importPaths', async (paths: unknown) => {
    if (!media) throw new Error('应用尚未初始化');
    if (!Array.isArray(paths)) throw new Error('导入路径无效');
    const safePaths = paths.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0 && entry.length < 4096);
    if (safePaths.length === 0) throw new Error('没有可导入的文件');
    return await media.importPaths(safePaths, {
      onProgress: (progress: ImportProgress) => send('import:progress', progress),
    });
  });

  handle('media:importDemo', async () => {
    if (!media) throw new Error('应用尚未初始化');
    if (!demoDir || !existsSync(demoDir)) throw new Error('未找到示例片库 resources/demo-library。');
    return await media.importPaths([demoDir], {
      demo: true,
      onProgress: (progress: ImportProgress) => send('import:progress', progress),
    });
  });

  handle('subtitles:pickFile', async (): Promise<SubtitleFileResult | null> => {
    if (!mainWindow) throw new Error('窗口不可用');
    if (process.env.YINGJIAN_E2E === '1' && process.env.YINGJIAN_E2E_SUBTITLE_IMPORT) {
      const importPath = path.resolve(process.env.YINGJIAN_E2E_SUBTITLE_IMPORT);
      const raw = await fs.readFile(importPath);
      return { name: path.basename(importPath), content: decodeSubtitleBuffer(raw) };
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入 SRT / VTT 字幕',
      properties: ['openFile'],
      filters: [{ name: '字幕文件（SRT / VTT）', extensions: [...SUBTITLE_EXTENSIONS] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const filePath = picked.filePaths[0];
    if (!isSubtitleFile(filePath)) throw new Error('请选择 .srt 或 .vtt 字幕文件');
    const raw = await fs.readFile(filePath);
    if (raw.length > 5 * 1024 * 1024) throw new Error('字幕文件超过 5 MB 限制');
    return { name: path.basename(filePath), content: decodeSubtitleBuffer(raw) };
  });

  handle('subtitles:saveFile', async (content: unknown, defaultName: unknown): Promise<SaveSubtitleResult> => {
    if (!mainWindow) throw new Error('窗口不可用');
    if (typeof content !== 'string' || content.length === 0) throw new Error('没有可导出的字幕');
    const rawName = typeof defaultName === 'string' && defaultName ? defaultName : '字幕.srt';
    const base = path.basename(rawName, path.extname(rawName)) || '字幕';
    const ext = extensionOf(rawName) === 'vtt' ? 'vtt' : 'srt';
    if (process.env.YINGJIAN_E2E === '1' && process.env.YINGJIAN_E2E_SUBTITLE_DIR) {
      const dir = path.resolve(process.env.YINGJIAN_E2E_SUBTITLE_DIR);
      await fs.mkdir(dir, { recursive: true });
      const target = path.join(dir, `${safeFileStem(base)}.${ext}`);
      await fs.writeFile(target, content, 'utf8');
      return { canceled: false, path: target };
    }
    const defaultPath = path.join(defaultDirectory('documents'), `${safeFileStem(base)}.${ext}`);
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: '导出字幕',
      defaultPath,
      filters: [{ name: ext === 'vtt' ? 'WebVTT 字幕' : 'SubRip 字幕', extensions: [ext] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    const target = path.extname(picked.filePath) ? picked.filePath : `${picked.filePath}.${ext}`;
    await fs.writeFile(target, content, 'utf8');
    return { canceled: false, path: target };
  });

  handle('asr:status', async () => {
    if (!asr) throw new Error('应用尚未初始化');
    return await asr.detailedStatus();
  });

  handle('asr:transcribe', async (request: AsrRequest): Promise<AsrResult> => {
    if (!asr) throw new Error('应用尚未初始化');
    if (asrRunning) throw new Error('已有字幕生成任务正在运行，请稍候。');
    asrRunning = true;
    try {
      return await asr.transcribe(request, (progress: AsrProgress) => send('asr:progress', progress));
    } finally {
      asrRunning = false;
    }
  });

  handle('export:choosePath', async (defaultName: unknown): Promise<ExportPathResult> => {
    if (!mainWindow) throw new Error('窗口不可用');
    const base = safeFileStem(typeof defaultName === 'string' && defaultName ? defaultName : '映间作品');
    const fileName = `${base}.mp4`;
    if (process.env.YINGJIAN_E2E === '1' && process.env.YINGJIAN_E2E_EXPORT_PATH) {
      const target = ensureMp4Extension(path.resolve(process.env.YINGJIAN_E2E_EXPORT_PATH));
      return { canceled: false, path: target, fileName: path.basename(target) };
    }
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: '导出 MP4 成片',
      defaultPath: path.join(defaultDirectory('videos'), fileName),
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    return { canceled: false, path: ensureMp4Extension(picked.filePath), fileName };
  });

  handle('export:video', async (request: ExportRequest, outputPath: unknown): Promise<ExportResult> => {
    if (!media) throw new Error('应用尚未初始化');
    if (exportRunning) throw new Error('已有渲染任务正在运行，请稍候。');
    if (!request || typeof request !== 'object' || !request.project) throw new Error('导出参数无效');
    if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) throw new Error('导出路径无效');
    const target = ensureMp4Extension(outputPath);
    exportRunning = true;
    try {
      return await media.exportProject(
        request.project,
        {
          quality: request.options?.quality === 'fast' || request.options?.quality === 'high' ? request.options.quality : 'balanced',
          burnSubtitles: request.options?.burnSubtitles !== false,
        },
        target,
        (progress: ExportProgress) => send('export:progress', progress),
      );
    } finally {
      exportRunning = false;
    }
  });

  handle('export:cancel', async () => {
    media?.cancelExport();
  });

  handle('shell:openPath', async (targetPath: unknown) => {
    if (typeof targetPath !== 'string' || !targetPath) throw new Error('路径无效');
    const error = await shell.openPath(targetPath);
    if (error) throw new Error(error);
  });

  handle('shell:showItemInFolder', async (targetPath: unknown) => {
    if (typeof targetPath !== 'string' || !targetPath) throw new Error('路径无效');
    shell.showItemInFolder(targetPath);
  });

  handle('library:openFolder', async () => {
    if (!store) throw new Error('应用尚未初始化');
    const error = await shell.openPath(store.studioDir);
    if (error) throw new Error(error);
  });

  handle('window:minimize', () => {
    mainWindow?.minimize();
  });
  handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  handle('window:close', () => {
    mainWindow?.close();
  });
  handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    frame: false,
    title: '映间剪辑台',
    backgroundColor: '#0d0d0c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  mainWindow = win;
  win.once('ready-to-show', () => {
    win.show();
    if (process.env.YINGJIAN_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.YINGJIAN_RENDERER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (!devUrl && url.startsWith('file://')) return;
    event.preventDefault();
  });
  const devUrl = process.env.YINGJIAN_RENDERER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '../renderer/index.html'));
}

async function bootstrap(): Promise<void> {
  registerMediaScheme();
  await app.whenReady();
  try {
    Menu.setApplicationMenu(null);
    nativeTheme.themeSource = 'dark';
    demoDir = resolveDemoDir();
    const vendorDir = resolveVendorDir();
    store = new StudioStore(app.getPath('userData'));
    await store.init();
    protocol.handle(MEDIA_SCHEME, (request) => handleMediaRequest(request));
    media = new MediaService(vendorDir, store);
    asr = new AsrService(media, vendorDir);
    toolsStatus = media.toolsStatus();
    console.log('[startup] vendor:', vendorDir);
    console.log('[startup] tools:', toolsStatus);
    console.log('[startup] project data:', store.studioDir);
    registerIpc();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (error) {
    console.error('[startup]', error);
    dialog.showErrorBox('映间剪辑台启动失败', error instanceof Error ? error.message : String(error));
    app.quit();
  }
}

bootstrap();

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (error) => {
  console.error('[uncaught]', error);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
