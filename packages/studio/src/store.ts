import { create } from 'zustand';
import type {
  AsrStatus,
  Bootstrap,
  ImportProgress,
  ImportResult,
  MediaAsset,
  Project,
  SubtitleCue,
  Track,
} from '@yingjian/platform';
import {
  activeVisualClip,
  assetById,
  clamp,
  createDefaultProject,
  createDefaultTracks,
  DEFAULT_SUBTITLE_TRACK_ID,
  DEFAULT_VIDEO_TRACK_ID,
  getProjectDuration,
  makeId,
  normalizeCues,
  primaryVideoTrack,
  roundTime,
  roundToFrame,
  sanitizeProject,
  visualClips,
} from '@yingjian/platform';
import { api, errorMessage } from './api';
import {
  audioTracks,
  clipsOnTrack,
  DEFAULT_IMAGE_CLIP_DURATION,
  firstFreeStartAfter,
  hasOverlapAt,
  MAX_AUDIO_TRACKS,
  MAX_VIDEO_TRACKS,
  nearestFreeStart,
  orderedTracks,
} from './timelineOps';

export type Selection = { type: 'clip'; id: string } | { type: 'cue'; id: string } | null;
export interface AddAssetOptions {
  trackId?: string;
  start?: number;
}
export type InspectorTab = 'properties' | 'subtitles';
export type ModalKind = 'asr' | 'export' | null;
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'unsaved' | 'error';
export type ToastKind = 'info' | 'success' | 'error';

export interface ToastState {
  id: number;
  message: string;
  kind: ToastKind;
}

export interface EditOptions {
  selection?: Selection;
  playhead?: number;
  inspectorTab?: InspectorTab;
  pause?: boolean;
}

export interface SubtitleApplyOptions {
  selectFirst?: boolean;
  seekFirst?: boolean;
  toast?: string;
  inspectorTab?: InspectorTab;
}

export interface CueTimingResult {
  ok: boolean;
  message?: string;
}

export interface EditorState {
  project: Project;
  ready: boolean;
  initError: string | null;
  asrStatus: AsrStatus | null;
  tools: Bootstrap['tools'];
  demoAvailable: boolean;
  libraryPath: string;
  appVersion: string;
  selection: Selection;
  playhead: number;
  playing: boolean;
  seekVersion: number;
  zoom: number;
  snap: boolean;
  masterVolume: number;
  masterMuted: boolean;
  inspectorTab: InspectorTab;
  modal: ModalKind;
  toast: ToastState | null;
  past: Project[];
  future: Project[];
  gestureBase: Project | null;
  saveStatus: SaveStatus;
  dirty: boolean;
  lastSavedAt: number | null;
  closePromptOpen: boolean;
  importing: boolean;
  importProgress: ImportProgress | null;
  draggingAssetId: string | null;
  recoveredFromBackup: boolean;

  init: (bootstrap: Bootstrap) => void;
  applyImportedProject: (project: Project, savedAt?: number, missingAssets?: string[]) => void;
  saveCurrent: (options?: { silent?: boolean }) => Promise<boolean>;
  setClosePromptOpen: (open: boolean) => void;
  setInitError: (message: string) => void;
  showToast: (message: string, kind?: ToastKind) => void;
  dismissToast: (id?: number) => void;
  setModal: (modal: ModalKind) => void;
  closeModal: () => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setSelection: (selection: Selection) => void;
  seekTo: (time: number) => void;
  setPlayheadPlayback: (time: number) => void;
  togglePlay: () => void;
  pause: () => void;
  setPlaying: (playing: boolean) => void;
  setZoom: (zoom: number) => void;
  setSnap: (snap: boolean) => void;
  setMasterVolume: (volume: number) => void;
  toggleMasterMute: () => void;
  setImportProgress: (progress: ImportProgress | null) => void;
  setDraggingAssetId: (assetId: string | null) => void;

  editProject: (mutator: (project: Project) => void, options?: EditOptions) => void;
  previewEdit: (mutator: (project: Project) => void) => void;
  beginGesture: () => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;

  addAssetToTimeline: (assetId: string, options?: AddAssetOptions) => void;
  addVideoTrack: () => void;
  removeVideoTrack: (trackId: string) => void;
  addAudioTrack: () => void;
  removeAudioTrack: (trackId: string) => void;
  renameTrack: (trackId: string, name: string) => void;
  toggleTrackMute: (trackId: string) => void;
  toggleTrackLock: (trackId: string) => void;
  splitAtPlayhead: () => boolean;
  duplicateSelection: () => boolean;
  trimClipToPlayhead: (edge: 'start' | 'end') => boolean;
  setClipSpeed: (clipId: string, speed: number) => void;
  removeSelection: () => void;
  removeCue: (cueId: string) => void;
  setCueTiming: (cueId: string, start: number, end: number) => CueTimingResult;
  applySubtitles: (cues: SubtitleCue[], options?: SubtitleApplyOptions) => void;
  setProjectName: (name: string) => void;
  clearTimeline: () => void;
  newProject: () => void;
  buildDemoTimeline: () => void;
  importFromPicker: (kind: 'files' | 'folder') => Promise<void>;
  importPaths: (paths: string[]) => Promise<void>;
  importDemoLibrary: () => Promise<void>;
  loadDemoProject: () => Promise<void>;
}

const MAX_HISTORY = 120;
let activeSave: Promise<boolean> | null = null;
const MIN_CLIP_DURATION = 0.05;

function nextAudioTrackName(project: Project): string {
  const used = new Set(project.tracks.map((track) => track.name));
  let index = 1;
  while (used.has(`音频 ${index}`)) index += 1;
  return `音频 ${index}`;
}

function insertBeforeSubtitles(project: Project, track: Track): void {
  const subtitleIndex = project.tracks.findIndex((item) => item.kind === 'subtitle');
  if (subtitleIndex >= 0) project.tracks.splice(subtitleIndex, 0, track);
  else project.tracks.push(track);
}

function nextVideoTrackName(project: Project): string {
  const used = new Set(project.tracks.map((track) => track.name));
  let index = 1;
  while (used.has(`叠加画面 ${index}`)) index += 1;
  return `叠加画面 ${index}`;
}

/** New overlay video tracks are inserted above all existing video tracks (top of the stack). */
function insertVideoTrack(project: Project, track: Track): void {
  const firstVideoIndex = project.tracks.findIndex((item) => item.kind === 'video');
  if (firstVideoIndex >= 0) project.tracks.splice(firstVideoIndex, 0, track);
  else project.tracks.unshift(track);
}

function cloneProject(project: Project): Project {
  return structuredClone(project);
}

function ensureSelection(selection: Selection, project: Project): Selection {
  if (!selection) return null;
  if (selection.type === 'clip' && !project.clips.some((clip) => clip.id === selection.id)) return null;
  if (selection.type === 'cue' && !project.subtitles.some((cue) => cue.id === selection.id)) return null;
  return selection;
}

export const useEditorStore = create<EditorState>()((set, get) => {
  const showToast = (message: string, kind: ToastKind = 'info') => {
    set({ toast: { id: Date.now() + Math.random(), message, kind } });
  };

  const commitEdit = (mutator: (project: Project) => void, options?: EditOptions) => {
    const state = get();
    const previous = state.project;
    const draft = cloneProject(previous);
    mutator(draft);
    draft.updatedAt = Date.now();
    const past = [...state.past, previous].slice(-MAX_HISTORY);
    const requestedSelection = options && options.selection !== undefined ? options.selection : state.selection;
    let selection = ensureSelection(requestedSelection, draft);
    if (options?.selection !== undefined && requestedSelection && !selection) {
      selection = ensureSelection(state.selection, draft);
    }
    const duration = getProjectDuration(draft);
    let playhead = state.playhead;
    let seekVersion = state.seekVersion;
    if (options?.playhead !== undefined) {
      playhead = clamp(options.playhead, 0, duration);
      seekVersion += 1;
    } else if (playhead > duration) {
      playhead = duration;
      seekVersion += 1;
    }
    const playing = duration <= 0.001 ? false : options?.pause ? false : state.playing;
    const inspectorTab = selection?.type === 'cue'
      ? 'subtitles'
      : (options?.inspectorTab ?? state.inspectorTab);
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

  const applyImportedAssets = (result: ImportResult, silent = false): number => {
    const fresh = result.assets;
    if (fresh.length > 0) {
      const state = get();
      const next = cloneProject(state.project);
      next.assets.push(...fresh);
      next.updatedAt = Date.now();
      set({
        project: next,
        past: [...state.past, state.project].slice(-MAX_HISTORY),
        future: [],
        dirty: true,
        saveStatus: 'unsaved',
      });
    }
    if (!silent) {
      if (result.assets.length > 0) {
        const extra: string[] = [];
        if (result.skipped > 0) extra.push(`跳过 ${result.skipped} 个重复素材`);
        if (result.errors.length > 0) extra.push(`${result.errors.length} 个文件失败`);
        showToast(
          `已导入 ${result.assets.length} 个素材${extra.length ? ` · ${extra.join(' · ')}` : ''}`,
          result.errors.length > 0 ? 'info' : 'success',
        );
      } else if (result.errors.length > 0) {
        showToast(`导入失败：${result.errors[0].message}`, 'error');
      } else if (result.skipped > 0) {
        showToast('这些素材已经在片库中', 'info');
      } else {
        showToast('没有可导入的素材', 'info');
      }
    }
    return fresh.length;
  };

  const stateCreator: EditorState = {
    project: createDefaultProject(),
    ready: false,
    initError: null,
    asrStatus: null,
    tools: { ffmpeg: false, ffprobe: false, whisper: false },
    demoAvailable: false,
    libraryPath: '',
    appVersion: '',
    selection: null,
    playhead: 0,
    playing: false,
    seekVersion: 0,
    zoom: 72,
    snap: true,
    masterVolume: 0.85,
    masterMuted: false,
    inspectorTab: 'properties',
    modal: null,
    toast: null,
    past: [],
    future: [],
    gestureBase: null,
    saveStatus: 'idle',
    dirty: false,
    lastSavedAt: null,
    closePromptOpen: false,
    importing: false,
    importProgress: null,
    draggingAssetId: null,
    recoveredFromBackup: false,

    init: (bootstrap) => {
      const project = sanitizeProject(bootstrap.project);
      const firstVisual = visualClips(project)[0];
      const initialPlayhead = firstVisual && !activeVisualClip(project, 0) ? firstVisual.start : 0;
      set({
        project,
        ready: true,
        initError: null,
        asrStatus: bootstrap.asr,
        tools: bootstrap.tools,
        demoAvailable: bootstrap.demoAvailable,
        libraryPath: bootstrap.libraryPath,
        appVersion: bootstrap.version,
        selection: null,
        playhead: initialPlayhead,
        playing: false,
        seekVersion: get().seekVersion + 1,
        past: [],
        future: [],
        gestureBase: null,
        inspectorTab: 'properties',
        modal: null,
        dirty: false,
        saveStatus: 'saved',
        lastSavedAt: project.updatedAt,
        closePromptOpen: false,
        recoveredFromBackup: Boolean(bootstrap.recoveredFromBackup),
      });
      if (bootstrap.recoveredFromBackup) {
        showToast('检测到损坏的项目文件，已备份并载入新的项目。', 'info');
      }
    },

    applyImportedProject: (project, savedAt, missingAssets) => {
      const imported = sanitizeProject(project);
      const firstVisual = visualClips(imported)[0];
      const initialPlayhead = firstVisual && !activeVisualClip(imported, 0) ? firstVisual.start : 0;
      const stamp = savedAt ?? Date.now();
      set({
        project: imported,
        selection: null,
        playhead: initialPlayhead,
        playing: false,
        seekVersion: get().seekVersion + 1,
        past: [],
        future: [],
        gestureBase: null,
        inspectorTab: 'properties',
        modal: null,
        closePromptOpen: false,
        dirty: false,
        saveStatus: 'saved',
        lastSavedAt: stamp,
        draggingAssetId: null,
      });
      if (missingAssets && missingAssets.length > 0) {
        const names = missingAssets.slice(0, 3).join('、');
        showToast(
          `已导入项目「${imported.name}」，但有 ${missingAssets.length} 个素材文件找不到（${names}${missingAssets.length > 3 ? ' 等' : ''}），请重新导入素材。`,
          'info',
        );
      } else {
        showToast(`已导入项目「${imported.name}」，共 ${imported.assets.length} 个素材`, 'success');
      }
    },

    saveCurrent: async (options) => {
      const state = get();
      if (!state.dirty && state.saveStatus !== 'error') return true;
      if (activeSave) return activeSave;
      const task = (async () => {
        set({ saveStatus: 'saving' });
        try {
          // If edits keep arriving while a save is in flight, save the newest snapshot.
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const snapshot = get().project;
            const result = await api.saveProject(snapshot);
            if (get().project === snapshot) {
              set({ dirty: false, saveStatus: 'saved', lastSavedAt: result.savedAt });
              if (!options?.silent) showToast('项目已保存', 'success');
              return true;
            }
          }
          set({ saveStatus: 'unsaved' });
          showToast('项目在保存期间仍在变化，请再保存一次。', 'error');
          return false;
        } catch (error) {
          set({ saveStatus: 'error' });
          showToast(`保存失败：${errorMessage(error)}`, 'error');
          return false;
        }
      })();
      activeSave = task;
      try {
        return await task;
      } finally {
        activeSave = null;
      }
    },

    setClosePromptOpen: (open) => set({ closePromptOpen: open }),

    setInitError: (message) => set({ initError: message, ready: true }),

    showToast: (message, kind = 'info') => showToast(message, kind),
    dismissToast: (id) => {
      const current = get().toast;
      if (!current) return;
      if (id === undefined || current.id === id) set({ toast: null });
    },

    setModal: (modal) => {
      const state = get();
      if (modal && state.playing) set({ playing: false });
      set({ modal });
    },
    closeModal: () => set({ modal: null }),
    setInspectorTab: (tab) => set({ inspectorTab: tab }),
    setSelection: (selection) => {
      set({
        selection,
        inspectorTab: selection?.type === 'cue'
          ? 'subtitles'
          : selection?.type === 'clip'
            ? 'properties'
            : get().inspectorTab,
      });
    },

    seekTo: (time) => {
      const duration = getProjectDuration(get().project);
      const next = clamp(Number.isFinite(time) ? time : 0, 0, duration);
      set({ playhead: next, seekVersion: get().seekVersion + 1 });
    },
    setPlayheadPlayback: (time) => set({ playhead: Math.max(0, time) }),
    togglePlay: () => {
      const state = get();
      const duration = getProjectDuration(state.project);
      if (duration <= 0.02) {
        showToast('时间线还是空的，先添加素材吧。', 'info');
        return;
      }
      if (state.playing) {
        set({ playing: false });
        return;
      }
      let start = state.playhead;
      if (start >= duration - 0.01) start = 0;
      set({ playing: true, playhead: start, seekVersion: state.seekVersion + 1 });
    },
    pause: () => set({ playing: false }),
    setPlaying: (playing) => {
      const duration = getProjectDuration(get().project);
      if (playing && duration <= 0.02) {
        set({ playing: false });
        return;
      }
      set({ playing });
    },
    setZoom: (zoom) => set({ zoom: clamp(zoom, 20, 260) }),
    setSnap: (snap) => set({ snap }),
    setMasterVolume: (volume) => set({ masterVolume: clamp(volume, 0, 1), ...(volume > 0 ? { masterMuted: false } : {}) }),
    toggleMasterMute: () => set({ masterMuted: !get().masterMuted }),
    setImportProgress: (progress) => set({ importProgress: progress }),
    setDraggingAssetId: (assetId) => set({ draggingAssetId: assetId }),

    editProject: (mutator, options) => commitEdit(mutator, options),
    previewEdit: (mutator) => previewEdit(mutator),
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
    undo: () => {
      const state = get();
      if (state.gestureBase || state.past.length === 0) return;
      const previous = state.past[state.past.length - 1];
      const draft = cloneProject(previous);
      const duration = getProjectDuration(draft);
      const selection = ensureSelection(state.selection, draft);
      const playhead = Math.min(state.playhead, duration);
      set({
        project: draft,
        past: state.past.slice(0, -1),
        future: [state.project, ...state.future].slice(0, MAX_HISTORY),
        selection,
        playhead,
        playing: duration <= 0.001 ? false : state.playing,
        seekVersion: state.seekVersion + 1,
        gestureBase: null,
        inspectorTab: selection?.type === 'cue' ? 'subtitles' : state.inspectorTab,
        dirty: true,
        saveStatus: 'unsaved',
      });
    },
    redo: () => {
      const state = get();
      if (state.gestureBase || state.future.length === 0) return;
      const next = state.future[0];
      const draft = cloneProject(next);
      const duration = getProjectDuration(draft);
      const selection = ensureSelection(state.selection, draft);
      const playhead = Math.min(state.playhead, duration);
      set({
        project: draft,
        past: [...state.past, state.project].slice(-MAX_HISTORY),
        future: state.future.slice(1),
        selection,
        playhead,
        playing: duration <= 0.001 ? false : state.playing,
        seekVersion: state.seekVersion + 1,
        gestureBase: null,
        inspectorTab: selection?.type === 'cue' ? 'subtitles' : state.inspectorTab,
        dirty: true,
        saveStatus: 'unsaved',
      });
    },

    addAssetToTimeline: (assetId, options) => {
      const state = get();
      const asset = assetById(state.project, assetId);
      if (!asset) {
        showToast('素材不存在，可能已被移除。', 'error');
        return;
      }
      const fps = state.project.settings.fps;
      const requestedStart = options?.start ?? state.playhead;
      const desiredStart = roundToFrame(clamp(Number.isFinite(requestedStart) ? requestedStart : 0, 0, 24 * 3600), fps);
      const duration = asset.kind === 'image' ? DEFAULT_IMAGE_CLIP_DURATION : Math.max(0.1, roundTime(asset.duration));
      const clipId = makeId('clip');
      let addedTrackName: string | null = null;
      const requestedTrack = options?.trackId
        ? state.project.tracks.find((track) => track.id === options.trackId)
        : undefined;

      if (asset.kind === 'video' || asset.kind === 'image') {
        const targetTrack = requestedTrack?.kind === 'video' ? requestedTrack : primaryVideoTrack(state.project);
        if (targetTrack.locked) {
          showToast(`画面轨「${targetTrack.name}」已锁定，请先解锁后再添加素材。`, 'info');
          return;
        }
      } else if (asset.kind === 'audio') {
        if (requestedTrack?.kind === 'audio' && requestedTrack.locked) {
          showToast(`音轨「${requestedTrack.name}」已锁定，请先解锁后再添加音频。`, 'info');
          return;
        }
        if (requestedTrack?.kind !== 'audio') {
          const currentAudio = audioTracks(state.project);
          if (currentAudio.length >= MAX_AUDIO_TRACKS && currentAudio.every((track) => track.locked)) {
            showToast('音频轨均已锁定，请先解锁后再添加音频。', 'info');
            return;
          }
        }
      }

      commitEdit((draft) => {
        if (draft.clips.some((clip) => clip.id === clipId)) return;
        if (asset.kind === 'video' || asset.kind === 'image') {
          let videoTrack = requestedTrack?.kind === 'video'
            ? draft.tracks.find((track) => track.id === requestedTrack.id)
            : undefined;
          if (!videoTrack) videoTrack = primaryVideoTrack(draft);
          if (!draft.tracks.some((track) => track.id === videoTrack.id)) draft.tracks.unshift(videoTrack);
          const start = nearestFreeStart(draft.clips, videoTrack.id, desiredStart, duration);
          draft.clips.push({
            id: clipId,
            assetId: asset.id,
            trackId: videoTrack.id,
            start,
            duration,
            sourceStart: 0,
            speed: 1,
            volume: 1,
            muted: false,
            fit: 'contain',
          });
        } else {
          const tracks = audioTracks(draft);
          let target = requestedTrack?.kind === 'audio'
            ? tracks.find((track) => track.id === requestedTrack.id)
            : undefined;
          if (!target) {
            target = tracks.find((track) => !track.locked && !hasOverlapAt(draft, track.id, desiredStart, duration));
          }
          if (!target) {
            if (tracks.length < MAX_AUDIO_TRACKS) {
              addedTrackName = nextAudioTrackName(draft);
              target = { id: makeId('track'), kind: 'audio', name: addedTrackName };
              insertBeforeSubtitles(draft, target);
            } else {
              target = tracks.find((track) => !track.locked) ?? tracks[0];
            }
          }
          const start = nearestFreeStart(draft.clips, target.id, desiredStart, duration);
          draft.clips.push({
            id: clipId,
            assetId: asset.id,
            trackId: target.id,
            start,
            duration,
            sourceStart: 0,
            speed: 1,
            volume: 1,
            muted: false,
          });
        }
      }, { selection: { type: 'clip', id: clipId }, inspectorTab: 'properties' });

      if (addedTrackName && asset.kind === 'audio') {
        showToast(`已新增音轨「${addedTrackName}」`, 'info');
      }
    },

    addVideoTrack: () => {
      const current = get().project;
      const videos = current.tracks.filter((track) => track.kind === 'video');
      if (videos.length >= MAX_VIDEO_TRACKS) {
        showToast(`最多支持 ${MAX_VIDEO_TRACKS} 条画面轨（含主画面轨），可先删除叠加画面轨。`, 'info');
        return;
      }
      const name = nextVideoTrackName(current);
      commitEdit((draft) => {
        insertVideoTrack(draft, { id: makeId('track'), kind: 'video', name });
      });
      showToast(`已新增叠加画面轨「${name}」（位于画面轨最上层）`, 'success');
    },

    removeVideoTrack: (trackId) => {
      const state = get();
      const track = state.project.tracks.find((item) => item.id === trackId && item.kind === 'video');
      if (!track) return;
      if (track.id === primaryVideoTrack(state.project).id) {
        showToast('主画面轨不能删除，可删除叠加画面轨。', 'info');
        return;
      }
      if (track.locked) {
        showToast('轨道已锁定，请先解锁后再删除。', 'info');
        return;
      }
      const clipCount = state.project.clips.filter((clip) => clip.trackId === trackId).length;
      const selectedClipRemoved = state.selection?.type === 'clip'
        && state.project.clips.some((clip) => clip.id === state.selection?.id && clip.trackId === trackId);
      commitEdit((draft) => {
        draft.clips = draft.clips.filter((clip) => clip.trackId !== trackId);
        draft.tracks = draft.tracks.filter((item) => item.id !== trackId);
      }, selectedClipRemoved ? { selection: null, pause: true } : { pause: state.playing && clipCount > 0 });
    },

    addAudioTrack: () => {
      const current = get().project;
      if (audioTracks(current).length >= MAX_AUDIO_TRACKS) {
        showToast(`最多支持 ${MAX_AUDIO_TRACKS} 条音频轨，可先删除空音轨或复用现有轨道。`, 'info');
        return;
      }
      const name = nextAudioTrackName(current);
      commitEdit((draft) => {
        insertBeforeSubtitles(draft, { id: makeId('track'), kind: 'audio', name });
      });
      showToast(`已新增音轨「${name}」`, 'success');
    },

    removeAudioTrack: (trackId) => {
      const state = get();
      const track = state.project.tracks.find((item) => item.id === trackId && item.kind === 'audio');
      if (!track) return;
      if (track.locked) {
        showToast('轨道已锁定，请先解锁后再删除。', 'info');
        return;
      }
      const clipCount = state.project.clips.filter((clip) => clip.trackId === trackId).length;
      const selectedClipRemoved = state.selection?.type === 'clip'
        && state.project.clips.some((clip) => clip.id === state.selection?.id && clip.trackId === trackId);
      commitEdit((draft) => {
        draft.clips = draft.clips.filter((clip) => clip.trackId !== trackId);
        draft.tracks = draft.tracks.filter((item) => item.id !== trackId);
      }, selectedClipRemoved ? { selection: null, pause: true } : { pause: state.playing && clipCount > 0 });
    },

    renameTrack: (trackId, name) => {
      const state = get();
      const track = state.project.tracks.find((item) => item.id === trackId);
      if (!track) return;
      const next = (name || '').trim().slice(0, 24);
      if (!next) {
        showToast('轨道名称不能为空。', 'info');
        return;
      }
      if (next === track.name) return;
      commitEdit((draft) => {
        const target = draft.tracks.find((item) => item.id === trackId);
        if (target) target.name = next;
      });
    },

    toggleTrackMute: (trackId) => {
      const state = get();
      const track = state.project.tracks.find((item) => item.id === trackId);
      if (!track || track.kind === 'subtitle') return;
      const nextMuted = !track.muted;
      commitEdit((draft) => {
        const target = draft.tracks.find((item) => item.id === trackId);
        if (target) target.muted = nextMuted;
      });
      showToast(nextMuted ? `已静音轨道「${track.name}」` : `已取消静音「${track.name}」`, 'info');
    },

    toggleTrackLock: (trackId) => {
      const state = get();
      const track = state.project.tracks.find((item) => item.id === trackId);
      if (!track || track.kind === 'subtitle') return;
      const nextLocked = !track.locked;
      commitEdit((draft) => {
        const target = draft.tracks.find((item) => item.id === trackId);
        if (target) target.locked = nextLocked;
      });
      showToast(nextLocked ? `已锁定轨道「${track.name}」` : `已解锁轨道「${track.name}」`, 'info');
    },

    splitAtPlayhead: () => {
      const state = get();
      const fps = state.project.settings.fps;
      const t = roundToFrame(state.playhead, fps);
      const trackById = new Map(state.project.tracks.map((track) => [track.id, track]));
      const candidates = state.project.clips.filter(
        (clip) => !trackById.get(clip.trackId)?.locked
          && t > clip.start + MIN_CLIP_DURATION
          && t < clip.start + clip.duration - MIN_CLIP_DURATION,
      );
      if (candidates.length === 0) return false;
      const selectedCandidate = state.selection?.type === 'clip'
        ? candidates.find((clip) => clip.id === state.selection?.id)
        : undefined;
      const trackOrder = new Map(orderedTracks(state.project).map((track, index) => [track.id, index]));
      candidates.sort((a, b) => {
        const orderA = trackOrder.get(a.trackId) ?? 99;
        const orderB = trackOrder.get(b.trackId) ?? 99;
        return orderA - orderB || a.start - b.start;
      });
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

    duplicateSelection: () => {
      const state = get();
      if (state.selection?.type !== 'clip') return false;
      const clip = state.project.clips.find((item) => item.id === state.selection?.id);
      if (!clip) return false;
      if (state.project.tracks.find((track) => track.id === clip.trackId)?.locked) {
        showToast('轨道已锁定，无法复制片段。', 'info');
        return false;
      }
      const newId = makeId('clip');
      const start = firstFreeStartAfter(state.project.clips, clip.trackId, clip.start + clip.duration, clip.duration, clip.id);
      commitEdit((draft) => {
        draft.clips.push({ ...clip, id: newId, start });
      }, { selection: { type: 'clip', id: newId }, inspectorTab: 'properties' });
      return true;
    },

    trimClipToPlayhead: (edge) => {
      const state = get();
      if (state.selection?.type !== 'clip') return false;
      const clip = state.project.clips.find((item) => item.id === state.selection?.id);
      if (!clip) return false;
      const asset = assetById(state.project, clip.assetId);
      if (!asset) return false;
      if (state.project.tracks.find((track) => track.id === clip.trackId)?.locked) {
        showToast('轨道已锁定，无法修剪片段。', 'info');
        return false;
      }
      const fps = state.project.settings.fps;
      const t = roundToFrame(state.playhead, fps);
      const clipEnd = clip.start + clip.duration;
      if (edge === 'start') {
        if (t <= clip.start + 0.01 || t >= clipEnd - MIN_CLIP_DURATION) return false;
        const previousEnd = Math.max(
          0,
          ...clipsOnTrack(state.project.clips, clip.trackId, clip.id)
            .filter((other) => other.start + other.duration <= clip.start + 1e-4)
            .map((other) => other.start + other.duration),
        );
        const newStart = clamp(t, previousEnd, clipEnd - MIN_CLIP_DURATION);
        if (newStart - clip.start < 0.01) return false;
        const delta = newStart - clip.start;
        const duration = roundToFrame(clipEnd - newStart, fps);
        if (duration < MIN_CLIP_DURATION) return false;
        const sourceStart = asset.kind === 'image' ? clip.sourceStart : clip.sourceStart + delta * clip.speed;
        commitEdit((draft) => {
          const target = draft.clips.find((item) => item.id === clip.id);
          if (!target) return;
          target.start = clip.start + (clipEnd - newStart - duration);
          target.duration = duration;
          target.sourceStart = sourceStart;
        });
        return true;
      }
      if (t <= clip.start + MIN_CLIP_DURATION || t >= clipEnd - 0.01) return false;
      const nextStart = Math.min(
        Infinity,
        ...clipsOnTrack(state.project.clips, clip.trackId, clip.id)
          .filter((other) => other.start >= clipEnd - 1e-4)
          .map((other) => other.start),
      );
      let maxDuration = Infinity;
      if (asset.kind === 'video' || asset.kind === 'audio') {
        maxDuration = Math.max(MIN_CLIP_DURATION, (asset.duration - clip.sourceStart) / clip.speed);
      }
      const desiredDuration = roundToFrame(t - clip.start, fps);
      const duration = Math.min(desiredDuration, maxDuration, nextStart - clip.start);
      if (clip.duration - duration < 0.01) return false;
      commitEdit((draft) => {
        const target = draft.clips.find((item) => item.id === clip.id);
        if (target) target.duration = Math.max(MIN_CLIP_DURATION, duration);
      });
      return true;
    },

    setClipSpeed: (clipId, speed) => {
      const state = get();
      const clip = state.project.clips.find((item) => item.id === clipId);
      if (!clip) return;
      const asset = assetById(state.project, clip.assetId);
      if (!asset || asset.kind === 'image') return;
      if (state.project.tracks.find((track) => track.id === clip.trackId)?.locked) {
        showToast('轨道已锁定，无法修改片段速度。', 'info');
        return;
      }
      const nextSpeed = Math.round(clamp(speed, 0.25, 4) * 100) / 100;
      const remaining = Math.max(0, asset.duration - clip.sourceStart);
      const maxDuration = remaining / nextSpeed;
      const duration = roundToFrame(Math.min(clip.duration, maxDuration), state.project.settings.fps);
      if (duration < MIN_CLIP_DURATION) {
        showToast('素材剩余长度不足，无法使用该速度。', 'error');
        return;
      }
      if (Math.abs(nextSpeed - clip.speed) < 0.001 && Math.abs(duration - clip.duration) < 0.001) return;
      commitEdit((draft) => {
        const target = draft.clips.find((item) => item.id === clipId);
        if (!target) return;
        target.speed = nextSpeed;
        target.duration = duration;
      });
    },

    removeSelection: () => {
      const state = get();
      if (!state.selection) return;
      const selection = state.selection;
      if (selection.type === 'clip') {
        const clip = state.project.clips.find((item) => item.id === selection.id);
        if (clip && state.project.tracks.find((track) => track.id === clip.trackId)?.locked) {
          showToast('轨道已锁定，请先解锁后再删除片段。', 'info');
          return;
        }
        commitEdit((draft) => {
          const target = draft.clips.find((clip) => clip.id === selection.id);
          if (!target) return;
          const track = draft.tracks.find((item) => item.id === target.trackId);
          draft.clips = draft.clips.filter((clip) => clip.id !== selection.id);
          // Deleting the last clip of an audio track also removes that empty lane.
          if (track?.kind === 'audio' && !draft.clips.some((clip) => clip.trackId === target.trackId)) {
            draft.tracks = draft.tracks.filter((item) => item.id !== target.trackId);
          }
        }, { selection: null });
      } else {
        commitEdit((draft) => {
          draft.subtitles = draft.subtitles.filter((cue) => cue.id !== selection.id);
        }, { selection: null });
      }
    },

    removeCue: (cueId) => {
      const state = get();
      const wasSelected = state.selection?.type === 'cue' && state.selection.id === cueId;
      commitEdit((draft) => {
        draft.subtitles = draft.subtitles.filter((cue) => cue.id !== cueId);
      }, wasSelected ? { selection: null } : undefined);
    },

    setCueTiming: (cueId, start, end) => {
      const state = get();
      const cue = state.project.subtitles.find((item) => item.id === cueId);
      if (!cue) return { ok: false, message: '字幕不存在' };
      const s = roundTime(Math.max(0, Number(start)));
      const e = roundTime(Number(end));
      if (!Number.isFinite(s) || !Number.isFinite(e)) return { ok: false, message: '请输入有效的字幕时间' };
      if (Math.abs(s - cue.start) < 1e-4 && Math.abs(e - cue.end) < 1e-4) return { ok: true };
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

    applySubtitles: (cues, options = { selectFirst: true, seekFirst: true }) => {
      const normalized = normalizeCues(cues);
      if (normalized.length === 0) {
        showToast('没有可用的字幕内容', 'info');
        return;
      }
      if (get().playing) set({ playing: false });
      commitEdit((draft) => {
        draft.subtitles = normalized;
      }, {
        selection: options.selectFirst === false ? null : { type: 'cue', id: normalized[0].id },
        ...(options.seekFirst === false ? {} : { playhead: normalized[0].start }),
        inspectorTab: options.inspectorTab ?? 'subtitles',
        pause: true,
      });
      if (options.toast) showToast(options.toast, 'success');
    },

    setProjectName: (name) => {
      const next = (name || '').trim().slice(0, 80) || '未命名作品';
      if (next === get().project.name) return;
      commitEdit((draft) => {
        draft.name = next;
      });
    },

    clearTimeline: () => {
      commitEdit((draft) => {
        draft.clips = [];
        draft.subtitles = [];
        draft.tracks = createDefaultTracks();
      }, { selection: null, playhead: 0, pause: true });
      showToast('时间线已清空，素材库仍然保留。', 'success');
    },

    newProject: () => {
      const fresh = createDefaultProject();
      commitEdit((draft) => {
        Object.assign(draft, fresh);
      }, { selection: null, playhead: 0, pause: true, inspectorTab: 'properties' });
      showToast('已新建空项目，素材库也已清空。可撤销恢复。', 'success');
    },

    buildDemoTimeline: () => {
      const assets = get().project.assets;
      const video = assets.find((asset) => asset.kind === 'video' && /雾中来信/.test(asset.name)) ?? assets.find((asset) => asset.kind === 'video');
      const narration = assets.find((asset) => asset.kind === 'audio' && /示例旁白/.test(asset.name));
      if (!video && !narration) {
        showToast('示例片库中没有找到可用的视频或旁白素材。', 'error');
        return;
      }
      const visualId = video ? makeId('clip') : null;
      const audioId = narration ? makeId('clip') : null;
      let made = false;
      commitEdit((draft) => {
        draft.tracks = createDefaultTracks();
        draft.clips = [];
        draft.subtitles = [];
        const videoTrack = draft.tracks.find((track) => track.kind === 'video')!;
        if (video && visualId) {
          const duration = narration ? Math.max(1, video.duration) : Math.min(14, Math.max(1, video.duration));
          draft.clips.push({
            id: visualId,
            assetId: video.id,
            trackId: videoTrack.id,
            start: 0,
            duration,
            sourceStart: 0,
            speed: 1,
            volume: 1,
            muted: Boolean(narration),
            fit: 'contain',
          });
          made = true;
        }
        if (narration && audioId) {
          const track: Track = { id: makeId('track'), kind: 'audio', name: '旁白' };
          insertBeforeSubtitles(draft, track);
          draft.clips.push({
            id: audioId,
            assetId: narration.id,
            trackId: track.id,
            start: 0,
            duration: Math.max(0.1, narration.duration),
            sourceStart: 0,
            speed: 1,
            volume: 1,
            muted: false,
          });
          made = true;
        }
        draft.name = '示例作品 · 雾中来信';
      }, {
        selection: visualId ? { type: 'clip', id: visualId } : audioId ? { type: 'clip', id: audioId } : null,
        playhead: 0,
        inspectorTab: 'properties',
        pause: true,
      });
      if (made) {
        showToast('示例项目已载入。点击顶部「自动字幕」，用示例旁白体验本地转写。', 'success');
      }
    },

    importFromPicker: async (kind) => {
      const state = get();
      if (state.importing) return;
      set({ importing: true, importProgress: null });
      try {
        const result = await api.pickAndImport(kind);
        if (result) applyImportedAssets(result);
      } catch (error) {
        showToast(`导入失败：${errorMessage(error)}`, 'error');
      } finally {
        set({ importing: false, importProgress: null });
      }
    },

    importPaths: async (paths) => {
      const state = get();
      if (state.importing || paths.length === 0) return;
      set({ importing: true, importProgress: null });
      try {
        const result = await api.importPaths(paths);
        applyImportedAssets(result);
      } catch (error) {
        showToast(`导入失败：${errorMessage(error)}`, 'error');
      } finally {
        set({ importing: false, importProgress: null });
      }
    },

    importDemoLibrary: async () => {
      const state = get();
      if (state.importing) return;
      if (!get().demoAvailable) {
        showToast('未找到示例片库，请确认 resources/demo-library 存在。', 'error');
        return;
      }
      set({ importing: true, importProgress: null });
      try {
        const result = await api.importDemo();
        applyImportedAssets(result);
      } catch (error) {
        showToast(`示例片库导入失败：${errorMessage(error)}`, 'error');
      } finally {
        set({ importing: false, importProgress: null });
      }
    },

    loadDemoProject: async () => {
      const state = get();
      if (state.importing) return;
      if (!get().demoAvailable) {
        showToast('未找到示例片库，请确认 resources/demo-library 存在。', 'error');
        return;
      }
      if (state.project.clips.length > 0 || state.project.subtitles.length > 0) {
        showToast('当前时间线已有内容，请先清空时间线再载入示例项目。', 'info');
        return;
      }
      set({ importing: true, importProgress: null });
      try {
        const result = await api.importDemo();
        applyImportedAssets(result, true);
        set({ importing: false, importProgress: null });
        get().buildDemoTimeline();
      } catch (error) {
        showToast(`示例项目载入失败：${errorMessage(error)}`, 'error');
      } finally {
        set({ importing: false, importProgress: null });
      }
    },
  };
  return stateCreator;
});
