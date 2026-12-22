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
