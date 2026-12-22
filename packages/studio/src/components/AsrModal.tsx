import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  CheckCircle2,
  Cpu,
  Film,
  LoaderCircle,
  Music,
  Sparkles,
  VolumeX,
  X,
} from 'lucide-react';
import type { AsrProgress } from '@yingjian/platform';
import { ASR_LANGUAGE_OPTIONS } from '@yingjian/captions';
import { formatBytes, formatDuration, getProjectDuration } from '@yingjian/platform';
import { api, errorMessage } from '../api';
import { audibleSourceClips, audioClipCouldBeTranscribed } from '../timelineOps';
import { useEditorStore } from '../store';

const STAGE_LABEL: Record<string, string> = {
  prepare: '准备音频',
  load: '加载模型',
  transcribe: '语音转写',
  finalize: '整理字幕',
  done: '完成',
};

function initialLanguage(): string {
  try {
    const saved = window.localStorage.getItem('yingjian.asr.language');
    if (saved && ASR_LANGUAGE_OPTIONS.some((option) => option.code === saved)) return saved;
  } catch {
    /* localStorage may be unavailable */
  }
  return 'auto';
}

export function AsrModal() {
  const project = useEditorStore((state) => state.project);
  const selection = useEditorStore((state) => state.selection);
  const asrStatus = useEditorStore((state) => state.asrStatus);
  const closeModal = useEditorStore((state) => state.closeModal);

  const timelineSources = useMemo(() => audibleSourceClips(project), [project]);
  const selectedClip = selection?.type === 'clip' ? project.clips.find((clip) => clip.id === selection.id) : undefined;
  const selectedAsset = selectedClip ? project.assets.find((asset) => asset.id === selectedClip.assetId) : undefined;
  const clipAvailable = Boolean(selectedClip && audioClipCouldBeTranscribed(project, selectedClip));
  const timelineAvailable = timelineSources.length > 0;
  const timelineHasVideo = timelineSources.some((clip) => project.assets.find((asset) => asset.id === clip.assetId)?.kind === 'video');
  const timelineHasAudioOnly = timelineSources.some((clip) => project.assets.find((asset) => asset.id === clip.assetId)?.kind === 'audio');
  const duration = getProjectDuration(project);

  const [mode, setMode] = useState<'timeline' | 'clip'>(clipAvailable && !timelineAvailable ? 'clip' : 'timeline');
  const [language, setLanguage] = useState(initialLanguage);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<AsrProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runningRef = useRef(false);
  runningRef.current = running;

  useEffect(() => {
    const onProgress = (value: AsrProgress) => setProgress(value);
    const unsubscribe = api.onAsrProgress(onProgress);
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !runningRef.current) closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeModal]);

  const available = Boolean(asrStatus?.available);
  const selectedMode = mode === 'clip' && clipAvailable ? 'clip' : timelineAvailable ? 'timeline' : clipAvailable ? 'clip' : mode;
  const canStart = available && !running && (
    selectedMode === 'clip' ? clipAvailable : timelineAvailable
  );

  const start = async () => {
    if (!canStart) return;
    const state = useEditorStore.getState();
    if (!state.asrStatus?.available) {
      setError(state.asrStatus?.reason || '本地语音识别不可用');
      return;
    }
    const chosenMode: 'timeline' | 'clip' = selectedMode;
    const clipId = chosenMode === 'clip' ? selectedClip?.id : undefined;
    setError(null);
    setRunning(true);
    setProgress({ stage: 'prepare', percent: 2, message: '正在准备音频…' });
    try {
      window.localStorage.setItem('yingjian.asr.language', language);
    } catch {
      /* ignore */
    }
    try {
      const result = await api.transcribe({
        project: state.project,
        mode: chosenMode,
        clipId,
        language,
      });
      setProgress({ stage: 'done', percent: 100, message: '字幕已生成' });
      setRunning(false);
      state.applySubtitles(result.cues, {
        selectFirst: true,
        seekFirst: true,
        inspectorTab: 'subtitles',
        toast: `已生成 ${result.cueCount} 条字幕，可逐条编辑文字与时间`,
      });
      state.closeModal();
    } catch (caught) {
      setRunning(false);
      setError(errorMessage(caught));
    }
  };

  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !runningRef.current) closeModal();
      }}
    >
      <div className="modal-card asr-modal" role="dialog" aria-modal="true" aria-labelledby="asr-modal-title" data-testid="asr-modal">
        <div className="modal-head">
          <div className="modal-title-wrap">
            <div className="modal-icon">
              <Sparkles size={19} />
            </div>
            <div>
              <span className="panel-kicker">LOCAL TRANSCRIPTION</span>
              <h2 id="asr-modal-title">自动生成字幕</h2>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn modal-close"
            disabled={running}
            onClick={() => closeModal()}
            aria-label="关闭"
            title="关闭"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          {!available && (
            <div className="modal-alert error">
              <AlertCircle size={17} />
              <div>
                <strong>本地语音识别暂不可用</strong>
                <p>{asrStatus?.reason || '请检查 vendor/whisper 下的引擎与模型文件。'}</p>
              </div>
            </div>
          )}

          {available && !timelineAvailable && !clipAvailable && (
            <div className="modal-alert warn">
              <VolumeX size={17} />
              <div>
                <strong>时间线上还没有可转写的声音</strong>
                <p>
                  请先把带人声的音频或视频加入时间线，并确认片段没有静音、音量大于 0。
                  如果使用内置示例，可以载入示例作品，其中的「示例旁白」正适合体验自动字幕。
                </p>
              </div>
            </div>
          )}

          <div className="modal-section-label">
            <span>识别来源</span>
            <em>按当前剪辑结果提取音频</em>
          </div>
          <div className="source-options">
            <button
              type="button"
              className={`source-option ${selectedMode === 'timeline' ? 'is-active' : ''}`}
              disabled={!timelineAvailable || running}
              onClick={() => setMode('timeline')}
              data-testid="asr-source-timeline"
            >
              <span className="source-radio" />
              <span className="source-option-icon"><AudioLines size={18} /></span>
              <span className="source-option-text">
                <strong>整条时间线</strong>
                <small>
                  {timelineAvailable
                    ? `${formatDuration(duration)} · ${timelineSources.length} 个声音片段${timelineHasVideo && timelineHasAudioOnly ? ' · 含视频原声与音轨' : timelineHasVideo ? ' · 含视频原声' : ''}`
                    : '没有可用的声音片段'}
                </small>
              </span>
              {timelineAvailable && <span className="source-check"><CheckCircle2 size={16} /></span>}
            </button>
            <button
              type="button"
              className={`source-option ${selectedMode === 'clip' ? 'is-active' : ''}`}
              disabled={!clipAvailable || running}
              onClick={() => setMode('clip')}
              data-testid="asr-source-clip"
            >
              <span className="source-radio" />
              <span className="source-option-icon">
                {selectedAsset?.kind === 'audio' ? <Music size={18} /> : <Film size={18} />}
              </span>
              <span className="source-option-text">
                <strong>仅当前选中的片段</strong>
                <small>
                  {selectedClip && selectedAsset
                    ? clipAvailable
                      ? `${selectedAsset.name} · ${formatDuration(selectedClip.duration)}${selectedClip.start > 0 ? ` · 从 ${selectedClip.start.toFixed(2)}s 开始` : ''}`
                      : '该片段没有可用声音，或已静音 / 音量为 0'
                    : '请先在时间线上选中一个音频或视频片段'}
                </small>
              </span>
              {clipAvailable && <span className="source-check"><CheckCircle2 size={16} /></span>}
            </button>
          </div>

          <div className="asr-form-row">
            <label className="asr-field">
              <span>识别语言</span>
              <select
                value={language}
                disabled={running}
                onChange={(event) => setLanguage(event.target.value)}
                aria-label="识别语言"
              >
                {ASR_LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>{option.label}</option>
                ))}
              </select>
            </label>
            <div className="asr-model-box">
              <span className="asr-model-icon"><Cpu size={15} /></span>
              <div>
                <span>本地模型</span>
                <strong>{asrStatus?.model ? asrStatus.model.replace(/^ggml-/, '').replace(/\.bin$/i, '') : '未找到'}</strong>
                {asrStatus?.modelBytes ? <small>{formatBytes(asrStatus.modelBytes)} · 不联网</small> : <small>仅在本机运行</small>}
              </div>
            </div>
          </div>

          <div className="modal-inline-note">
            中文识别结果（自动检测为中文，或手动选择中文）会统一转换为简体中文；英文、日文等其他语言保持原文。
          </div>

          {project.subtitles.length > 0 && (
            <div className="modal-inline-note">
              将替换当前 {project.subtitles.length} 条字幕；生成后可以逐条编辑，也可以按 Ctrl+Z 撤销本次替换。
            </div>
          )}

          {(running || progress?.percent === 100) && (
            <div className="asr-progress-card" role="status">
              <div className="asr-progress-head">
                {running ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
                <strong>{STAGE_LABEL[progress?.stage ?? 'prepare'] ?? '处理中'}</strong>
                <span>{percent}%</span>
              </div>
              <div className="progress-track large">
                <div className="progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <p>{progress?.message || '音频只在本机处理，请稍候…'}</p>
              <div className="asr-progress-steps">
                {(['prepare', 'load', 'transcribe', 'finalize'] as const).map((stage, index) => {
                  const order = ['prepare', 'load', 'transcribe', 'finalize'];
                  const currentIndex = order.indexOf(progress?.stage ?? 'prepare');
                  return (
                    <span key={stage} className={index <= currentIndex ? 'is-done' : ''}>
                      {STAGE_LABEL[stage]}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div className="modal-alert error">
              <AlertCircle size={17} />
              <div>
                <strong>字幕生成失败</strong>
                <p>{error}</p>
              </div>
            </div>
          )}

          <div className="modal-trust-line">
            <span className="trust-dot" />
            音频由本机 Whisper 处理，不上传到任何服务器。
            首次识别会加载 {asrStatus?.modelBytes ? formatBytes(asrStatus.modelBytes) : '本地'} 模型，耗时取决于音频长度与电脑性能。
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary btn-md" disabled={running} onClick={() => closeModal()}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary btn-md"
            disabled={!canStart || !available}
            onClick={() => void start()}
            data-testid="asr-start"
          >
            {running ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
            {running ? '正在识别…' : error ? '重新生成字幕' : project.subtitles.length > 0 ? '生成并替换字幕' : '生成字幕'}
          </button>
        </div>
      </div>
    </div>
  );
}
