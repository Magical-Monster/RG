# 成员 C · 字幕与语音识别

包名：`@yingjian/captions`（目录 `packages/captions`）

负责**本地 Whisper 调用、中文简体化、字幕文本工具（解析/序列化/换行/分句）、语言选项和字幕后处理**。它不依赖渲染层，也不直接调用 FFmpeg。

## 代码归属

| 文件 | 职责 |
| --- | --- |
| `src/subtitle-text.ts` | SRT/VTT 解析与序列化、文本包裹、长句切分、`polishAsrText`、非语音段过滤 |
| `src/simplify.ts` | `opencc-js` 繁转简；`shouldSimplifyChinese` 决定是否转换 |
| `src/finalize.ts` | `finalizeAsrSrt`：解析 → 标点规范化 → 简繁转换 → 非语音过滤 → 偏移 → 长句切分 → 去重叠 |
| `src/asr.ts` | `AsrService`：提取器接口、whisper.cpp 参数与进度、JSON 语言识别、超时/错误 |
| `src/languages.ts` | 语言下拉选项（自动、中文、英文、日文、韩文等） |
| `src/index.ts` | **浏览器安全出口**：语言选项 + 字幕文本工具（给渲染层用，不包含 Node ASR） |
| `src/node.ts` | **Node 出口**：`AsrService` + `finalizeAsrSrt` + `simplify` 等完整能力 |

## 简体中文规则

用户要求自动生成的中文字幕统一为简体。实现分三层：

1. **识别语言**：运行 Whisper 时同时输出 `-oj` JSON，读取 `result.language`；自动检测模式以此为准，而不是靠输出字形猜测。
2. **是否需要转换**：只有中文输出才转——请求语言为 `zh`，或自动检测结果为 `zh*` / `yue`。英文、日文、韩文保持原文。自动模式拿不到检测语言时，仅在文本包含汉字且不含假名/韩文时保守转换。
3. **转换**：使用 `opencc-js` 的 `{ from: 't', to: 'cn' }`，并在转换后继续做中文标点和空格规范化。`finalizeAsrSrt` 是纯函数，可单独测试 Traditional SRT 输入。

Whisper 的 `--prompt` 在显式选择中文时仍然生效，但不再承担“保证简体”的唯一职责；即使自动模式或模型输出繁体，也会经过 OpenCC 归一。

## 主要功能实现代码

下面按功能摘录本包核心实现，便于对照理解。代码块中的 `// …` 表示省略了与说明无关的部分，完整实现以链接到的源码文件为准。

### 一次转写的完整链路：`AsrService.transcribe`

主进程注入的 `SpeechAudioExtractor` 负责把时间线混成 WAV；字幕包负责调用本地 Whisper，再把原始 SRT 交给 `finalizeAsrSrt` 清洗。失败时整个任务目录都会被清理。实现见 [`src/asr.ts`](src/asr.ts)。

```ts
const workDir = await this.extractor.createTaskDir('asr-');
const wavPath = path.join(workDir, 'speech.wav');
const outPrefix = path.join(workDir, 'transcript');
try {
  onProgress?.({ stage: 'prepare', percent: 3, message: '正在按当前时间线准备音频…' });
  const extracted = await this.extractor.extractSpeechAudio(project, mode, request.clipId, wavPath, workDir);
  const stat = await fs.stat(wavPath).catch(() => null);
  if (!stat || stat.size < 1000) throw new Error('提取到的音频为空，无法进行语音识别。');
  // …
  const { srt, detectedLanguage } = await this.runWhisper(
    wavPath,
    outPrefix,
    requestedLanguage,
    workDir,
    onProgress,
  );
  const maxEnd = mode === 'clip'
    ? extracted.offset + extracted.duration
    : Math.max(duration, extracted.offset + extracted.duration);
  const finalized = finalizeAsrSrt({
    srt,
    requestedLanguage,
    detectedLanguage,
    offset: extracted.offset,
    maxEnd,
  });
  if (finalized.cues.length === 0) {
    throw new Error('没有识别到清晰的语音内容。内置示例素材多为配乐，请尝试添加人声或“示例旁白”。');
  }
  // …
  return {
    cues: finalized.cues,
    language: finalized.language,
    source: mode,
    cueCount: finalized.cues.length,
  };
} finally {
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
}
```

### 调用本地 whisper.cpp：`AsrService.runWhisper`

识别完全在本机执行。`-osrt -oj` 同时生成带时间戳的字幕和用于判断语言的 JSON；stdout/stderr 中的 `progress=xx%` 会被换算成 18%–90% 的界面进度，进程超过 30 分钟未结束会被强制终止。实现见 [`src/asr.ts`](src/asr.ts)。

```ts
const threads = Math.max(2, Math.min(8, os.cpus().length - 1 || 4));
const args = [
  '-m', this.modelPath,
  '-f', wavPath,
  '-l', language || 'auto',
  '-osrt',
  '-oj',
  '-of', outPrefix,
  '-np',
  '-pp',
  '-t', String(threads),
];
if (language === 'zh') args.push('--prompt', ZH_PROMPT);

const child = spawn(this.cliPath, args, { cwd: workDir, windowsHide: true });
// …从 stdout/stderr 中解析进度（progress=xx% 或行尾 xx%），并处理超时与退出码：
// const simple = /progress\s*=\s*(\d{1,3})%/i.exec(line);
// const verbose = /(\d{1,3})%\s*$/i.exec(line.trim());
// 子进程退出后读取 `${outPrefix}.srt` 与 `${outPrefix}.json`；JSON 的 result.language 作为 detectedLanguage
```

### 字幕后处理管线：`finalizeAsrSrt`

解析、中文标点规范化、繁转简、过滤非语音段、片段偏移、长句切分、去重叠都在这个纯函数里按固定顺序完成，因此可以独立对 Traditional SRT 输入做单测。实现见 [`src/finalize.ts`](src/finalize.ts)。

```ts
export function finalizeAsrSrt(options: FinalizeAsrOptions): FinalizedAsr {
  const parsed = parseSubtitleText(options.srt).map((cue) => ({ ...cue, text: polishAsrText(cue.text) }));
  const sample = parsed.map((cue) => cue.text).join('\n');
  const simplify = shouldSimplifyChinese(options.requestedLanguage, options.detectedLanguage, sample);
  const normalized = parsed.map((cue) => ({
    ...cue,
    text: simplify ? toSimplifiedChinese(cue.text) : cue.text,
  }));
  const speechCues = stripNonSpeechCues(normalized);
  const shifted = speechCues.map((cue) => ({
    ...cue,
    start: roundTime(cue.start + options.offset),
    end: roundTime(cue.end + options.offset),
  }));
  const split = splitLongCues(shifted, options.maxUnits ?? 24);
  const cues = normalizeCues(split, options.maxEnd);
  const requested = (options.requestedLanguage || 'auto').toLowerCase();
  const effectiveLanguage = requested === 'auto' ? (options.detectedLanguage?.toLowerCase() || 'auto') : requested;
  return { cues, language: effectiveLanguage, simplified: simplify };
}
```

### 繁转简与语言判定：`simplify.ts`

显式选择中文、自动检测到 `zh*` / `yue` 时转成简体；英文、日文、韩文保持原样。自动模式拿不到检测语言时，才用“含汉字且不含假名/韩文”的保守兜底。实现见 [`src/simplify.ts`](src/simplify.ts)。

```ts
const convertTraditional = OpenCC.Converter({ from: 't', to: 'cn' });

export function toSimplifiedChinese(text: string): string {
  if (!text) return text;
  return convertTraditional(text);
}

export function shouldSimplifyChinese(
  requestedLanguage: string,
  detectedLanguage: string | undefined,
  sampleText = '',
): boolean {
  const requested = (requestedLanguage || 'auto').toLowerCase();
  const detected = detectedLanguage?.toLowerCase();
  const effective = requested === 'auto' ? detected : requested;
  if (effective) {
    if (effective === 'zh' || effective.startsWith('zh-') || effective === 'yue') return true;
    return false;
  }
  // Auto mode without a detected language: only use a conservative Han-only heuristic.
  return requested === 'auto' && looksLikeChinese(sampleText);
}
```

### 字幕文件解析：`parseSubtitleText`

同一个解析器同时接受 SRT 和 VTT；序号行会被跳过，`WEBVTT` / `NOTE` / `STYLE` 开头的块会特殊处理，解析结果统一交给 `normalizeCues` 排序去重叠。序列化时 `formatSrt` / `formatVtt` 也先调用 `normalizeCues`。长句切分（`splitLongCues`）与文本换行（`wrapCaption` / `wrapCaptionLines`）在同一文件。实现见 [`src/subtitle-text.ts`](src/subtitle-text.ts)。

```ts
export function parseSubtitleText(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  let inlineIndex = 0;
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd());
    if (!lines.length) continue;
    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0]) || /^STYLE\b/i.test(lines[0])) {
      const rest = lines.slice(1);
      if (!rest.some((line) => TIMING_RE.test(line))) continue;
    }
    const timingIndex = lines.findIndex((line) => TIMING_RE.test(line));
    if (timingIndex < 0) continue;
    const match = TIMING_RE.exec(lines[timingIndex])!;
    const start = parseTimestamp(match[1], match[2], match[3], match[4]);
    const end = parseTimestamp(match[5], match[6], match[7], match[8]);
    const text = cleanSubtitleMarkup(lines.slice(timingIndex + 1).join('\n'));
    if (!text || end <= start) continue;
    inlineIndex += 1;
    cues.push({ id: `cue_imp_${Date.now().toString(36)}${inlineIndex}`, start, end, text });
  }
  return normalizeCues(cues);
}
```

## 与其它包的接口

- 类型来自 `@yingjian/platform`（纯类型/时间线）。
- ASR 需要音频时会调用主进程注入的 `SpeechAudioExtractor`：

  ```ts
  interface SpeechAudioExtractor {
    createTaskDir(prefix: string): Promise<string>;
    extractSpeechAudio(project, mode, clipId, outputWav, workDir): Promise<{ offset; duration }>;
  }
  ```

  成员 D 的 `MediaService` 实现该接口。这样字幕包不知道 FFmpeg 细节，也方便单测注入 mock。

## 本地命令

```powershell
npm run typecheck --workspace @yingjian/captions
npm test --workspace @yingjian/captions
```

单元测试覆盖：SRT/VTT 解析、序列化、标点规范化、长句切分、文本换行、繁转简、语言判定、自动检测中文的简体输出、日文/英文不误转、片段偏移与时长上界。

## 验收重点

- 中文旁白在“自动检测”和“中文（普通话）”两种模式下均为简体中文。
- 转换后的字幕长度不会超过原音频范围，文本中的传统字（如 歡/這/裡/為/聲/動/輯/臺）不再出现。
- 英文、日文等非中文请求不被误转。
- ASR 进度、超时、模型缺失、无语音、未知错误都有可读错误信息。
- 渲染层只从 `@yingjian/captions` 取纯文本工具，不得引入 `node:child_process`。
