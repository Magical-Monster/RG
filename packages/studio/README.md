# 成员 B · 播放器与剪辑界面

包名：`@yingjian/studio`（目录 `packages/studio`）

负责整个 React 渲染层：**编辑器状态与撤销历史、播放器实时合成、素材库、时间线、属性检查器、字幕编辑面板、ASR/导出对话框和样式**。它是唯一允许依赖浏览器 API 的包。

## 代码归属

| 位置 | 内容 |
| --- | --- |
| `src/App.tsx`、`src/main.tsx`、`src/index.html` | 应用壳、快捷键、拖入导入、关闭确认监听、启动/错误界面 |
| `src/store.ts` | Zustand 编辑状态、动作与历史（分割/合并/移动/修剪/字幕/导入示例等） |
| `src/timelineOps.ts` | 片段排布、自由区间、吸附时间、cue 邻居、轨道排序 |
| `src/api.ts` | `window.yingjian` 访问与 `yj-media://` URL 构造 |
| `src/components/PreviewStage.tsx`、`Transport.tsx` | 时间线播放、画面/字幕叠加、主时钟与音视频同步 |
| `src/components/Timeline.tsx` | 标尺、轨道、片段/字幕块、拖动/修剪/吸附、缩放 |
| `src/components/MediaPanel.tsx`、`TitleBar.tsx`、`Inspector.tsx`、`PropertiesPanel.tsx` | 素材库、标题栏、检查器 |
| `src/components/AsrModal.tsx`、`SubtitlesPanel.tsx` | 字幕 UI（ASR 对话框、字幕列表/编辑/样式、SRT/VTT 导入导出 UI） |
| `src/components/ExportModal.tsx` | 渲染设置、进度、取消、完成状态 |
| `src/components/CloseConfirmModal.tsx` | 关闭前未保存修改的三选一确认（保存并退出 / 不保存 / 取消） |
| `src/styles.css` | 全部界面样式与响应式布局 |
| `vite.config.mts` | Vite 构建配置；输出到仓库根目录 `dist/renderer` |
| `tests/timelineOps.test.ts` | 时间线排布/吸附/轨道逻辑单测 |

字幕**引擎**在 `@yingjian/captions`，本包只使用它的浏览器安全出口（`ASR_LANGUAGE_OPTIONS`、`parseSubtitleText`、`formatSrt`、`formatVtt` 等）；类型与时间线工具来自 `@yingjian/platform`。

## 对外依赖

- `@yingjian/platform`：类型、时间线/项目函数、默认项目与帧对齐工具。
- `@yingjian/captions`：字幕文本工具与语言列表。
- 原生调用只能通过 `window.yingjian` API；不要在渲染层 import `node:*` / `electron`。

## 本地命令

```powershell
# 在仓库根目录执行
npm run typecheck --workspace @yingjian/studio
npm test --workspace @yingjian/studio
npm run build --workspace @yingjian/studio     # 输出 ../../dist/renderer
```

仓库根目录的 `npm run build:renderer` 会转调这里的构建。开发时仍然要经过“构建 → 重新打包 app.asar → 安装”才能在 Electron 里看到改动（当前运行时是已打包的 `YingjianCore.exe`，不支持传入开发目录）。

## 状态与交互契约

- `useEditorStore` 中 `project` 是唯一可持久化状态；`playhead/playing/zoom/snap` 等是 UI 状态（不写入项目文件）。
- 保存由 `saveCurrent` 显式执行（标题栏「保存」或 `Ctrl/⌘+S`）；`dirty` 表示是否有未保存修改，关闭窗口时主进程发送 `window:close-requested`，有脏状态就打开 `CloseConfirmModal`，无脏状态才直接调用 `confirmClose`。
- 连续拖拽/滑杆通过 `beginGesture → previewEdit → endGesture` 合并成一次撤销；一次性操作使用 `editProject`；提交和预览编辑都会把状态标记为 `dirty/unsaved`。
- 打开项目时如果 0 秒处没有画面但有画面片段，`init` 会自动定位到第一个画面片段；播放器在空档显示说明和跳转按钮。视频元数据加载完成时会重新对齐暂停帧，避免重启后停在未加载的第 0 帧。
- 音频轨删除有两个入口：音轨头部的删除按钮会移除整条音轨及其片段；删除音频轨最后一个片段会自动移除空音轨。两者走撤销历史。
- 组件通过 `api.*` 调用成员 D 主进程的 IPC；通道/参数变更要同步 `packages/platform/src/types.ts` 的 `YingjianApi`。
- ASR 结果通过 `applySubtitles` 写入项目，自动选中第一条并切到字幕面板。
- 绝对不能在 UI 里自行生成/解析 `yj-media://` 的路径；只使用 `assetUrl(id)` / `thumbUrl(id)`。

## 验收重点

- 播放器的画面、视频原音与音频轨同步；时间码与项目 fps 一致。
- 拖拽/修剪/分割/复制/删除/变速/音量/画面适配可用且可撤销。
- 删除音轨、删除最后一个音频片段自动移除空轨、撤销恢复均正确。
- 有未保存修改关闭时弹出三选一确认；保存落盘、不保存回退、取消留驻；保存后关闭不再提示。
- 重启含前导空档的项目后，预览显示首个画面而不是全黑；空档处有明确提示与跳转按钮。
- 字幕文字、时间、重叠校验、SRT/VTT 导入导出与自动选中行为正确。
- 1120×720 与当前默认窗口尺寸下无横向溢出；面板可滚动。
- 字幕/导出对话框在渲染/识别期间禁止关闭、取消后状态可恢复。
