# 成员 A · 平台基础与数据契约

包名：`@yingjian/platform`（目录 `packages/platform`）

负责剪辑台跨进程共享的**数据模型、纯时间线逻辑、项目存储、媒体 URL 规则、本地流媒体协议和 preload 桥接**。这个包不依赖其他 `@yingjian/*` 包，是整个工程的基础。

## 代码归属

| 文件 | 职责 |
| --- | --- |
| `src/types.ts` | `Project` / `MediaAsset` / `Clip` / `SubtitleCue` 等类型，以及 `window.yingjian` API 类型 |
| `src/timeline.ts` | 默认项目、`sanitizeProject`、时长/时间码/帧对齐、片段与轨道查询、字幕数据排序/去重叠 |
| `src/store.ts` | `StudioStore`：`studio/project.json` 原子读写、损坏备份、缩略图路径、素材注册表 |
| `src/media-types.ts` | 扩展名白名单、MIME、`supportedKind`、安全文件名等媒体基础规则 |
| `src/protocol.ts` | `yj-media://asset|thumb/<id>` 注册与 Range 流式响应，只允许访问已登记素材 |
| `src/preload.ts` | `contextBridge.exposeInMainWorld('yingjian', …)`，IPC 通道名与主进程保持一致 |
| `src/index.ts` | **浏览器安全出口**：只导出 `types` + `timeline` |
| `src/node.ts` | **Node/Electron 出口**：导出 `store` + `media-types` + `protocol` |

## 公共出口

- `@yingjian/platform`：只包含纯数据类型与时间线函数，可被渲染进程、字幕包和测试直接 import；**不得**从这个入口导出 Node/Electron 代码。
- `@yingjian/platform/node`：只给 `@yingjian/app` 主进程和构建脚本使用。
- `src/preload.ts`：由 `@yingjian/app` 的 `build:main` 作为独立入口打包到 `dist/preload/index.cjs`。

## 关键契约

- 项目数据 `schema: 2`；所有外部输入都经过 `sanitizeProject` 清洗，缺失字段补默认值，无效引用会被移除。
- 时间统一使用**秒**；帧对齐使用项目自己的 `fps`；字幕 cue 以 `start/end/text/id` 存储，重叠由 `normalizeCues` 处理（前者优先）。
- `YINGJIAN_USER_DATA` 可覆盖用户数据根目录；默认数据文件是 `%APPDATA%\映间\studio\project.json`。
- 媒体请求只通过素材 id 查找，不接受客户端路径，防止渲染层任意读取文件。
- `YingjianApi` 是渲染层与主进程之间的契约；修改通道名或参数前需要同步成员 B（调用方）和成员 D（主进程实现方）。

## 主要功能实现代码

下面按功能摘录本包的关键代码，便于对照理解。代码块中的 `// …` 表示省略了与说明无关的部分，完整实现以链接到的源码文件为准。

### 数据清洗：`sanitizeProject`

`project.json` 和渲染层提交的项目都先经过这个纯函数：补默认值、删除引用了不存在素材或轨道的片段、把数值限制在合法范围内，并用 `normalizeCues` 消除字幕重叠。实现见 [`src/timeline.ts`](src/timeline.ts)。

```ts
export function sanitizeProject(raw: unknown): Project {
  const fallback = createDefaultProject();
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Partial<Project> & Record<string, unknown>;
  // …读取 settings / subtitleStyle，并用 num()/color() 逐项校验…

  const tracks = Array.isArray(src.tracks) && src.tracks.length > 0
    ? (src.tracks as Track[]).filter((t) => t && typeof t.id === 'string' && ['video', 'audio', 'subtitle'].includes(t.kind))
    : fallback.tracks;
  if (!tracks.some((t) => t.kind === 'video')) tracks.unshift(fallback.tracks[0]);
  if (!tracks.some((t) => t.kind === 'subtitle')) tracks.push(fallback.tracks[1]);
  const trackIds = new Set(tracks.map((t) => t.id));

  const assets = Array.isArray(src.assets)
    ? (src.assets as MediaAsset[]).filter((a) => a && typeof a.id === 'string' && typeof a.path === 'string')
    : [];
  const assetIds = new Set(assets.map((a) => a.id));
  const clips = Array.isArray(src.clips)
    ? (src.clips as Clip[])
        .filter((c) => c && typeof c.id === 'string' && assetIds.has(c.assetId) && trackIds.has(c.trackId))
        .map((c) => ({
          ...c,
          start: num(c.start, 0, 0, 24 * 3600),
          duration: num(c.duration, 0.1, 0.02, 24 * 3600),
          sourceStart: num(c.sourceStart, 0, 0, 24 * 3600),
          speed: num(c.speed, 1, 0.1, 8),
          volume: num(c.volume, 1, 0, 2),
        }))
    : [];
  const subtitles = Array.isArray(src.subtitles)
    ? normalizeCues(
        (src.subtitles as SubtitleCue[]).filter(
          (c) => c && typeof c.id === 'string' && typeof c.start === 'number' && typeof c.end === 'number' && typeof c.text === 'string',
        ),
      )
    : [];

  // …组装并返回 Project（schema/name/settings/assets/tracks/clips/subtitles/时间戳）
}
```

### 项目存储：`StudioStore`

`saveProject` 先清洗项目，再通过 `saveChain` 把并发保存串行化；写入 `project.json.tmp` 后 `rename`，保证磁盘上的文件始终是完整 JSON。`init()` 读取失败时会把坏文件备份为 `project.broken-*.json` 并重置。实现见 [`src/store.ts`](src/store.ts)。

```ts
async saveProject(raw: unknown): Promise<{ savedAt: number }> {
  const project = sanitizeProject(raw);
  project.createdAt = this.project.createdAt;
  project.updatedAt = Date.now();
  this.project = project;
  this.refreshRegistry();
  const snapshot = JSON.stringify(project, null, 2);
  const file = this.projectFile;
  const tmp = `${file}.tmp`;
  const task = this.saveChain.then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(tmp, snapshot, 'utf8');
    await fs.rename(tmp, file);
  });
  this.saveChain = task.catch(() => undefined);
  await task;
  return { savedAt: project.updatedAt };
}
```

### 本地媒体协议：`handleMediaRequest`

`yj-media://asset/<id>` 和 `yj-media://thumb/<id>` 只按素材 id 查表，不接受客户端直接传路径；文件通过 `createReadStream` 按 HTTP Range 返回，浏览器的视频、音频元素因此可以正常拖动进度。实现见 [`src/protocol.ts`](src/protocol.ts)。

```ts
export async function handleMediaRequest(store: StudioStore | null, request: Request): Promise<Response> {
  if (!store) return new Response('Not ready', { status: 503, headers: COMMON_HEADERS });
  const url = new URL(request.url);
  const kind = url.hostname; // asset | thumb
  const rawId = url.pathname.split('/').filter(Boolean)[0];
  if (!rawId || (kind !== 'asset' && kind !== 'thumb')) {
    return new Response('Not found', { status: 404, headers: COMMON_HEADERS });
  }
  const id = decodeURIComponent(rawId);
  const asset = store.findAsset(id);
  if (!asset) return new Response('Not found', { status: 404, headers: COMMON_HEADERS });

  let filePath: string;
  let ext: string;
  if (kind === 'thumb') {
    filePath = store.getThumbPath(id);
    ext = 'jpg';
  } else {
    filePath = asset.path;
    ext = asset.ext;
  }
  // …stat 文件、组装 Content-Type / Accept-Ranges / Cache-Control 等响应头…

  const range = parseByteRange(request.headers.get('range'), size);
  if (range === 'invalid') {
    return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` } });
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
  // …无 Range 时返回 200 与完整文件流…
}
```

### 渲染进程桥接：`preload.ts`

主进程能力只通过 `contextBridge` 暴露为 `window.yingjian`：请求/响应走 `ipcRenderer.invoke`，导入、转写、导出进度和关闭请求走 `subscribe`。渲染层不需要也不允许直接接触 `ipcRenderer` 或 Node 模块。实现见 [`src/preload.ts`](src/preload.ts)。

```ts
function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: YingjianApi = {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  saveProject: (project: Project) => ipcRenderer.invoke('project:save', project),
  transcribe: (request: AsrRequest) => ipcRenderer.invoke('asr:transcribe', request),
  exportVideo: (request: ExportRequest, outputPath: string) => ipcRenderer.invoke('export:video', request, outputPath),
  onImportProgress: (callback) => subscribe<ImportProgress>('import:progress', callback),
  onAsrProgress: (callback) => subscribe<AsrProgress>('asr:progress', callback),
  onCloseRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('window:close-requested', listener);
    return () => ipcRenderer.removeListener('window:close-requested', listener);
  },
  // …其余 IPC 方法…
};

contextBridge.exposeInMainWorld('yingjian', api);
```

## 本地命令

```powershell
# 在仓库根目录执行
npm run typecheck --workspace @yingjian/platform
npm test --workspace @yingjian/platform
```

构建由成员 D 的 `@yingjian/app` 统一打包；本包不直接产出 Electron 运行时文件。

## 边界与协作要求

- 不引入 FFmpeg / Whisper 的具体执行逻辑（分别属于成员 D / 成员 C）。
- 不引入 React 或任何渲染层组件（成员 B）。
- 修改项目 schema 或 `YingjianApi` 时，必须同步更新 `docs` 与另外三个包的调用点，并跑根目录集成验收。
- 单测覆盖：默认项目独立性、数据清洗、字幕去重叠、时长计算、轨道过滤、时间码格式。
