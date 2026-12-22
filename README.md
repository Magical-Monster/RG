# 映间剪辑台 · Yingjian Studio

一个本地优先的视频播放器 / 时间线剪辑器，沿用现有「映间」项目的 Electron 运行时、品牌与示例片库。

它参考 Remotion Studio 的创作流程：先定义 **Composition**（画幅、帧率、背景、字幕样式），在时间线上排列片段，实时预览合成结果，最后执行一次「渲染」得到 MP4。与 Remotion 不同，本应用是可视化时间线编辑器，不要求在界面里编写 React/TSX 代码。

项目按**四人分工**拆成四个 npm workspace 包：`packages/platform`（A：平台与数据契约）、`packages/studio`（B：播放器与剪辑界面）、`packages/captions`（C：字幕与语音识别）、`packages/app`（D：媒体引擎、渲染与集成）。每个包都有独立的 README、类型检查和测试入口，详见 [TEAM.md](TEAM.md)。

![字幕生成后的剪辑台](docs/screenshots/04-subtitles.png)

## 功能

- **本地素材库**：导入视频、音频、图片或整个文件夹；自动读取时长/分辨率、生成缩略图与波形；支持点击添加、拖拽文件进窗口；内置 4 段视频、4 段音频、14 张漫画页与清晰的示例旁白。
- **实时预览播放器**：按时间线合成当前画面并同步播放所有音频；支持空格播放/暂停、逐帧步进、时间码显示、主音量/静音、字幕实时叠加。重新打开项目时会自动定位到首个画面片段，避免停留在片段前的空白黑场；播放头落在空档或片段结束后会显示“此刻没有画面”的提示与“跳到下一段画面”按钮。
- **基础剪辑**：
  - 主画面轨支持多个视频/图片片段、衔接与留白；
  - 拖拽移动片段，拖两端修剪，自动吸附播放头/其他片段边界；
  - 播放头处分割（`S`）、复制、删除、撤销/重做（120 步历史）；
  - 每个视频/音频片段支持 0.25×–4× 变速、0–100% 音量、静音；视频/图片支持“完整显示/填满画幅”；
  - 在播放头处精确设置片段入点/出点；
  - 最多 3 条音频轨，可混合视频原声、背景音乐与旁白；每条音轨右侧都有删除按钮，删除最后一个音频片段时也会自动移除留下的空音轨（均可撤销）。
- **自动字幕**：
  - 本地 Whisper（whisper.cpp + `ggml-small-q5_1` 模型），音频不离开本机；
  - 识别整条时间线（遵循当前剪切、变速、静音与混音）或仅当前选中片段（字幕自动偏移到片段时间线位置）；
  - 自动检测语言，或手动选择中文、英文、日文、韩文等 8 种语言/自动检测；
  - 中文结果统一转为简体中文（OpenCC 繁转简；自动检测到中文或手动选择中文均生效），英文、日文、韩文等保持原文；
  - 自动过滤 `(音乐)` 一类非语音段、按长度切分长句、规范中文标点；
  - 字幕轨可在时间线上拖动/修剪，右侧面板可逐条编辑文字与起止时间，带重叠校验；
  - 支持导入/导出 SRT、VTT；字幕字号、底部位置、底框透明度/颜色、文字颜色可调，并同步应用到导出烧录。
- **成片渲染**：
  - 本地 FFmpeg 渲染 H.264 + AAC MP4，三种质量档（veryfast/CRF 26、medium/CRF 21、slow/CRF 18）；
  - 支持烧录字幕（使用 ffmpeg drawtext + 中文字体）或不烧录；
  - 先渲染到应用本地临时目录，成功后才复制到用户选择的位置；取消或失败不会留下半成品，也不会破坏已有目标文件；
  - 进度事件、取消渲染、完成后播放成片/打开所在文件夹。
- **项目持久化与关闭保护**：显式保存（标题栏「保存」或 `Ctrl/⌘ + S`），原子写入；有未保存修改时关闭应用会弹出“保存并退出 / 不保存 / 取消”的确认框；损坏的项目文件会备份并重置，不阻塞启动。

![示例作品](docs/screenshots/02-sample-project.png)

## 快速开始

如果你是从 GitHub 克隆的仓库，请先补齐运行时文件（Electron 运行时、FFmpeg/FFprobe、Whisper 模型因体积过大不随 Git 分发）：

| Release 附件 | 放置路径 |
| --- | --- |
| `YingjianCore.exe` | 仓库根目录 `YingjianCore.exe` |
| `ffmpeg.exe` | `vendor/bin/ffmpeg.exe` |
| `ffprobe.exe` | `vendor/bin/ffprobe.exe` |
| `ggml-small-q5_1.bin` | `vendor/whisper/models/ggml-small-q5_1.bin` |

下载地址：[Releases · v2.0.0](https://github.com/Magical-Monster/RG/releases/tag/v2.0.0)；校验值与来源见 Release 说明和 [vendor/README.md](vendor/README.md)。这些文件已加入 `.gitignore`，不会被再次提交。

文件就绪后（仓库中已包含最新 `resources/app.asar`），即可运行：

1. 双击 **`Start Yingjian Studio.bat`**（推荐；会清除当前环境中的 `ELECTRON_RUN_AS_NODE` 后启动 `YingjianCore.exe`）。
2. 或双击 **`Yingjian.exe`**。
3. 或在项目根目录执行：

   ```powershell
   npm start
   ```

首次打开是干净的空项目。点击预览区域的「载入示例作品」，会导入示例素材并自动生成一个 16 秒作品：

- 画面：`雾中来信` 视频（16 秒，原声静音）
- 声音：`示例旁白`（15.54 秒，本机 TTS 生成的中文旁白）
- 点击右上角「自动字幕」→ 识别语言选择「中文（普通话）」→「生成字幕」，即可得到 3 条准确分句的字幕。

也可以点击素材卡片自行添加素材；添加音频时，如果当前播放头的音频轨已被占用，会自动新建音频轨（最多 3 条）。

> 环境变量提示：本会话环境默认带有 `ELECTRON_RUN_AS_NODE=1`，它会让 Electron 以 Node 模式启动并立即退出。`Start Yingjian Studio.bat`、`npm start` 和 `scripts/restart.ps1` 都会清除它；如果手动启动 `YingjianCore.exe`，请先清空该变量。

## 界面截图

| 空白项目 | 自动字幕对话框 |
| --- | --- |
| ![空白项目](docs/screenshots/01-empty.png) | ![自动字幕](docs/screenshots/03-asr-modal.png) |
| 字幕生成与编辑 | 时间线分割与片段属性 |
| ![字幕](docs/screenshots/04-subtitles.png) | ![剪辑](docs/screenshots/07-editing.png) |
| 导出设置 | 渲染完成 |
| ![导出](docs/screenshots/05-export-settings.png) | ![完成](docs/screenshots/06-export-done.png) |
| 关闭前保存确认 | 首个画面自动定位与音轨删除 |
| ![保存确认](docs/screenshots/09-save-prompt.png) | ![自动定位](docs/screenshots/10-offset-preview.png) |

更小窗口（1120×720）下的自适应布局见 [08-compact.png](docs/screenshots/08-compact.png)。

## 操作提示

### 时间线

- 点击/拖动标尺或轨道空白处移动播放头；播放时时间线会自动滚动跟随。
- 点击片段选中并打开「属性」；点击字幕块或字幕行选中并打开「字幕」。
- 拖动片段主体移动；选中后拖动左右两端的橙色把手修剪。
- 「吸附」开启时，会吸附到播放头、其他片段边缘和 0 秒；修剪同样生效。
- 「适合」把时间线缩放到当前视口宽度；Ctrl/⌘ + 滚轮不会缩放时间线（请使用右侧缩放滑块）。
- 增加图片片段默认 5 秒；增加视频/音频片段默认完整素材长度。
- 音量、速度、静音和画面适配属于片段属性；所有修改都会实时反映在预览与导出中。

### 自动字幕

- 「整条时间线」使用最终混音来识别：被静音或音量为 0 的片段会被跳过，因此可以用这个方式只识别真正能听到的人声。
- 「仅当前选中的片段」只提取该片段的音频；如果该片段在时间线上的起点大于 0，生成的字幕会自动加上相同的偏移。
- 中文内容建议明确选择「中文（普通话）」，这样会带上简体中文/中文标点的提示词，分句和标点通常比自动检测更稳定。
- 识别结果会替换已有字幕（可 Ctrl+Z 撤销）。没有检测到清晰人声时会给出明确错误，而不是生成空字幕。
- 默认模型是 `ggml-small-q5_1.bin`；可以用环境变量 `YINGJIAN_WHISPER_MODEL` 指向其他 GGML 模型（例如 `ggml-base.bin` 或 `ggml-small.bin`）。
- 示例素材中的音乐/环境音没有清晰人声，不会生成有用的字幕；请使用「示例旁白」或自己的说话录音来体验。

### 字幕编辑

- 在「字幕」面板里点击任意一条字幕会同时定位播放头并打开编辑框。
- 修改文字会立即更新预览；失焦时提交为一次撤销记录。
- 修改开始/结束时间按字段分别提交；与另一条字幕重叠时会被拒绝并恢复原值。
- 导入 SRT/VTT 会替换当前字幕（会先确认），可撤销。解析支持 UTF-8、UTF-16、GB18030 文本。
- 导出支持 SRT 与 VTT，默认文件名取当前作品名。

### 渲染 MP4

- 输出始终是 30/24/60 fps 等项目设置与所选质量对应的 H.264/AAC MP4。
- 画幅由「属性 → 作品设置」决定；片段在输出中默认等比完整显示，可以在片段属性中改成“填满画幅”。
- 字幕烧录样式使用「字幕 → 字幕样式」；字体使用系统自带的微软雅黑（逐帧 drawtext）；
- 渲染过程中可以取消；取消后目标路径不会出现半成品文件。
- 还没有画面片段时也能导出——会以作品背景色为底，保留音频与字幕。

### 字幕样式与预览一致性

预览中的字幕采用与导出相同的布局参数：字号、底部距离以 1080 为基准，随项目高度等比缩放；导出时用 `fontSize × 项目高度 / 1080` 和 `bottom × 项目高度 / 1080` 计算像素值。文字换行在预览中由 CSS 自动处理，在导出时由等价贪心换行算法处理（中英文混排时可能有一两个字的差异）。

## 快捷键

| 按键 | 行为 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 当前帧率下逐帧后退 / 前进 |
| `Shift + ←` / `Shift + →` | 后退 / 前进 1 秒 |
| `Home` / `End` | 跳到开头 / 结尾 |
| `S` | 在播放头处分割（以选中片段优先） |
| `Delete` / `Backspace` | 删除选中的片段或字幕 |
| `Ctrl/⌘ + Z` | 撤销 |
| `Ctrl/⌘ + Shift + Z` 或 `Ctrl + Y` | 重做 |
| `Ctrl/⌘ + S` | 保存项目 |
| `M` | 预览静音切换 |
| `Esc` | 取消选择 / 关闭当前对话框（渲染中除外） |

在输入框、文本域和下拉框中，以上单键快捷键不会劫持原生编辑行为。

## 项目数据与文件位置

- 应用数据目录：`%APPDATA%\映间\studio`（Windows 当前用户）。可用环境变量 `YINGJIAN_USER_DATA` 覆盖（需要指向工作区内的目录才允许被测试脚本清理）。
  - `project.json`：项目、素材元数据、轨道、片段、字幕。
  - `thumbs/`：视频/图片缩略图缓存。
  - `temp/`：预留的应用数据临时目录。
- 保存：编辑后标题栏显示“未保存”，点击「保存」或按 `Ctrl/⌘ + S` 写入 `project.json`；有未保存修改时关闭应用会先询问是否保存。
- 内部渲染/识别临时文件：应用根目录 `.studio-tmp/`，按任务创建子目录，结束后清理。这一策略避免了某些受限环境下 FFmpeg 无法写入系统 `TEMP` 的问题。
- 项目通过**绝对路径**引用素材文件；移动或删除原始素材后，需要重新导入。
- 生成的成片在用户选择的位置；示例验收成片见 [docs/demo/yingjian-demo.mp4](docs/demo/yingjian-demo.mp4)。

## 从源码构建 / 开发

源码结构：

```text
packages/
  platform/  @yingjian/platform  （成员 A：平台基础与数据契约）
    src/ types.ts, timeline.ts, store.ts, media-types.ts, protocol.ts, preload.ts, index.ts, node.ts
    tests/timeline.test.ts
  captions/  @yingjian/captions  （成员 C：字幕与语音识别）
    src/ subtitle-text.ts, simplify.ts, finalize.ts, asr.ts, languages.ts, index.ts, node.ts
    tests/subtitles.test.ts
  studio/    @yingjian/studio    （成员 B：播放器与剪辑界面）
    src/ App.tsx, store.ts, timelineOps.ts, components/, styles.css, main.tsx, index.html
    vite.config.mts
    tests/timelineOps.test.ts
  app/       @yingjian/app       （成员 D：媒体引擎、渲染与集成）
    src/ main.ts, media.ts
    scripts/ build-main.mjs, package-app.mjs, install-app.mjs

dist/                        仓库根构建产物（不提交）
build/                       asar 暂存与输出
resources/                   demo-library、安装后的 app.asar、原应用备份
scripts/                     launch.ps1、restart.ps1（测试用重启脚本）
vendor/                      whisper.cpp 运行库；FFmpeg 与 Whisper 模型按 Release 说明获取
docs/                        截图、示例成片、项目快照
TEAM.md                      四人职责、依赖边界、分支与合并流程
```

每个成员都可以独立执行自己包的命令：

```powershell
npm run typecheck --workspace @yingjian/<包名>
npm test --workspace @yingjian/<包名>         # 当前 A/B/C 包有单元测试
npm run build --workspace @yingjian/studio    # 成员 B
npm run build:main --workspace @yingjian/app  # 成员 D
```

根目录常用命令：

```powershell
npm run typecheck       # 四个 workspace 包类型检查
npm test                # 所有带 test 脚本的工作区包（当前 27 项）
npm run build           # studio 渲染层 + app 主进程/preload
npm run package         # 生成 build/yingjian-studio.asar
npm run install-app     # 关闭应用后，替换 resources/app.asar（首次会备份原件）
npm start               # 启动已安装的 app.asar
npm run dev             # build → package → install-app → start
```

注意：

- `npm run dev` / `npm run package` 不会自动关闭正在运行的应用；请先退出，否则安装步骤会提示 `resources/app.asar` 被占用。
- 现有 `YingjianCore.exe` 是已经打包好的 Electron，加载参数传入的开发目录会被忽略；因此本项目的迭代流程是“构建 → 重新打包 app.asar → 安装 → 启动”，不是 Vite HMR。
- 重新安装依赖时，可以跳过 Electron 的二进制下载（本应用使用现有运行时）：

  ```powershell
  $env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
  npm install
  ```

- 原始应用备份位于 `resources/app.asar.yingjian-original`。要回退到原「映间」播放器：退出应用，把该备份复制回 `resources/app.asar` 即可。
- 某些安全策略会限制 FFmpeg 子进程写入用户目录/系统临时目录。本应用已经处理了这一点：所有 FFmpeg 中间输出写入 `.studio-tmp/`，最终文件由应用进程复制到目标位置，因此即使在受限环境中也能工作。

## 自动化测试与验收

单元测试共 **27 项**，由各包的测试脚本分别执行：

- `@yingjian/platform`（8 项）：默认项目独立性、数据清洗、字幕去重叠与时长上界、项目时长、轨道过滤、cue 活跃判断、时间码。
- `@yingjian/captions`（12 项）：SRT/VTT 解析与序列化、中文标点规范化、长句切分、文本换行、OpenCC 繁转简、按语言决定是否转换、`finalizeAsrSrt` 对自动检测中文/日文/无检测语言/片段偏移的处理。
- `@yingjian/studio`（7 项）：片段排布、自由区间、吸附、cue 邻居、轨道排序。

```powershell
npm test                    # 根目录执行时遍历所有 workspace 包的 test 脚本
npm test --workspace @yingjian/captions   # 只跑某个包
```

在真实 Electron 进程中做过的验收（通过 remote debugging + Playwright，隔离的 `YINGJIAN_USER_DATA`）：

- 空白首启 → 导入 22 个示例素材 → 生成示例作品（1 个视频 + 1 个旁白音轨）。
- 重构后重新验收自动字幕：
  - **自动检测模式**（~6.9 秒）：生成的 3 条字幕全部为简体中文，例如 `欢迎来到本地剪辑台，把喜欢的画面留在本地，`、`剪成自己的故事。`、`这里支持时间线剪辑，也可以为声音自动添加字幕。`
  - **中文（普通话）模式**（~4.0 秒）：生成 3 条简体字幕：`欢迎来到本地剪辑台。`、`把喜欢的画面留在本地，剪成自己的故事。`、`这里支持时间线剪辑，也可以为声音自动添加字幕。`
  - 两次结果均不含常见繁体字（歡/這/裡/為/聲/動/輯/臺/時/線 等）；关闭重开后的导出成片与 [docs/demo/yingjian-demo.mp4](docs/demo/yingjian-demo.mp4) 一致。
- 播放/暂停：时间码推进、视频元素与旁白音频同时播放。
- 分割 → 撤销 → 重做 → 撤销；复制 → 删除；拖动移动 + 撤销；拖动修剪 + 撤销；2× 变速 + 撤销。
- 字幕文字修改与预览同步、时间编辑、重叠拒绝、工具栏撤销；SRT/VTT 导出；SRT 导入替换与撤销。
- 选中音频片段单独识别：生成字幕起点为 0:06.0，证明偏移正确。
- 导出 1920×1080/30fps/16s、带烧录字幕的 MP4，抽帧确认字幕存在。
- 复杂时间线导出：两段修剪视频 + 1.5× 变速 + 图片填满画幅 + 多条留白 + 两路背景音乐/旁白（含片段音量）+ 跨画面/图片字幕 + 字幕尾部延展，输出精确 13.000 秒。
- 取消高质量导出：返回 `{canceled:true}` 且目标文件不存在；随后正常导出成功。
- 两次重启后项目、字幕和素材依然保留。
- 本轮 bug 修复回归：
  - 音轨删除：点击音轨右侧删除按钮可移除整条音轨及其片段；删除某音轨最后一个音频片段时自动移除空音轨；Ctrl+Z 可恢复。
  - 保存流程：有未保存修改时点击关闭，弹出“保存并退出 / 不保存 / 取消”；取消留在应用，保存后项目落盘，不保存则保持上次磁盘版本。标题栏「保存」按钮与 Ctrl+S 可立即保存，保存后关闭不再提示。
  - 画面定位：打开视频片段从 0.267s 开始、含 5 条字幕的重启项目时，播放头自动定位到 00:00:00:08，预览显示视频画面；按 Home 回到空白区时显示“此刻没有画面”和“跳到下一段画面”按钮。
  - 整体回归：加载示例作品 → 中文 ASR 生成 3 条简体字幕 → 手工保存 → 导出带字幕 MP4，全部成功；随后干净关闭不再弹出确认。

为自动化测试保留的、只在 `YINGJIAN_E2E=1` 时生效的环境钩子（正常使用不受影响）：

- `YINGJIAN_E2E_EXPORT_PATH`：跳过保存对话框，直接返回该 MP4 路径；
- `YINGJIAN_E2E_SUBTITLE_DIR`：把 SRT/VTT 导出到该目录；
- `YINGJIAN_E2E_SUBTITLE_IMPORT`：让导入字幕对话框直接读取该文件。

## 已知限制

- 画面只有一条主视频轨；最多 3 条音频轨；只有一条字幕轨。
- 尚不支持画中画/叠加视频轨、文字贴纸、转场特效、关键帧动画、蒙版/调色、音频降噪或录音。
- 视频变速同时改变音频音高以外的速度（预览使用 `playbackRate`，导出使用 `atempo`），极短片段和高倍速下可能有轻微音画误差。
- 自动字幕依赖本地 Whisper 模型，同音/近音词、专有名词和人名需要人工校对；音乐较多的音频可能只得到少量/错误字幕。
- 导出仅支持 H.264/AAC MP4，不提供 GIF/纯音频/ProRes 等其他格式。
- 界面只有深色主题；不支持账号、云同步或跨设备协作。
- 当前采用显式保存：关闭时选择“不保存”或直接强制结束进程，未保存的修改不会恢复；请使用标题栏「保存」或 `Ctrl/⌘ + S` 及时保存。
- 原有「映间」播放器的漫画阅读、收藏/历史等专属页面没有重做进新界面，但原应用已完整备份在 `resources/app.asar.yingjian-original`，且新的素材库/播放器保留了视频、音频、图片的本地播放与导入能力。

## 许可与第三方组件

- 项目源码：MIT（`package.json` 中声明）。
- FFmpeg/FFprobe：GPL v3 构建（含 libx264/libx265 等），来源和校验值见 [vendor/README.md](vendor/README.md)。
- whisper.cpp：MIT。
- Whisper 权重（`ggml-small-q5_1.bin`）：MIT。
- opencc-js（繁转简）：MIT AND Apache-2.0。
- Electron 运行时：沿用当前项目已有的 `YingjianCore.exe`（Electron 45.8.2），未打包新的 Electron 二进制。

示例成片：[docs/demo/yingjian-demo.mp4](docs/demo/yingjian-demo.mp4)（H.264 + AAC，1920×1080，30 fps，16 秒，带烧录字幕）。

示例项目快照：[docs/demo/demo-project.json](docs/demo/demo-project.json)。
