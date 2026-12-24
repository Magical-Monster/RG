import { useEffect, useState } from 'react';
import {
  AudioLines,
  Check,
  Clock,
  Copy,
  Cpu,
  Film,
  FolderOpen,
  Image as ImageIcon,
  MonitorPlay,
  Music,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Clip, MediaAsset } from '@yingjian/platform';
import {
  RESOLUTION_PRESETS,
  assetById,
  clipEnd,
  formatBytes,
  formatDuration,
  formatTimecode,
  getProjectDuration,
} from '@yingjian/platform';
import { api, errorMessage } from '../api';
import { useEditorStore } from '../store';
import { GestureRange } from './GestureRange';

function secondsLabel(seconds: number): string {
  return `${seconds.toFixed(2)} s`;
}

function kindLabel(kind: MediaAsset['kind']): string {
  return kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '图片';
}

function KindIcon({ kind, size = 14 }: { kind: MediaAsset['kind']; size?: number }) {
  if (kind === 'video') return <Film size={size} />;
  if (kind === 'audio') return <Music size={size} />;
  return <ImageIcon size={size} />;
}

function ClipInspector({ clipId }: { clipId: string }) {
  const project = useEditorStore((state) => state.project);
  const selection = useEditorStore((state) => state.selection);
  const playhead = useEditorStore((state) => state.playhead);
  const pause = useEditorStore((state) => state.pause);
  const editProject = useEditorStore((state) => state.editProject);
  const previewEdit = useEditorStore((state) => state.previewEdit);
  const setClipSpeed = useEditorStore((state) => state.setClipSpeed);
  const splitAtPlayhead = useEditorStore((state) => state.splitAtPlayhead);
  const duplicateSelection = useEditorStore((state) => state.duplicateSelection);
  const removeSelection = useEditorStore((state) => state.removeSelection);
  const trimClipToPlayhead = useEditorStore((state) => state.trimClipToPlayhead);
  const showToast = useEditorStore((state) => state.showToast);

  const clip = project.clips.find((item) => item.id === clipId);
  const asset = clip ? assetById(project, clip.assetId) : undefined;
  if (!clip || !asset) {
    return (
      <div className="inspector-scroll">
        <div className="inspector-section muted-card">
          片段已不存在，可能刚被删除或撤销。
        </div>
      </div>
    );
  }
  const end = clipEnd(clip);
  const inside = playhead > clip.start + 0.06 && playhead < end - 0.06;
  const selected = selection?.type === 'clip' && selection.id === clipId;
  const isImage = asset.kind === 'image';
  const locked = Boolean(project.tracks.find((track) => track.id === clip.trackId)?.locked);
  const speedOptions = Array.from(new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, clip.speed])).sort((a, b) => a - b);
  const usedSource = clip.duration * clip.speed;

  const toggleMute = () => {
    if (locked) return;
    editProject((draft) => {
      const target = draft.clips.find((item) => item.id === clip.id);
      if (target) target.muted = !target.muted;
    });
  };

  const setFit = (fit: Clip['fit']) => {
    if (locked) return;
    editProject((draft) => {
      const target = draft.clips.find((item) => item.id === clip.id);
      if (target) target.fit = fit;
    });
  };

  const trimTo = (edge: 'start' | 'end') => {
    if (locked) return;
    pause();
    const ok = trimClipToPlayhead(edge);
    if (!ok) showToast('播放头需要位于片段内部，且修剪后仍要保留有效长度。', 'info');
  };

  return (
    <div className="inspector-scroll">
      <div className="selection-head">
        <div className={`selection-icon kind-${asset.kind}`}>
          <KindIcon kind={asset.kind} size={18} />
        </div>
        <div className="selection-title">
          <span className="panel-kicker">SELECTED CLIP</span>
          <strong title={asset.name}>{asset.name}</strong>
          <div className="selection-meta">
            <span>{kindLabel(asset.kind)}</span>
            <span>{formatDuration(asset.duration)}{asset.kind === 'image' ? '' : ' 素材'}</span>
            {asset.width && asset.height ? <span>{asset.width}×{asset.height}</span> : null}
          </div>
        </div>
      </div>

      {locked && (
        <div className="inspector-section muted-card">
          <strong>轨道已锁定</strong>
          <p>解锁时间线左侧的轨道锁后，才能移动、修剪或修改此片段。</p>
        </div>
      )}

      <div className="inspector-section">
        <div className="section-head">
          <span><Clock size={14} />片段时长</span>
          <span className="section-note">{formatTimecode(clip.duration, project.settings.fps)}</span>
        </div>
        <div className="stat-grid">
          <div className="stat">
            <span>时间线起点</span>
            <strong>{secondsLabel(clip.start)}</strong>
          </div>
          <div className="stat">
            <span>持续时长</span>
            <strong>{secondsLabel(clip.duration)}</strong>
          </div>
          <div className="stat">
            <span>时间线终点</span>
            <strong>{secondsLabel(end)}</strong>
          </div>
        </div>
        <div className="hairline" />
        <div className="field-row">
          <span>素材入点</span>
          <strong>{secondsLabel(clip.sourceStart)}</strong>
        </div>
        <div className="trim-actions">
          <button type="button" className="btn btn-secondary btn-xs" disabled={!inside || !selected || locked} onClick={() => trimTo('start')} title="把播放头位置设为片段的新起点">
            以播放头设为入点
          </button>
          <button type="button" className="btn btn-secondary btn-xs" disabled={!inside || !selected || locked} onClick={() => trimTo('end')} title="把播放头位置设为片段的新终点">
            以播放头设为出点
          </button>
        </div>
        {!inside && <p className="field-hint">把播放头移到片段内部，即可使用“设为入点 / 出点”精确修剪。</p>}
      </div>

      {!isImage ? (
        <div className="inspector-section">
          <div className="section-head">
            <span><AudioLines size={14} />速度与声音</span>
          </div>
          <div className="field-row">
            <span>播放速度</span>
            <select
              className="select-control"
              value={clip.speed}
              aria-label="片段播放速度"
              disabled={locked}
              onChange={(event) => {
                pause();
                setClipSpeed(clip.id, Number(event.target.value));
              }}
            >
              {speedOptions.map((speed) => (
                <option key={speed} value={speed}>{speed}×</option>
              ))}
            </select>
          </div>
          <p className="field-hint">实际使用素材 {usedSource.toFixed(2)} s / {asset.duration.toFixed(2)} s{clip.speed !== 1 ? ` · 变速后时长 ${clip.duration.toFixed(2)} s` : ''}</p>
          <div className="hairline" />
          <div className="field-row">
            <span>片段音量</span>
            <div className="inline-volume">
              <button
                type="button"
                className={`icon-btn img-btn ${clip.muted ? 'is-on' : ''}`}
                disabled={locked}
                onClick={toggleMute}
                title={clip.muted ? '取消静音' : '静音此片段'}
                aria-label={clip.muted ? '取消静音' : '静音此片段'}
              >
                {clip.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <GestureRange
                ariaLabel="片段音量"
                value={Math.round(clip.volume * 100)}
                min={0}
                max={100}
                step={1}
                disabled={locked}
                onChange={(value) => {
                  previewEdit((draft) => {
                    const target = draft.clips.find((item) => item.id === clip.id);
                    if (target) target.volume = value / 100;
                  });
                }}
              />
              <strong className="range-value">{Math.round(clip.volume * 100)}%</strong>
            </div>
          </div>
        </div>
      ) : (
        <div className="inspector-section muted-card">
          <strong>静态图片</strong>
          <p>拖动片段两端即可改变显示时长，也可以在时间线上自由移动位置。</p>
        </div>
      )}

      {!isImage && asset.kind === 'video' ? (
        <div className="inspector-section">
          <div className="section-head">
            <span><MonitorPlay size={14} />画面适配</span>
          </div>
          <div className="segmented">
            <button
              type="button"
              className={clip.fit !== 'cover' ? 'is-active' : ''}
              disabled={locked}
              onClick={() => setFit('contain')}
            >
              完整显示
            </button>
            <button
              type="button"
              className={clip.fit === 'cover' ? 'is-active' : ''}
              disabled={locked}
              onClick={() => setFit('cover')}
            >
              填满画幅
            </button>
          </div>
          <p className="field-hint">完整显示会在空白处露出作品背景色；填满画幅会裁掉超出部分。</p>
        </div>
      ) : null}

      <div className="inspector-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm action-grow"
          disabled={!inside || !selected || locked}
          onClick={() => {
            pause();
            if (!splitAtPlayhead()) showToast('请先把播放头移到未锁定的片段内部。', 'info');
          }}
          title="在播放头处分割（S）"
        >
          <Scissors size={14} />
          分割
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm action-grow"
          disabled={locked}
          onClick={() => {
            pause();
            if (!duplicateSelection()) showToast('复制失败，请重试。', 'error');
          }}
          title={locked ? '轨道已锁定' : '复制此片段'}
        >
          <Copy size={14} />
          复制
        </button>
        <button
          type="button"
          className="btn btn-danger-ghost btn-sm action-grow"
          disabled={locked}
          onClick={() => {
            pause();
            removeSelection();
          }}
          title={locked ? '轨道已锁定' : '删除片段（Delete）'}
        >
          <Trash2 size={14} />
          删除
        </button>
      </div>
    </div>
  );
}

function CueHint() {
  const setInspectorTab = useEditorStore((state) => state.setInspectorTab);
  return (
    <div className="inspector-scroll">
      <div className="inspector-section muted-card">
        <strong>已选中一条字幕</strong>
        <p>字幕的文字和时间可以在「字幕」面板中直接修改。</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInspectorTab('subtitles')}>
          打开字幕面板
        </button>
      </div>
    </div>
  );
}

function DimensionField({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const showToast = useEditorStore((state) => state.showToast);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const raw = Number(draft);
    if (!Number.isFinite(raw) || raw < 240 || raw > 7680) {
      showToast(`${label}需要在 240 到 7680 之间。`, 'error');
      setDraft(String(value));
      return;
    }
    const next = Math.min(7680, Math.max(240, Math.round(raw / 2) * 2));
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <label className="dimension-field">
      <span>{label}</span>
      <input
        type="number"
        min={240}
        max={7680}
        step={2}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

function CompositionInspector() {
  const project = useEditorStore((state) => state.project);
  const tools = useEditorStore((state) => state.tools);
  const demoAvailable = useEditorStore((state) => state.demoAvailable);
  const importing = useEditorStore((state) => state.importing);
  const libraryPath = useEditorStore((state) => state.libraryPath);
  const appVersion = useEditorStore((state) => state.appVersion);
  const editProject = useEditorStore((state) => state.editProject);
  const clearTimeline = useEditorStore((state) => state.clearTimeline);
  const newProject = useEditorStore((state) => state.newProject);
  const loadDemoProject = useEditorStore((state) => state.loadDemoProject);
  const showToast = useEditorStore((state) => state.showToast);

  const settings = project.settings;
  const duration = getProjectDuration(project);
  const isEmpty = project.clips.length === 0 && project.subtitles.length === 0;
  const activePreset = RESOLUTION_PRESETS.find((preset) => preset.width === settings.width && preset.height === settings.height);

  const updateSettings = (mutator: (draft: typeof settings) => void) => {
    editProject((draft) => {
      mutator(draft.settings);
    });
  };

  const openFolder = async () => {
    try {
      await api.openLibraryFolder();
    } catch (error) {
      showToast(`无法打开项目文件夹：${errorMessage(error)}`, 'error');
    }
  };

  return (
    <div className="inspector-scroll">
      <div className="composition-intro">
        <div className="selection-icon kind-composition">
          <MonitorPlay size={18} />
        </div>
        <div>
          <span className="panel-kicker">COMPOSITION</span>
          <strong>作品设置</strong>
          <p>画幅、帧率与字幕样式会直接应用到预览和导出成片。</p>
        </div>
      </div>

      <div className="summary-grid">
        <div className="summary-cell">
          <span>总时长</span>
          <strong>{formatDuration(duration)}</strong>
        </div>
        <div className="summary-cell">
          <span>片段</span>
          <strong>{project.clips.length}</strong>
        </div>
        <div className="summary-cell">
          <span>字幕</span>
          <strong>{project.subtitles.length}</strong>
        </div>
        <div className="summary-cell">
          <span>素材</span>
          <strong>{project.assets.length}</strong>
        </div>
      </div>

      <div className="inspector-section">
        <div className="section-head">
          <span><MonitorPlay size={14} />画幅比例</span>
          {activePreset && <span className="section-note">{activePreset.label}</span>}
        </div>
        <div className="preset-grid">
          {RESOLUTION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-btn ${activePreset?.id === preset.id ? 'is-active' : ''}`}
              onClick={() => updateSettings((draft) => { draft.width = preset.width; draft.height = preset.height; })}
              title={`${preset.width} × ${preset.height}`}
            >
              <span className={`preset-shape shape-${preset.id.replace(':', '-')}`} />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
        <div className="dimension-row">
          <DimensionField
            label="宽 W"
            value={settings.width}
            onCommit={(value) => updateSettings((draft) => { draft.width = value; })}
          />
          <span className="dimension-x">×</span>
          <DimensionField
            label="高 H"
            value={settings.height}
            onCommit={(value) => updateSettings((draft) => { draft.height = value; })}
          />
        </div>
        <p className="field-hint">画面片段会按“完整显示”等比放入画幅，可在片段属性中切换“填满画幅”。</p>
      </div>

      <div className="inspector-section">
        <div className="section-head">
          <span><Cpu size={14} />帧率</span>
        </div>
        <div className="segmented">
          {[24, 30, 60].map((fps) => (
            <button
              key={fps}
              type="button"
              className={settings.fps === fps ? 'is-active' : ''}
              onClick={() => updateSettings((draft) => { draft.fps = fps; })}
            >
              {fps} fps
            </button>
          ))}
        </div>
        <p className="field-hint">时间线、预览与导出统一使用 {settings.fps} fps，剪辑时间按帧对齐。</p>
      </div>

      <div className="inspector-section">
        <div className="section-head">
          <span><ImageIcon size={14} />背景色</span>
        </div>
        <div className="color-field">
          <input
            type="color"
            value={settings.background}
            aria-label="作品背景色"
            onChange={(event) => updateSettings((draft) => { draft.background = event.target.value; })}
          />
          <code>{settings.background}</code>
          <span>片段未覆盖区域与画面留白处会显示这个颜色。</span>
        </div>
      </div>

      <div className="inspector-section">
        <div className="section-head">
          <span><Sparkles size={14} />快速开始</span>
        </div>
        <p className="field-hint engine-line">
          本地引擎：
          <span className={tools.ffmpeg && tools.ffprobe ? 'ok' : 'warn'}><Check size={11} /> FFmpeg</span>
          <span className={tools.whisper ? 'ok' : 'warn'}><Check size={11} /> Whisper</span>
        </p>
        <div className="quick-actions">
          {demoAvailable && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={importing || !isEmpty}
              onClick={() => loadDemoProject()}
              title={isEmpty ? '载入示例作品' : '仅可在空时间线时载入示例作品'}
            >
              <Sparkles size={14} />
              载入示例作品
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isEmpty}
            onClick={() => {
              if (window.confirm('清空当前时间线？素材库会保留，操作可以撤销。')) clearTimeline();
            }}
          >
            <RefreshCw size={14} />
            清空时间线
          </button>
        </div>
        <div className="hairline" />
        <div className="data-path-row">
          <div>
            <span>项目数据</span>
            <code title={libraryPath}>{libraryPath || '正在读取…'}</code>
          </div>
          <button type="button" className="icon-btn" onClick={openFolder} title="打开项目数据文件夹" aria-label="打开项目数据文件夹">
            <FolderOpen size={15} />
          </button>
        </div>
        <div className="danger-row">
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            onClick={() => {
              if (window.confirm('新建空项目会清空素材库与时间线，操作可以撤销。是否继续？')) newProject();
            }}
          >
            <Trash2 size={14} />
            新建空项目
          </button>
          <span>映间剪辑台 v{appVersion || '2.0.0'} · 本地优先</span>
        </div>
      </div>

      <div className="inspector-footnote">
        <AudioLines size={13} />
        <span>项目自动保存在本机，不依赖云端；所有渲染与字幕识别都在本地完成。</span>
      </div>
    </div>
  );
}

export function PropertiesPanel() {
  const selection = useEditorStore((state) => state.selection);
  if (selection?.type === 'clip') return <ClipInspector clipId={selection.id} />;
  if (selection?.type === 'cue') return <CueHint />;
  return <CompositionInspector />;
}
