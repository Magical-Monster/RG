export type MediaKind = 'video' | 'audio' | 'image';
export type TrackKind = 'video' | 'audio' | 'subtitle';
export type FitMode = 'contain' | 'cover';
export type ExportQuality = 'fast' | 'balanced' | 'high';

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  name: string;
  path: string;
  ext: string;
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  size: number;
  addedAt: number;
  /** Whether a generated JPEG thumbnail exists (served by yj-media://thumb/<id>). */
  thumb?: boolean;
  /** Normalized 0..1 waveform envelope, for audio and videos containing sound. */
  waveform?: number[];
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted?: boolean;
  locked?: boolean;
}

export interface Clip {
  id: string;
  assetId: string;
  trackId: string;
  /** Timeline position in seconds. */
  start: number;
  /** Timeline duration in seconds. */
  duration: number;
  /** Source in-point in seconds. */
  sourceStart: number;
  /** Playback speed, e.g. 1 = normal. */
  speed: number;
  /** 0..2 gain. */
  volume: number;
  muted?: boolean;
  fit?: FitMode;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface SubtitleStyle {
  fontSize: number;
  color: string;
  background: string;
  backgroundOpacity: number;
  bottom: number;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  background: string;
  subtitleStyle: SubtitleStyle;
}

export interface Project {
  schema: 2;
  id: string;
  name: string;
  settings: ProjectSettings;
  assets: MediaAsset[];
  tracks: Track[];
  clips: Clip[];
  subtitles: SubtitleCue[];
  createdAt: number;
  updatedAt: number;
}

export interface AsrStatus {
  available: boolean;
  engine: string;
  model?: string;
  modelBytes?: number;
  reason?: string;
}

export interface AppTools {
  ffmpeg: boolean;
  ffprobe: boolean;
  whisper: boolean;
}

export interface Bootstrap {
  project: Project;
  libraryPath: string;
  userDataPath: string;
  platform: string;
  version: string;
  tools: AppTools;
  asr: AsrStatus;
  demoAvailable: boolean;
  recoveredFromBackup?: boolean;
}

export interface ImportResult {
  assets: MediaAsset[];
  skipped: number;
  errors: Array<{ path: string; message: string }>;
  demo?: boolean;
}

export interface ImportProgress {
  done: number;
  total: number;
  name: string;
}

export interface AsrProgress {
  stage: string;
  percent: number;
  message: string;
}

export interface AsrRequest {
  project: Project;
  mode: 'timeline' | 'clip';
  clipId?: string;
  language: string;
}

export interface AsrResult {
  cues: SubtitleCue[];
  language: string;
  source: 'timeline' | 'clip';
  cueCount: number;
}

export interface ExportRequest {
  project: Project;
  options: {
    quality: ExportQuality;
    burnSubtitles: boolean;
  };
}

export interface ExportResult {
  canceled?: boolean;
  outputPath?: string;
  duration?: number;
  subtitleCount?: number;
  warning?: string;
}

export interface ExportProgress {
  percent: number;
  message: string;
}

export interface ExportPathResult {
  canceled: boolean;
  path?: string;
  fileName?: string;
}

export interface SubtitleFileResult {
  name: string;
  content: string;
}

export interface SaveSubtitleResult {
  canceled: boolean;
  path?: string;
}

export interface AsrTranscribeResult extends AsrResult {}

export interface ProjectFileExportResult {
  canceled?: boolean;
  outputPath?: string;
  fileName?: string;
}

export interface ProjectFileImportResult {
  canceled?: boolean;
  project?: Project;
  savedAt?: number;
  fileName?: string;
  missingAssets?: string[];
}

export interface YingjianApi {
  bootstrap(): Promise<Bootstrap>;
  saveProject(project: Project): Promise<{ savedAt: number }>;
  exportProjectFile(project: Project): Promise<ProjectFileExportResult>;
  importProjectFile(): Promise<ProjectFileImportResult>;
  pickAndImport(kind: 'files' | 'folder'): Promise<ImportResult | null>;
  importPaths(paths: string[]): Promise<ImportResult>;
  importDemo(): Promise<ImportResult>;
  pickSubtitleFile(): Promise<SubtitleFileResult | null>;
  saveSubtitleFile(content: string, defaultName: string): Promise<SaveSubtitleResult>;
  getAsrStatus(): Promise<AsrStatus>;
  transcribe(request: AsrRequest): Promise<AsrResult>;
  chooseExportPath(defaultName: string): Promise<ExportPathResult>;
  exportVideo(request: ExportRequest, outputPath: string): Promise<ExportResult>;
  cancelExport(): Promise<void>;
  openExternalPath(path: string): Promise<void>;
  showItemInFolder(path: string): Promise<void>;
  openLibraryFolder(): Promise<void>;
  windowMinimize(): Promise<void>;
  windowToggleMaximize(): Promise<boolean>;
  windowClose(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  notifyUiReady(): Promise<void>;
  confirmClose(): Promise<void>;
  pathForFile(file: File): string;
  onImportProgress(callback: (progress: ImportProgress) => void): () => void;
  onAsrProgress(callback: (progress: AsrProgress) => void): () => void;
  onExportProgress(callback: (progress: ExportProgress) => void): () => void;
  onWindowMaximized(callback: (maximized: boolean) => void): () => void;
  onCloseRequested(callback: () => void): () => void;
}

declare global {
  interface Window {
    yingjian: YingjianApi;
  }
}
