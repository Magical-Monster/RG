# 成员 D · 媒体引擎、成片渲染与工程集成

包名：`@yingjian/app`（目录 `packages/app`）

负责**本地媒体探测/导入、缩略图与波形、FFmpeg 成片渲染、ASR 音频提取、Electron 主进程与窗口/IPC、构建打包安装脚本**。它是四个包的集成点，也负责把三个成员的代码装进最终 `resources/app.asar`。

## 代码归属

| 文件 | 职责 |
| --- | --- |
| `src/media.ts` | `MediaService`：FFprobe 探测、素材导入、缩略图/波形、导出滤镜图、渲染、取消、音频提取（实现成员 C 的 `SpeechAudioExtractor`） |
| `src/main.ts` | Electron 主进程：窗口、`yj-media://` 协议注册、IPC（导入/字幕/ASR/导出/窗口控制）、启动与错误处理 |
| `scripts/build-main.mjs` | esbuild 打包 `dist/main/index.cjs` 与 `dist/preload/index.cjs` |
| `scripts/package-app.mjs` | 生成 `build/yingjian-studio.asar`（只含 dist 与运行时 package.json） |
| `scripts/install-app.mjs` | 备份原 `resources/app.asar` 为 `app.asar.yingjian-original`，安装新包 |
| `../../scripts/launch.ps1` | 根目录启动脚本（清除 `ELECTRON_RUN_AS_NODE` 后启动 `YingjianCore.exe`） |

根目录的 `Start Yingjian Studio.bat`、`Yingjian.exe` 仍可作为用户入口。

## 构建产物

```text
dist/main/index.cjs        主进程 bundle（含 OpenCC、平台与字幕引擎）
dist/preload/index.cjs     contextBridge preload
dist/renderer/             Vite 构建的渲染层
build/yingjian-studio.asar 打包结果
resources/app.asar         安装后的实际应用
```

## 关键实现

- **素材导入**：读取 FFprobe 元数据，缩略图/缩略图临时文件通过应用本地 `.studio-tmp/` 生成后再复制到用户数据目录；音频从 stdout 计算波形。
- **导出**：主画面按时间线切段并用颜色补留白后 `concat`，音频轨、视频原声按起点 `adelay` 后 `amix`；字幕用 `drawtext` 烧录；先输出到 `.studio-tmp/` 的临时文件，成功后由应用进程复制到用户选择的位置，失败/取消不污染目标文件。
- **转写音频提取**：实现 `createTaskDir` / `extractSpeechAudio(project, mode, clipId, wav, workDir)`，整条时间线按剪辑+mix 提取，片段模式不延迟并把偏移返回给字幕包。
- **Electron 主进程**：只信任成员 A 的 `StudioStore` 与 `YingjianApi` 契约；协议注册在 `app.whenReady()` 前由平台包完成。
- **关闭保护**：窗口 `close` 事件在渲染层就绪后会被拦截并发送 `window:close-requested`；渲染层无未保存修改时调用 `window:confirmClose` 直接退出，有修改时先弹出保存确认。标题栏关闭按钮、Alt+F4、系统关闭共用此流程，避免绕过保存提示。

## 主要功能实现代码

下面按功能摘录本包关键实现，便于对照理解。代码块中的 `// …` 表示省略了与说明无关的部分，完整实现以链接到的源码文件为准。

### 素材导入：探测、缩略图、波形

`MediaService.importPaths` 先遍历输入的文件/文件夹，用 `supportedKind` 过滤并去重，再用最多 3 个 worker 并行处理。`createAsset` 调 FFprobe 读取时长、宽高和是否有音频，然后并行生成缩略图与波形；缩略图或波形生成失败只记录日志，不影响该素材导入。实现见 [`src/media.ts`](src/media.ts)。

```ts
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
  // …根据 kind 校验视频/音频轨存在，并读取 width / height / hasAudio…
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
  // …并行执行 makeThumbnail(asset, this.store.getThumbPath(id)) 和
  // makeWaveform(asset.path, asset.duration)，分别写入 asset.thumb / asset.waveform…
  return asset;
}
```

波形不是由浏览器解码整段音频，而是在主进程把 FFmpeg 输出的 8 kHz PCM 分成 120 个桶，取每桶峰值并归一化：

```ts
const pcm = Buffer.concat(chunks);
const samples = Math.floor(pcm.length / 2);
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
// …归一化后按 sqrt 提升低音量可见度
resolve(peaks.map((peak) => Math.max(0.04, Math.round(Math.sqrt(peak / max) * 100) / 100)));
```

### 成片渲染：`buildExportGraph`

主画面片段按时间线顺序变成 FFmpeg 输入：视频用 `-ss` / `-t` 截取并用 `setpts` 变速，图片用 `-loop 1` 延长；片段之间的空档用项目背景色补齐，最后 `concat`。音频片段按 `atempo` → `volume` → `adelay` 处理后与 `anullsrc` 底轨 `amix`；字幕用 `drawtext` 逐条烧录。实现见 [`src/media.ts`](src/media.ts)。

```ts
for (const clip of visuals) {
  const asset = assetById(project, clip.assetId);
  // …
  if (clip.start - cursor > 0.001) addColorGap(clip.start - cursor);
  const sourceDuration = clip.duration * clip.speed;
  let idx: number;
  if (asset.kind === 'video') {
    idx = addInput(['-ss', num(clip.sourceStart), '-t', num(sourceDuration), '-i', asset.path]);
  } else {
    idx = addInput(['-loop', '1', '-framerate', String(fps), '-t', num(clip.duration), '-i', asset.path]);
  }
  // trim → 变速 setpts → fps → scale/crop(cover) 或 scale/pad(contain) → yuv420p
  filters.push(`[${idx}:v]${chain.join(',')}[seg${segmentCount++}]`);
  cursor = clip.start + clip.duration;
}
// 所有画面段（含空档颜色段）concat 成 vcat
filters.push(`${segmentLabels.map((label) => `[${label}]`).join('')}concat=n=${segmentLabels.length}:v=1:a=0[vcat]`);
```

```ts
// 每个未静音、音量 > 0 的视频原声/音频片段：
// atrim → asetpts → atempo → volume → adelay → apad/atrim → 48kHz 立体声
filters.push(`${chain.join(',')}[${contributionLabel}]`);

// 与 anullsrc 底轨混音并限幅
filters.push(
  `[abase]${contributions.map((c) => `[${c}]`).join('')}amix=inputs=${contributions.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95,atrim=duration=${num(total)}[aout]`,
);
```

```ts
// 字幕逐条生成 drawtext，时间范围由 enable='between(t,start,end)' 控制
filters.push(
  `[${current}]drawtext=textfile=${textFile}:expansion=none:fontfile=${fontName}:fontsize=${fontPx}:fontcolor=${colorHex(style.color)}:line_spacing=${lineSpacing}:box=1:boxcolor=${colorHex(style.background)}@${style.backgroundOpacity.toFixed(2)}:boxborderw=${boxBorder}:x=(w-text_w)/2:y=h-text_h-${bottomPx}:enable='between(t,${cue.start.toFixed(3)},${cue.end.toFixed(3)})'[${next}]`,
);
```

### 先写临时文件，成功后再复制

`exportProject` 把渲染输出定向到 `.studio-tmp/export-*/render.mp4`，并监听 FFmpeg 的 `-progress pipe:1` 更新百分比；只有退出码为 0 且成片有效时才复制到用户选择的位置。取消或失败不会留下半成品，也不会覆盖已有目标文件。`cancelExport()` 只设置取消标记并终止 FFmpeg 子进程。实现见 [`src/media.ts`](src/media.ts)。

```ts
const workDir = await this.createTaskDir('export-');
const filterFile = 'filter_complex.txt';
const stagedOutput = path.join(workDir, 'render.mp4');
// …
const graph = await this.buildExportGraph(project, options, workDir);
await fs.writeFile(path.join(workDir, filterFile), graph.filter, 'utf8');
// spawn(this.ffmpegPath, ['-y', ...graph.inputs, '-filter_complex_script', filterFile,
//   '-map', `[${graph.videoLabel}]`, '-map', `[${graph.audioLabel}]`, ... , stagedOutput])
// …
if (this.activeExport?.canceled) return { canceled: true };
if (exitCode !== 0) throw new Error(/* … */);
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.copyFile(stagedOutput, outputPath);
onProgress?.({ percent: 100, message: `渲染完成 · 用时 ${elapsed} 秒` });
```

```ts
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
```

### 为 Whisper 提取时间线音频

`extractSpeechAudio` 实现字幕包要求的 `SpeechAudioExtractor` 接口。整条时间线模式会跳过静音、音量为 0 的片段，把每个声源按片段起点 `adelay` 后混成 16 kHz 单声道；只识别选中片段的模式则不加延迟，并返回 `clip.start` 作为 offset，让字幕包把时间戳加回时间线。实现见 [`src/media.ts`](src/media.ts)。

```ts
if (mode === 'clip') {
  // …校验所选片段存在、未静音、音量 > 0
  entries = [{ clip, asset }];
  offset = clip.start;
  total = clip.duration;
} else {
  // …收集所有 video/audio 轨道上未静音、音量 > 0 的片段，按起点排序
}
// …
entries.forEach(({ clip, asset }, i) => {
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
});
```

### Electron 集成：IPC 与关闭保护

主进程在 `registerIpc` 里把通道绑定到 `MediaService` / `AsrService` / `StudioStore`；窗口的 `close` 事件在渲染层就绪后先被拦截，发送 `window:close-requested` 让渲染层判断是否有未保存修改，只有收到 `window:confirmClose` 才真正关闭。实现见 [`src/main.ts`](src/main.ts)。

```ts
win.on('close', (event) => {
  if (allowClose || !rendererReady) return;
  event.preventDefault();
  win.webContents.send('window:close-requested');
});
```

```ts
handle('window:confirmClose', () => {
  if (!mainWindow) return;
  allowClose = true;
  mainWindow.close();
});
```

```ts
handle('export:video', async (request: ExportRequest, outputPath: unknown): Promise<ExportResult> => {
  if (!media) throw new Error('应用尚未初始化');
  if (exportRunning) throw new Error('已有渲染任务正在运行，请稍候。');
  // …校验 request 与 outputPath…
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
```

## 本地命令

```powershell
# 在仓库根目录执行
npm run build:main --workspace @yingjian/app
npm run package --workspace @yingjian/app
npm run install-app --workspace @yingjian/app
npm run typecheck --workspace @yingjian/app
```

完整构建链：

```powershell
npm run build      # studio renderer + app main/preload
npm run package
npm run install-app
npm start
```

安装前请先退出应用；`app.asar` 被占用时会给出可读错误。

## 依赖接口

- `@yingjian/platform`：类型、时间线/项目函数；`@yingjian/platform/node`：`StudioStore`、协议、扩展名/MIME/安全文件名。
- `@yingjian/captions`：`wrapCaptionLines`（导出字幕换行）、`@yingjian/captions/node` 的 `AsrService`、`finalizeAsrSrt`、简繁转换。
- 运行时工具：`vendor/bin/ffmpeg.exe`、`ffprobe.exe`、`vendor/whisper/bin/Release/whisper-cli.exe`、`vendor/whisper/models/ggml-small-q5_1.bin`。这些大文件不随 Git 分发，按根 README 的 Release 说明补齐。

## 验收重点

- 空白数据首启、导入示例、自动字幕（含简繁转换）、导出 MP4、取消导出、重新渲染全部通过。
- 复杂时间线（多段修剪、变速、图片填满、多音轨、字幕尾部）导出时长准确。
- `npm run build` 后 `resources/app.asar` 与构建产物一致；正常启动方式（批处理、`Yingjian.exe`、`npm start`）均能打开窗口。
