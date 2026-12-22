import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimecode, getProjectDuration } from '../../shared/timeline';
import { useEditorStore } from '../store';

export function Transport() {
  const project = useEditorStore((state) => state.project);
  const playhead = useEditorStore((state) => state.playhead);
  const playing = useEditorStore((state) => state.playing);
  const masterVolume = useEditorStore((state) => state.masterVolume);
  const masterMuted = useEditorStore((state) => state.masterMuted);
  const togglePlay = useEditorStore((state) => state.togglePlay);
  const seekTo = useEditorStore((state) => state.seekTo);
  const setMasterVolume = useEditorStore((state) => state.setMasterVolume);
  const toggleMasterMute = useEditorStore((state) => state.toggleMasterMute);

  const duration = getProjectDuration(project);
  const fps = project.settings.fps;
  const disabled = duration <= 0.02;
  const progress = duration > 0 ? Math.max(0, Math.min(100, (playhead / duration) * 100)) : 0;

  return (
    <div className="transport">
      <div className="transport-time">
        <span className="time-caption">TIMECODE</span>
        <div className="timecode-row">
          <strong>{formatTimecode(playhead, fps)}</strong>
          <span className="timecode-sep">/</span>
          <span>{formatTimecode(duration, fps)}</span>
        </div>
      </div>

      <div className="transport-controls">
        <button
          type="button"
          className="transport-skip"
          disabled={disabled}
          onClick={() => seekTo(playhead - 1)}
          title="后退 1 秒（←）"
          aria-label="后退 1 秒"
        >
          <SkipBack size={17} />
        </button>
        <button
          type="button"
          className={`transport-play ${playing ? 'is-playing' : ''}`}
          disabled={disabled}
          onClick={togglePlay}
          title={playing ? '暂停（空格）' : '播放（空格）'}
          aria-label={playing ? '暂停' : '播放'}
        >
          {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
        </button>
        <button
          type="button"
          className="transport-skip"
          disabled={disabled}
          onClick={() => seekTo(playhead + 1)}
          title="前进 1 秒（→ 或 Shift+→）"
          aria-label="前进 1 秒"
        >
          <SkipForward size={17} />
        </button>
      </div>

      <div className="transport-volume">
        <button
          type="button"
          className="icon-btn volume-btn"
          onClick={toggleMasterMute}
          title={masterMuted ? '取消静音' : '静音预览'}
          aria-label={masterMuted ? '取消静音' : '静音预览'}
        >
          {masterMuted || masterVolume <= 0.001 ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <input
          className="range range-volume"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round((masterMuted ? 0 : masterVolume) * 100)}
          aria-label="预览音量"
          onChange={(event) => {
            const value = Number(event.target.value) / 100;
            if (masterMuted && value > 0) toggleMasterMute();
            setMasterVolume(value);
          }}
        />
        <span className="volume-value">{Math.round((masterMuted ? 0 : masterVolume) * 100)}</span>
      </div>

      <div className="transport-progress" aria-hidden="true">
        <div style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}
