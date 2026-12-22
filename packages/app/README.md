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
