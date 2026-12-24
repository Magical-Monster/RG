import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AsrProgress, AsrRequest, AsrResult, AsrStatus, Project } from '@yingjian/platform';
import { getProjectDuration, sanitizeProject } from '@yingjian/platform';
import { finalizeAsrSrt } from './finalize';
import { ASR_LANGUAGE_OPTIONS } from './languages';

const ZH_PROMPT = '以下是普通话的句子，请使用简体中文和中文标点。';

/**
 * The audio side of speech recognition. Member D's media engine implements
 * this interface; captions only knows how to consume an extracted WAV.
 */
export interface SpeechAudioExtractor {
  createTaskDir(prefix: string): Promise<string>;
  extractSpeechAudio(
    project: Project,
    mode: 'timeline' | 'clip',
    clipId: string | undefined,
    outputWav: string,
    workDir: string,
  ): Promise<{ offset: number; duration: number }>;
}

function whisperExecutable(vendorDir: string): string {
  return path.join(vendorDir, 'whisper', 'bin', 'Release', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli');
}

/**
 * whisper-cli (b5907 Windows build) crashes with 0xC0000409 when the model path
 * passed to `-m` is a non-ASCII absolute path (e.g. an install folder with Chinese
 * characters). Passing paths relative to the spawn cwd keeps all arguments ASCII
 * when the app and vendor directory share a common parent.
 */
function cliPathFromWorkDir(workDir: string, targetPath: string): string {
  const relative = path.relative(workDir, targetPath);
  if (!relative || path.isAbsolute(relative)) return targetPath;
  return relative;
}

/**
 * Local speech-to-text using whisper.cpp. Audio is extracted from the edited
 * timeline, transcribed on this machine, then converted into editable cues.
 * Chinese output (auto-detected or forced) is normalized to Simplified Chinese.
 */
export class AsrService {
  private readonly extractor: SpeechAudioExtractor;
  private readonly vendorDir: string;
  private readonly cliPath: string;
  private modelPath: string | null = null;

  constructor(extractor: SpeechAudioExtractor, vendorDir: string) {
    this.extractor = extractor;
    this.vendorDir = vendorDir;
    this.cliPath = whisperExecutable(vendorDir);
    this.modelPath = this.resolveModel();
  }

  private resolveModel(): string | null {
    const envModel = process.env.YINGJIAN_WHISPER_MODEL?.trim();
    if (envModel && existsSync(envModel)) return envModel;
    const modelsDir = path.join(this.vendorDir, 'whisper', 'models');
    const candidates = [
      'ggml-small-q5_1.bin',
      'ggml-small.bin',
      'ggml-base.bin',
      'ggml-small-q8_0.bin',
      'ggml-medium-q5_0.bin',
    ];
    for (const name of candidates) {
      const candidate = path.join(modelsDir, name);
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  status(): AsrStatus {
    const engine = 'whisper.cpp';
    if (!existsSync(this.cliPath)) {
      return { available: false, engine, reason: `未找到本地 Whisper 引擎：${this.cliPath}` };
    }
    if (!this.modelPath) {
      return { available: false, engine, reason: '未找到 Whisper 模型。请将 ggml 模型放入 vendor/whisper/models，或设置 YINGJIAN_WHISPER_MODEL。' };
    }
    return {
      available: true,
      engine,
      model: path.basename(this.modelPath),
    };
  }

  async detailedStatus(): Promise<AsrStatus> {
    const base = this.status();
    if (base.available && this.modelPath) {
      try {
        const stat = await fs.stat(this.modelPath);
        base.modelBytes = stat.size;
      } catch {
        /* size is informative only */
      }
    }
    return base;
  }

  private async runWhisper(
    wavPath: string,
    outPrefix: string,
    language: string,
    workDir: string,
    onProgress?: (progress: AsrProgress) => void,
  ): Promise<{ srt: string; detectedLanguage?: string; logs: string }> {
    if (!this.modelPath) throw new Error('Whisper 模型不可用。');
    const threads = Math.max(2, Math.min(8, os.cpus().length - 1 || 4));
    const args = [
      '-m',
      cliPathFromWorkDir(workDir, this.modelPath),
      '-f',
      cliPathFromWorkDir(workDir, wavPath),
      '-l',
      language || 'auto',
      '-osrt',
      '-oj',
      '-of',
      cliPathFromWorkDir(workDir, outPrefix),
      '-np',
      '-pp',
      '-t',
      String(threads),
    ];
    if (language === 'zh') args.push('--prompt', ZH_PROMPT);
    return await new Promise<{ srt: string; detectedLanguage?: string; logs: string }>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let lastPercent = 18;
      let progressBuffer = '';
      const child = spawn(this.cliPath, args, { cwd: workDir, windowsHide: true });
      const timeout = setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
        reject(new Error('本地语音识别超时，请缩短音频或关闭其他占用 CPU 的程序后重试。'));
      }, 30 * 60 * 1000);
      const handleProgress = (text: string, flush = false) => {
        progressBuffer += text;
        const lines = progressBuffer.split(/\r?\n|\r/);
        progressBuffer = flush ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          const simple = /progress\s*=\s*(\d{1,3})%/i.exec(line);
          const verbose = /(\d{1,3})%\s*$/i.exec(line.trim());
          const percentText = simple?.[1] ?? verbose?.[1];
          if (percentText) {
            const p = 18 + Math.round((Math.min(100, Number(percentText)) / 100) * 72);
            if (p > lastPercent) {
              lastPercent = p;
              onProgress?.({ stage: 'transcribe', percent: p, message: `Whisper 正在转写${language === 'auto' ? '（自动识别语言）' : ''}…` });
            }
          }
        }
      };
      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        stdout += text;
        handleProgress(text);
        if (stdout.length > 120_000) stdout = stdout.slice(-60_000);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        stderr += text;
        handleProgress(text);
        if (stderr.length > 120_000) stderr = stderr.slice(-60_000);
      });
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(new Error(`无法启动本地 Whisper：${error.message}`));
      });
      child.once('close', async (code) => {
        clearTimeout(timeout);
        handleProgress('\n', true);
        if (code !== 0) {
          const detail = `${stderr}\n${stdout}`.split(/\r?\n/).filter((line) => line.trim()).slice(-4).join(' | ');
          const crashHint = code === 3221226505 || code === -1073740791
            ? 'Whisper 引擎异常退出（0xC0000409），请检查程序或模型是否位于特殊字符路径，或尝试移到纯英文目录后重试。'
            : '未知错误';
          reject(new Error(`语音识别失败（退出码 ${code}）：${detail || crashHint}`));
          return;
        }
        try {
          const srt = await fs.readFile(`${outPrefix}.srt`, 'utf8');
          let detectedLanguage: string | undefined;
          try {
            const info = JSON.parse(await fs.readFile(`${outPrefix}.json`, 'utf8')) as { result?: { language?: unknown } };
            if (typeof info?.result?.language === 'string' && info.result.language.trim()) {
              detectedLanguage = info.result.language.trim().toLowerCase();
            }
          } catch {
            /* JSON is optional; SRT remains the source of truth for timing/text */
          }
          onProgress?.({ stage: 'finalize', percent: 95, message: '正在整理字幕并统一为简体中文…' });
          resolve({ srt, detectedLanguage, logs: stdout.slice(-4000) });
        } catch (error) {
          reject(new Error(`Whisper 未生成字幕结果：${(error as Error).message}`));
        }
      });
    });
  }

  async transcribe(
    request: AsrRequest,
    onProgress?: (progress: AsrProgress) => void,
  ): Promise<AsrResult> {
    const status = await this.detailedStatus();
    if (!status.available) throw new Error(status.reason || '本地语音识别当前不可用。');
    const project: Project = sanitizeProject(request.project);
    const mode = request.mode === 'clip' ? 'clip' : 'timeline';
    const requestedLanguage = ASR_LANGUAGE_OPTIONS.some((entry) => entry.code === request.language) ? request.language : 'auto';
    const duration = getProjectDuration(project);
    if (mode === 'timeline' && duration <= 0.04) throw new Error('时间线为空，请先添加带声音的素材。');
    const workDir = await this.extractor.createTaskDir('asr-');
    const wavPath = path.join(workDir, 'speech.wav');
    const outPrefix = path.join(workDir, 'transcript');
    try {
      onProgress?.({ stage: 'prepare', percent: 3, message: '正在按当前时间线准备音频…' });
      const extracted = await this.extractor.extractSpeechAudio(project, mode, request.clipId, wavPath, workDir);
      const stat = await fs.stat(wavPath).catch(() => null);
      if (!stat || stat.size < 1000) throw new Error('提取到的音频为空，无法进行语音识别。');
      onProgress?.({ stage: 'load', percent: 12, message: `正在加载本地模型 ${status.model ?? ''}…` });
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
      onProgress?.({ stage: 'done', percent: 100, message: `已生成 ${finalized.cues.length} 条字幕${finalized.simplified ? '（简体中文）' : ''}` });
      return {
        cues: finalized.cues,
        language: finalized.language,
        source: mode,
        cueCount: finalized.cues.length,
      };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
