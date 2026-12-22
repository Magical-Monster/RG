import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Captions,
  ChevronDown,
  Download,
  Play,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { formatSrt, formatVtt, parseSubtitleText } from '@yingjian/captions';
import type { SubtitleCue } from '@yingjian/platform';
import {
  formatBytes,
  formatDuration,
  sortCues,
} from '@yingjian/platform';
import { api, errorMessage } from '../api';
import { useEditorStore } from '../store';
import { GestureRange } from './GestureRange';

function CueEditor({ cue, index }: { cue: SubtitleCue; index: number }) {
  const beginGesture = useEditorStore((state) => state.beginGesture);
  const endGesture = useEditorStore((state) => state.endGesture);
  const previewEdit = useEditorStore((state) => state.previewEdit);
  const setCueTiming = useEditorStore((state) => state.setCueTiming);
  const removeCue = useEditorStore((state) => state.removeCue);
  const pause = useEditorStore((state) => state.pause);
  const seekTo = useEditorStore((state) => state.seekTo);
  const showToast = useEditorStore((state) => state.showToast);
  const [startDraft, setStartDraft] = useState(cue.start.toFixed(2));
  const [endDraft, setEndDraft] = useState(cue.end.toFixed(2));
  const lastGoodText = useRef(cue.text.trim() ? cue.text : '');
  const indexRef = useRef(index);
  indexRef.current = index;

  useEffect(() => setStartDraft(cue.start.toFixed(2)), [cue.start]);
  useEffect(() => setEndDraft(cue.end.toFixed(2)), [cue.end]);
  useEffect(() => {
    if (cue.text.trim()) lastGoodText.current = cue.text;
  }, [cue.text]);

  const commitTiming = () => {
    const start = Number(startDraft);
    const end = Number(endDraft);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      setStartDraft(cue.start.toFixed(2));
      setEndDraft(cue.end.toFixed(2));
      showToast('请输入有效的字幕时间。', 'error');
      return;
    }
    if (Math.abs(start - cue.start) < 0.005 && Math.abs(end - cue.end) < 0.005) {
      setStartDraft(cue.start.toFixed(2));
      setEndDraft(cue.end.toFixed(2));
      return;
    }
    const result = setCueTiming(cue.id, start, end);
    if (!result.ok) {
      setStartDraft(cue.start.toFixed(2));
      setEndDraft(cue.end.toFixed(2));
      showToast(result.message || '字幕时间无效。', 'error');
      return;
    }
    const updated = useEditorStore.getState().project.subtitles.find((item) => item.id === cue.id);
    if (updated) {
      setStartDraft(updated.start.toFixed(2));
      setEndDraft(updated.end.toFixed(2));
    }
  };

  const handleTextBlur = () => {
    const state = useEditorStore.getState();
    const current = state.project.subtitles.find((item) => item.id === cue.id);
    if (current && !current.text.trim() && lastGoodText.current) {
      state.previewEdit((draft) => {
        const target = draft.subtitles.find((item) => item.id === cue.id);
        if (target) target.text = lastGoodText.current;
      });
      state.showToast('字幕内容不能为空，已恢复上一次的内容。', 'info');
    }
    state.endGesture();
  };

  return (
    <div className="cue-editor">
      <div className="cue-editor-head">
        <div>
          <span className="panel-kicker">EDIT CAPTION</span>
          <strong>第 {index + 1} 条字幕</strong>
        </div>
        <button
          type="button"
          className="btn btn-danger-ghost btn-xs"
          onClick={() => {
            pause();
            removeCue(cue.id);
          }}
          title="删除这条字幕"
        >
          <Trash2 size={12} />
          删除
        </button>
      </div>
      <textarea
        className="cue-textarea"
        value={cue.text}
        rows={3}
        spellCheck={false}
        aria-label="字幕文字"
        placeholder="输入字幕文字…"
        onFocus={beginGesture}
        onChange={(event) => {
          const value = event.target.value;
          previewEdit((draft) => {
            const target = draft.subtitles.find((item) => item.id === cue.id);
            if (target) target.text = value;
          });
        }}
        onBlur={handleTextBlur}
      />
      <div className="cue-editor-meta">
        <span>{cue.text.length} 个字符</span>
        <span>修改会实时显示在预览中</span>
      </div>
      <div className="cue-time-row">
        <label>
          <span>开始</span>
          <input
            type="number"
            step={0.01}
            min={0}
            value={startDraft}
            onChange={(event) => setStartDraft(event.target.value)}
            onBlur={commitTiming}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <span className="cue-time-dash">→</span>
        <label>
          <span>结束</span>
          <input
            type="number"
            step={0.01}
            min={0}
            value={endDraft}
            onChange={(event) => setEndDraft(event.target.value)}
            onBlur={commitTiming}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <button
          type="button"
          className="btn btn-secondary btn-xs cue-locate"
          onClick={() => {
            pause();
            seekTo(cue.start);
          }}
          title="把播放头移到这条字幕的开头"
        >
          <Play size={12} />
          定位
        </button>
      </div>
    </div>
  );
}

function SubtitleStylePanel() {
  const project = useEditorStore((state) => state.project);
  const previewEdit = useEditorStore((state) => state.previewEdit);
  const editProject = useEditorStore((state) => state.editProject);
  const style = project.settings.subtitleStyle;

  return (
    <details className="subtitle-style-details">
      <summary>
        <span><Type size={14} />字幕样式</span>
        <ChevronDown size={14} className="details-chevron" />
      </summary>
      <div className="style-body">
        <label className="style-row">
          <span>字号</span>
          <GestureRange
            ariaLabel="字幕字号"
            value={style.fontSize}
            min={24}
            max={96}
            step={1}
            onChange={(value) => previewEdit((draft) => { draft.settings.subtitleStyle.fontSize = value; })}
          />
          <strong>{Math.round(style.fontSize)}</strong>
        </label>
        <label className="style-row">
          <span>底部位置</span>
          <GestureRange
            ariaLabel="字幕底部位置"
            value={style.bottom}
            min={0}
            max={240}
            step={2}
            onChange={(value) => previewEdit((draft) => { draft.settings.subtitleStyle.bottom = value; })}
          />
          <strong>{Math.round(style.bottom)}</strong>
        </label>
        <label className="style-row">
          <span>底框不透明度</span>
          <GestureRange
            ariaLabel="字幕底框不透明度"
            value={Math.round(style.backgroundOpacity * 100)}
            min={0}
            max={95}
            step={1}
            onChange={(value) => previewEdit((draft) => { draft.settings.subtitleStyle.backgroundOpacity = value / 100; })}
          />
          <strong>{Math.round(style.backgroundOpacity * 100)}%</strong>
        </label>
        <div className="style-colors">
          <label>
            <span>文字颜色</span>
            <input
              type="color"
              value={style.color}
              aria-label="字幕文字颜色"
              onChange={(event) => editProject((draft) => { draft.settings.subtitleStyle.color = event.target.value; })}
            />
            <code>{style.color}</code>
          </label>
          <label>
            <span>底框颜色</span>
            <input
              type="color"
              value={style.background}
              aria-label="字幕底框颜色"
              onChange={(event) => editProject((draft) => { draft.settings.subtitleStyle.background = event.target.value; })}
            />
            <code>{style.background}</code>
          </label>
        </div>
        <p className="field-hint">样式会同时应用到画面预览与 MP4 导出时的字幕烧录。</p>
      </div>
    </details>
  );
}

export function SubtitlesPanel() {
  const project = useEditorStore((state) => state.project);
  const selection = useEditorStore((state) => state.selection);
  const playhead = useEditorStore((state) => state.playhead);
  const asrStatus = useEditorStore((state) => state.asrStatus);
  const setModal = useEditorStore((state) => state.setModal);
  const setSelection = useEditorStore((state) => state.setSelection);
  const seekTo = useEditorStore((state) => state.seekTo);
  const pause = useEditorStore((state) => state.pause);
  const applySubtitles = useEditorStore((state) => state.applySubtitles);
  const showToast = useEditorStore((state) => state.showToast);
  const libraryPath = useEditorStore((state) => state.libraryPath);

  const cues = useMemo(() => sortCues(project.subtitles), [project.subtitles]);
  const selectedCue = selection?.type === 'cue' ? cues.find((cue) => cue.id === selection.id) : undefined;
  const selectedIndex = selectedCue ? cues.findIndex((cue) => cue.id === selectedCue.id) : -1;
  const activeCueId = cues.find((cue) => playhead >= cue.start - 1e-6 && playhead < cue.end - 1e-6)?.id;
  const modelName = asrStatus?.model
    ? asrStatus.model.replace(/^ggml-/, '').replace(/\.bin$/i, '')
    : '';

  const importSubtitle = async () => {
    if (cues.length > 0 && !window.confirm(`导入字幕将替换当前 ${cues.length} 条字幕，是否继续？`)) return;
    try {
      const file = await api.pickSubtitleFile();
      if (!file) return;
      const parsed = parseSubtitleText(file.content);
      if (parsed.length === 0) {
        showToast('没有在文件中找到有效的 SRT / VTT 字幕。', 'error');
        return;
      }
      applySubtitles(parsed, {
        selectFirst: true,
        seekFirst: false,
        inspectorTab: 'subtitles',
        toast: `已导入「${file.name}」，共 ${parsed.length} 条字幕`,
      });
    } catch (error) {
      showToast(`导入字幕失败：${errorMessage(error)}`, 'error');
    }
  };

  const exportSubtitle = async (format: 'srt' | 'vtt') => {
    if (cues.length === 0) {
      showToast('还没有可导出的字幕。', 'info');
      return;
    }
    try {
      const content = format === 'srt' ? formatSrt(cues) : formatVtt(cues);
      const result = await api.saveSubtitleFile(content, `${project.name}.${format}`);
      if (result.canceled || !result.path) return;
      const fileName = result.path.split(/[\\/]/).pop() || result.path;
      showToast(`字幕已导出：${fileName}`, 'success');
    } catch (error) {
      showToast(`导出字幕失败：${errorMessage(error)}`, 'error');
    }
  };

  return (
    <div className="subtitles-panel">
      <div className="subtitle-top">
        <div className="subtitle-quick-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm subtitle-auto-btn"
            disabled={!asrStatus?.available}
            title={asrStatus?.available ? '用本地 Whisper 识别声音并生成字幕' : asrStatus?.reason || '本地语音识别不可用'}
            onClick={() => setModal('asr')}
          >
            <Sparkles size={14} />
            <span>自动字幕</span>
          </button>
          <button
            type="button"
            className="icon-btn inventory-icon-btn"
            title="导入 SRT / VTT 字幕"
            aria-label="导入字幕"
            onClick={() => void importSubtitle()}
          >
            <Upload size={15} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-xs export-sub-btn"
            disabled={cues.length === 0}
            onClick={() => void exportSubtitle('srt')}
            title="导出 SRT 字幕文件"
          >
            <Download size={12} />
            SRT
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-xs export-sub-btn"
            disabled={cues.length === 0}
            onClick={() => void exportSubtitle('vtt')}
            title="导出 VTT 字幕文件"
          >
            VTT
          </button>
        </div>
        <div className={`subtitle-engine-line ${asrStatus && !asrStatus.available ? 'is-warn' : ''}`}>
          {asrStatus?.available ? (
            <>
              <span className="engine-dot" />
              <span>本地离线识别 · whisper.cpp</span>
              <strong>{modelName || '已就绪'}</strong>
              {asrStatus.modelBytes ? <span>· {formatBytes(asrStatus.modelBytes)}</span> : null}
            </>
          ) : (
            <>
              <AlertCircle size={12} />
              <span>{asrStatus?.reason || '正在检查本地语音识别引擎…'}</span>
            </>
          )}
        </div>
      </div>

      {selectedCue && selectedIndex >= 0 && (
        <CueEditor key={selectedCue.id} cue={selectedCue} index={selectedIndex} />
      )}

      {cues.length === 0 ? (
        <div className="subtitle-empty">
          <div className="subtitle-empty-icon">
            <Captions size={24} />
          </div>
          <span className="panel-kicker">NO CAPTIONS YET</span>
          <strong>从声音开始，自动得到字幕</strong>
          <p>
            把带人声的音频或视频加入时间线，点击「自动字幕」，本机 Whisper 会生成时间轴并切分长句。
          </p>
          <div className="subtitle-empty-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!asrStatus?.available}
              onClick={() => setModal('asr')}
            >
              <Sparkles size={14} />
              自动生成字幕
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void importSubtitle()}>
              <Upload size={14} />
              导入字幕
            </button>
          </div>
          <span className="subtitle-empty-tip">生成后可逐条修改文字与时间；也可以先导入现成的 SRT / VTT。</span>
        </div>
      ) : (
        <div className="cues-section" role="group" aria-label="字幕列表">
          {cues.map((cue, index) => {
            const selected = selectedCue?.id === cue.id;
            const active = activeCueId === cue.id;
            return (
              <button
                key={cue.id}
                type="button"
                className={`cue-row ${selected ? 'is-selected' : ''} ${active ? 'is-active' : ''}`}
                onClick={() => {
                  pause();
                  setSelection({ type: 'cue', id: cue.id });
                  seekTo(cue.start);
                }}
                title={`${index + 1}. ${cue.text}`}
              >
                <span className="cue-row-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="cue-row-main">
                  <span className="cue-row-time">{formatDuration(cue.start)} → {formatDuration(cue.end)}</span>
                  <span className="cue-row-text">{cue.text || '（空字幕）'}</span>
                </span>
                {active && <span className="cue-live-dot" aria-label="正在播放" />}
              </button>
            );
          })}
        </div>
      )}

      <SubtitleStylePanel />
      <div className="subtitles-footnote" title={libraryPath}>
        字幕数据随项目保存在本机。
      </div>
    </div>
  );
}
