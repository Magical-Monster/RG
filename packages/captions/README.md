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
