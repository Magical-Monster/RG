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

## 主要功能实现代码

下面按功能摘录本包关键实现，便于对照理解。代码块中的 `// …` 表示省略了与说明无关的部分，完整实现以链接到的源码文件为准。

### 编辑与撤销：`commitEdit` 与拖拽手势

所有会写入项目的修改都通过 `commitEdit` 生成新项目对象：旧 `project` 压入 `past`、清空 `future`，最多保留 120 步。拖拽/滑杆先用 `previewEdit` 实时改当前项目但不记历史，pointerup 时 `endGesture` 才压入一次历史。实现见 [`src/store.ts`](src/store.ts)。

```ts
const commitEdit = (mutator: (project: Project) => void, options?: EditOptions) => {
  const state = get();
  const previous = state.project;
  const draft = cloneProject(previous);
  mutator(draft);
  draft.updatedAt = Date.now();
  const past = [...state.past, previous].slice(-MAX_HISTORY);
  // …根据 draft 修正 selection / playhead / playing / inspectorTab…
  set({
    project: draft,
    past,
    future: [],
    selection,
    playhead,
    seekVersion,
    playing,
    inspectorTab,
    dirty: true,
    saveStatus: 'unsaved',
  });
};

const previewEdit = (mutator: (project: Project) => void) => {
  const state = get();
  if (!state.ready) return;
  const draft = cloneProject(state.project);
  mutator(draft);
  draft.updatedAt = Date.now();
  const duration = getProjectDuration(draft);
  const playhead = Math.min(state.playhead, duration);
  const playing = duration <= 0.001 ? false : state.playing;
  set({ project: draft, playhead, playing, dirty: true, saveStatus: 'unsaved' });
};
```

```ts
beginGesture: () => {
  if (!get().gestureBase) set({ gestureBase: get().project });
},
endGesture: () => {
  const state = get();
  if (!state.gestureBase) return;
  if (state.project !== state.gestureBase) {
    set({
      past: [...state.past, state.gestureBase].slice(-MAX_HISTORY),
      future: [],
      gestureBase: null,
    });
  } else {
    set({ gestureBase: null });
  }
},
```

`Timeline.tsx` 的片段拖动就是按这个模式实现的：`beginGesture()` → 多次 `previewEdit(...)` 更新 `clip.start` → `finishGesture()` 里的 `endGesture()`。

### 播放头处分割：`splitAtPlayhead`

分割点先按项目 fps 对齐；左右两段的时长都必须不小于 50 ms。右段继承源片段的 `sourceStart` 并加上左段时长 × 速度，确保画面原声与视频仍然连续。实现见 [`src/store.ts`](src/store.ts)。

```ts
splitAtPlayhead: () => {
  const state = get();
  const fps = state.project.settings.fps;
  const t = roundToFrame(state.playhead, fps);
  const candidates = state.project.clips.filter(
    (clip) => t > clip.start + MIN_CLIP_DURATION && t < clip.start + clip.duration - MIN_CLIP_DURATION,
  );
  if (candidates.length === 0) return false;
  const selectedCandidate = state.selection?.type === 'clip'
    ? candidates.find((clip) => clip.id === state.selection?.id)
    : undefined;
  // …按轨道顺序排序候选，优先使用选中的片段…
  const clip = selectedCandidate ?? candidates[0];
  const rightId = makeId('clip');
  let rightSelected = false;
  commitEdit((draft) => {
    const index = draft.clips.findIndex((item) => item.id === clip.id);
    if (index < 0) return;
    const leftDuration = roundToFrame(t - clip.start, fps);
    const rightDuration = roundToFrame(clip.duration - leftDuration, fps);
    if (leftDuration < MIN_CLIP_DURATION || rightDuration < MIN_CLIP_DURATION) return;
    const right = {
      ...clip,
      id: rightId,
      start: t,
      duration: rightDuration,
      sourceStart: clip.sourceStart + leftDuration * clip.speed,
    };
    const left = { ...clip, duration: leftDuration };
    draft.clips.splice(index, 1, left, right);
    rightSelected = true;
  }, { selection: { type: 'clip', id: rightId }, pause: true, inspectorTab: 'properties' });
  return rightSelected;
},
```

### 字幕时间编辑：重叠校验

修改开始/结束时间前先校验合法性和与其他 cue 的重叠；通过后仍通过 `commitEdit` 写入，所以可以 Ctrl+Z 撤销。实现见 [`src/store.ts`](src/store.ts)。

```ts
setCueTiming: (cueId, start, end) => {
  const state = get();
  const cue = state.project.subtitles.find((item) => item.id === cueId);
  if (!cue) return { ok: false, message: '字幕不存在' };
  const s = roundTime(Math.max(0, Number(start)));
  const e = roundTime(Number(end));
  if (!Number.isFinite(s) || !Number.isFinite(e)) return { ok: false, message: '请输入有效的字幕时间' };
  // …时间未变化时直接返回；结束时间过早时报错…
  if (e - s < 0.05) return { ok: false, message: '结束时间必须晚于开始时间' };
  const conflicts = state.project.subtitles.some(
    (other) => other.id !== cueId && s < other.end - 1e-4 && e > other.start + 1e-4,
  );
  if (conflicts) return { ok: false, message: '该时间范围与另一条字幕重叠' };
  commitEdit((draft) => {
    const target = draft.subtitles.find((item) => item.id === cueId);
    if (!target) return;
    target.start = s;
    target.end = e;
    draft.subtitles.sort((a, b) => a.start - b.start || a.end - b.end);
  });
  return { ok: true };
},
```

### 播放时钟与音画同步

播放器没有把每个媒体元素的 `timeupdate` 当作主时钟，而是由 `requestAnimationFrame` 推进 `playhead`；每次 `playhead` 变化时，所有视频/音频元素计算自己的源时间、播放速率、音量并跟上主时钟。实现见 [`src/components/PreviewStage.tsx`](src/components/PreviewStage.tsx)。

```ts
function usePlaybackDriver(): void {
  const playing = useEditorStore((state) => state.playing);

  useEffect(() => {
    if (!playing) return;
    const store = useEditorStore;
    let anchorTime = store.getState().playhead;
    let anchorPerf = performance.now();
    let raf = 0;
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.seekVersion !== previous.seekVersion) {
        anchorTime = state.playhead;
        anchorPerf = performance.now();
      }
    });
    const tick = (now: number) => {
      const state = store.getState();
      if (!state.playing) return;
      const duration = getProjectDuration(state.project);
      if (duration <= 0.02) {
        state.setPlaying(false);
        return;
      }
      const time = anchorTime + (now - anchorPerf) / 1000;
      if (time >= duration) {
        state.seekTo(duration);
        state.setPlaying(false);
        return;
      }
      state.setPlayheadPlayback(time);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
    };
  }, [playing]);
}

function clipSourceTime(clip: Clip, asset: MediaAsset, playhead: number): number {
  const relative = Math.max(0, playhead - clip.start);
  const maxSource = Math.max(0, asset.duration - 0.02);
  return Math.max(0, Math.min(maxSource, clip.sourceStart + relative * clip.speed));
}
```

```ts
// visualsWithAssets.forEach(...) 中每个视频元素：
const sourceTime = clipSourceTime(clip, asset, playhead);
element.playbackRate = Math.min(4, Math.max(0.25, clip.speed));
element.volume = Math.min(1, Math.max(0, masterVolume * clip.volume));
element.muted = Boolean(clip.muted || masterMuted || track?.muted);
if (!active) {
  if (!element.paused) element.pause();
  continue;
}
// 暂停时对齐 currentTime；播放时按需 play()，偏差超过 0.18s 时再次纠正
```

### 关闭前保存确认

主进程拦截窗口关闭后发送 `window:close-requested`；`App.tsx` 订阅它：无脏状态直接 `confirmClose()`，有未保存修改则打开 `CloseConfirmModal`，由用户选择保存并退出、不保存或取消。实现见 [`src/App.tsx`](src/App.tsx) 与 [`src/components/CloseConfirmModal.tsx`](src/components/CloseConfirmModal.tsx)。

```ts
const unsubscribeClose = api.onCloseRequested(() => {
  const state = useEditorStore.getState();
  if (state.closePromptOpen) return;
  if (!state.ready || !state.dirty) {
    void api.confirmClose();
    return;
  }
  state.pause();
  state.setClosePromptOpen(true);
});
```

```ts
const saveAndClose = async () => {
  setSaving(true);
  setError('');
  const ok = await saveCurrent({ silent: true });
  if (!ok) {
    setSaving(false);
    setError('保存失败，请检查本地项目数据目录是否可写，然后重试。');
    return;
  }
  setClosePromptOpen(false);
  try {
    await api.confirmClose();
  } catch (caught) {
    setSaving(false);
    setClosePromptOpen(true);
    setError(errorMessage(caught));
  }
};
```

## 验收重点

- 播放器的画面、视频原音与音频轨同步；时间码与项目 fps 一致。
- 拖拽/修剪/分割/复制/删除/变速/音量/画面适配可用且可撤销。
- 删除音轨、删除最后一个音频片段自动移除空轨、撤销恢复均正确。
- 有未保存修改关闭时弹出三选一确认；保存落盘、不保存回退、取消留驻；保存后关闭不再提示。
- 重启含前导空档的项目后，预览显示首个画面而不是全黑；空档处有明确提示与跳转按钮。
- 字幕文字、时间、重叠校验、SRT/VTT 导入导出与自动选中行为正确。
- 1120×720 与当前默认窗口尺寸下无横向溢出；面板可滚动。
- 字幕/导出对话框在渲染/识别期间禁止关闭、取消后状态可恢复。
