import { useMemo, useState } from 'react';
import {
  Clapperboard,
  FileImage,
  Film,
  FolderPlus,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { MediaAsset, MediaKind } from '@yingjian/platform';
import { formatBytes, formatDuration } from '@yingjian/platform';
import { assetUrl, thumbUrl } from '../api';
import { useEditorStore } from '../store';
import { Waveform } from './Waveform';

type Filter = 'all' | MediaKind;

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
  { id: 'image', label: '图片' },
];

const KIND_LABEL: Record<MediaKind, string> = {
  video: '视频',
  audio: '音频',
  image: '图片',
};

function AssetArtwork({ asset }: { asset: MediaAsset }) {
  const [imageFailed, setImageFailed] = useState(false);
  if (asset.kind === 'audio') {
    return (
      <div className="asset-art asset-art-audio">
        <div className="asset-art-glow" />
        <Music size={17} className="asset-art-icon" />
        <Waveform values={asset.waveform} className="asset-wave" />
        <span className="asset-kind-chip">AUDIO</span>
      </div>
    );
  }
  const source = asset.thumb ? thumbUrl(asset.id) : asset.kind === 'image' ? assetUrl(asset.id) : '';
  if (!source || imageFailed) {
    return (
      <div className={`asset-art asset-art-placeholder kind-${asset.kind}`}>
        {asset.kind === 'video' ? <Film size={22} /> : <ImageIcon size={22} />}
        <span className="asset-kind-chip">{KIND_LABEL[asset.kind]}</span>
      </div>
    );
  }
  return (
    <div className={`asset-art asset-art-${asset.kind}`}>
      <img
        src={source}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setImageFailed(true)}
      />
      <div className="asset-art-shade" />
      <span className="asset-kind-chip">{KIND_LABEL[asset.kind]}</span>
    </div>
  );
}

export function MediaPanel() {
  const assets = useEditorStore((state) => state.project.assets);
  const importing = useEditorStore((state) => state.importing);
  const importProgress = useEditorStore((state) => state.importProgress);
  const demoAvailable = useEditorStore((state) => state.demoAvailable);
  const addAssetToTimeline = useEditorStore((state) => state.addAssetToTimeline);
  const setDraggingAssetId = useEditorStore((state) => state.setDraggingAssetId);
  const importFromPicker = useEditorStore((state) => state.importFromPicker);
  const importDemoLibrary = useEditorStore((state) => state.importDemoLibrary);
  const loadDemoProject = useEditorStore((state) => state.loadDemoProject);
  const hasTimelineContent = useEditorStore((state) => state.project.clips.length > 0 || state.project.subtitles.length > 0);
  const [filter, setFilter] = useState<Filter>('all');

  const counts = useMemo(() => {
    const result: Record<Filter, number> = { all: assets.length, video: 0, audio: 0, image: 0 };
    for (const asset of assets) result[asset.kind] += 1;
    return result;
  }, [assets]);

  const visible = useMemo(
    () => (filter === 'all' ? assets : assets.filter((asset) => asset.kind === filter)),
    [assets, filter],
  );

  return (
    <aside className="media-panel">
      <div className="panel-head">
        <div>
          <span className="panel-kicker">LOCAL LIBRARY</span>
          <h2>素材库</h2>
        </div>
        <span className="panel-count">{assets.length}</span>
      </div>

      <div className="media-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={importing}
          onClick={() => importFromPicker('files')}
          title="导入视频、音频或图片"
        >
          {importing ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
          <span>导入素材</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={importing || !demoAvailable || hasTimelineContent}
          onClick={() => loadDemoProject()}
          title={hasTimelineContent ? '示例作品仅可载入空时间线（当前时间线已有内容，可直接用示例片库）' : '载入示例素材并自动编排一个示例作品'}
        >
          <Sparkles size={14} />
          <span>示例作品</span>
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={importing}
          onClick={() => importDemoLibrary()}
          title="载入示例片库（只导入素材）"
          aria-label="载入示例片库"
        >
          <Clapperboard size={16} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={importing}
          onClick={() => importFromPicker('folder')}
          title="导入整个文件夹"
          aria-label="导入整个文件夹"
        >
          <FolderPlus size={16} />
        </button>
      </div>

      {importing && (
        <div className="import-strip" role="status">
          <div className="import-strip-top">
            <LoaderCircle size={13} className="spin" />
            <span>
              {importProgress && importProgress.total > 0
                ? `正在分析素材 ${importProgress.done}/${importProgress.total}`
                : '正在准备导入…'}
            </span>
          </div>
          <div className="import-strip-name">{importProgress?.name || '读取媒体信息与封面'}</div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: importProgress && importProgress.total > 0
                  ? `${Math.max(4, Math.round((importProgress.done / importProgress.total) * 100))}%`
                  : '18%',
              }}
            />
          </div>
        </div>
      )}

      <div className="filter-row">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`filter-chip ${filter === item.id ? 'active' : ''}`}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
            <span>{counts[item.id]}</span>
          </button>
        ))}
      </div>

      <div className="assets-scroll">
        {visible.length === 0 ? (
          <div className="library-empty">
            <div className="library-empty-icon">
              <FolderPlus size={21} />
            </div>
            <strong>{assets.length === 0 ? '素材库还是空的' : '这个分类下还没有素材'}</strong>
            <p>
              {assets.length === 0
                ? '导入本地视频、音频或图片；也可以先载入示例片库看看。'
                : '换一个分类看看，或继续导入新素材。'}
            </p>
            {assets.length === 0 && (
              <div className="library-empty-actions">
                <button type="button" className="btn btn-secondary btn-sm" disabled={!demoAvailable || importing} onClick={() => importDemoLibrary()}>
                  <Clapperboard size={14} />
                  示例片库
                </button>
                <button type="button" className="btn btn-subtle btn-sm" disabled={importing} onClick={() => importFromPicker('files')}>
                  <Upload size={14} />
                  导入
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="asset-grid">
            {visible.map((asset) => (
              <button
                key={asset.id}
                type="button"
                className="asset-card"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData('application/x-yingjian-asset', asset.id);
                  event.dataTransfer.setData('text/plain', asset.name);
                  event.dataTransfer.effectAllowed = 'copy';
                  const art = event.currentTarget.querySelector('.asset-art');
                  if (art) event.dataTransfer.setDragImage(art, 56, 36);
                  setDraggingAssetId(asset.id);
                }}
                onDragEnd={() => setDraggingAssetId(null)}
                onClick={() => addAssetToTimeline(asset.id)}
                title={`${asset.name}\n${KIND_LABEL[asset.kind]} · ${asset.kind === 'image' ? `${asset.width ?? '?'}×${asset.height ?? '?'}` : formatDuration(asset.duration)} · ${formatBytes(asset.size)}\n点击添加，或拖到时间线轨道`}
              >
                <AssetArtwork asset={asset} />
                <div className="asset-card-body">
                  <strong>{asset.name}</strong>
                  <div className="asset-meta">
                    <span>{asset.kind === 'video' ? <Film size={11} /> : asset.kind === 'audio' ? <Music size={11} /> : <FileImage size={11} />}</span>
                    <span>{asset.kind === 'image' ? '静态图片' : formatDuration(asset.duration)}</span>
                    {asset.kind === 'image' && asset.width && asset.height && <span>{asset.width}×{asset.height}</span>}
                  </div>
                </div>
                <span className="asset-add-hint" aria-hidden="true">
                  <Plus size={13} />
                </span>
              </button>
            ))}
          </div>
        )}
        <p className="media-footer-note">点击素材卡片即可加入时间线，也可直接拖到对应轨道 · 支持把文件拖进窗口导入</p>
      </div>
    </aside>
  );
}
