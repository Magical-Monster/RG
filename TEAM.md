# 映间剪辑台 · 四人分工说明

项目按**成员 A / B / C / D 四个独立 workspace 包**拆分。每个成员只需在自己的 `packages/<包>` 目录内工作，即可完成开发、类型检查和单元测试；根目录负责把四包组装成 Electron 应用。

成员 A/B/C/D 是暂用代号，可在各包 README、git 分支和 CODEOWNERS 中替换为真实姓名/GitHub 账号。

## 分工总览

| 成员 | 负责领域 | 包名 | 代码目录 | 主要交付 |
| --- | --- | --- | --- | --- |
| **A** | 平台基础与数据契约 | `@yingjian/platform` | `packages/platform` | 项目模型、时间线纯函数、数据清洗、持久化、`yj-media://` 协议、preload、`window.yingjian` 类型 |
| **B** | 播放器与剪辑界面 | `@yingjian/studio` | `packages/studio` | 全部 React 渲染层：播放器、时间线、素材库、检查器、字幕 UI、导出/识别对话框、撤销历史 |
| **C** | 字幕与语音识别 | `@yingjian/captions` | `packages/captions` | Whisper 调用、简体中文转换（OpenCC）、字幕解析/序列化、长句切分、文本换行、语言选项 |
| **D** | 媒体引擎、渲染与集成 | `@yingjian/app` | `packages/app` | FFmpeg 导入/导出、音频提取、Electron 主进程、IPC/窗口、构建、打包、安装脚本 |

每个包的职责、代码清单、公共出口与验收项见对应 README：

- [packages/platform/README.md](packages/platform/README.md)
- [packages/studio/README.md](packages/studio/README.md)
- [packages/captions/README.md](packages/captions/README.md)
- [packages/app/README.md](packages/app/README.md)

## 依赖方向

```text
             ┌──────────────────────┐
             │  @yingjian/platform  │  成员 A
             │  类型 / 时间线 / 存储  │
             └──────────┬───────────┘
                        │ 被依赖
          ┌─────────────┴─────────────┐
          ▼                           ▼
┌──────────────────┐        ┌────────────────────┐
│ @yingjian/captions │        │  @yingjian/studio  │  成员 B
│ 成员 C：字幕与 ASR  │◄───────│  播放器与剪辑界面    │
└──────────┬───────────┘        └──────────┬─────────┘
           └───────────────┬───────────────┘
                           ▼
                  ┌────────────────────┐
                  │    @yingjian/app   │ 成员 D
                  │ 媒体引擎 / 主进程 / 打包 │
                  └────────────────────┘
```

- `platform` **不依赖**其他包。它的包入口 `.` 必须保持浏览器安全（只含类型和时间线纯函数），Node/Electron 能力只能从 `. /node` 引入。
- `captions` 只依赖 `platform` 与 `opencc-js`；浏览器安全入口 `.` 不得引入 `node:child_process`。
- `studio` 依赖 `platform`（类型、时间线）与 `captions`（字幕文本工具）；不能直接引用 `app` 或 Node/Electron 模块，只通过 `window.yingjian` 调主进程。
- `app` 依赖 `platform/node` 与 `captions/node`，是唯一打包 Electron 主进程、调用 FFmpeg/Whisper 的地方。
- 任何跨包接口变化（`YingjianApi`、`Project` schema、`SpeechAudioExtractor`、导出格式、IPC 通道）都需要通知受影响成员并一起更新调用点。

## 各成员的日常命令

在仓库根目录执行（npm workspaces 会自动使用根目录工具链）：

```powershell
# 成员 A
npm run typecheck --workspace @yingjian/platform
npm test --workspace @yingjian/platform

# 成员 B
npm run typecheck --workspace @yingjian/studio
npm test --workspace @yingjian/studio
npm run build --workspace @yingjian/studio

# 成员 C
npm run typecheck --workspace @yingjian/captions
npm test --workspace @yingjian/captions

# 成员 D
npm run typecheck --workspace @yingjian/app
npm run build:main --workspace @yingjian/app
npm run package --workspace @yingjian/app
```

也可以进入自己的包目录后直接运行 `npm test`（npm 会沿目录向上找到根 `node_modules/.bin`）。

## 集成命令（主要由成员 D 执行，其他成员合并前也应跑）

```powershell
npm run typecheck       # 四个包全部类型检查
npm test                # 所有带 test 脚本的包
npm run build           # studio 渲染层 + app 主进程/preload
npm run package         # build/yingjian-studio.asar
npm run install-app     # 替换 resources/app.asar（会保留原始备份）
npm start               # 启动已安装应用
```

当前 `YingjianCore.exe` 是打包好的 Electron 运行时，**不会**加载命令行传入的开发目录。因此改完代码后必须重新执行“构建 → 打包 → 安装 → 启动”；Vite 的 HMR 不适用于当前交付方式。

## 建议的分支与合并流程

建议每个成员使用独立分支，目录仍保持在同一个 monorepo：

| 分支命名建议 | 成员 |
| --- | --- |
| `member-a/platform` | A |
| `member-b/studio` | B |
| `member-c/captions` | C |
| `member-d/app` | D |

工作流：

1. 从最新 `main` 建自己的分支；
2. 只修改自己包内的代码，跨包接口变更先沟通；
3. 在自己包内跑 `typecheck` + `test`（B/D 另跑 build）；
4. 提交 PR 到 `main`，集成前由 D 或合并人跑根目录全套验收；
5. 合并后再发布 `resources/app.asar` 和 Release 运行时资产。

## 当前简化字需求的分工链路

- **C（语音/字幕）**：`finalizeAsrSrt` 自动把中文结果用 OpenCC 转为简体，英文/日文等不转换。
- **C + D**：`AsrService` 读取 Whisper JSON 中的 `result.language`，再决定是否转换；D 负责 `MediaService` 实现音频提取接口。
- **B**：ASR 对话框显示“中文结果统一转换简体”的提示，并把结果写入字幕轨。
- **A**：保持 `SubtitleCue` 类型与 `sanitizeProject` 的数据清洗接口稳定。
- **D**：重新打包 app.asar，并完成自动检测/中文两种模式的集成验收。

## 本轮稳定性修复的分工链路

- **B（界面）**：音轨删除按钮与最后音频片段删除后的空轨清理、状态脏标记与关闭确认弹窗、首个画面自动定位和空档提示、媒体元数据加载后的暂停帧同步。
- **A（平台契约）**：`YingjianApi` 增加 `notifyUiReady` / `confirmClose` / `onCloseRequested`，preload 暴露对应桥接。
- **D（主进程）**：拦截窗口 `close` 事件，渲染层就绪后走保存确认；确认/放弃才真正关闭，覆盖标题栏关闭、Alt+F4 和系统关闭。
- **C（字幕）**：本轮无代码变更，参与回归（ASR 生成、保存、导出仍通过）。

## 验收门槛

任何成员合并前，至少满足：

- 自己包的 `npm run typecheck -w @yingjian/<包>` 和 `npm test -w @yingjian/<包>` 通过；
- 渲染层构建（B）或主进程构建（D）通过；
- 不引入越过包边界的 `../` 相对路径 import；
- 自动化测试件随 PR 更新；验收截图/成片仅本地留存，不进仓库；
- 最终集成：`npm run typecheck`、`npm test`、`npm run build`、重新打包安装，并实际启动验证 ASR（自动检测+中文）、字幕编辑、导出 MP4、关闭确认、音轨删除和含前导空档项目的重开预览。
