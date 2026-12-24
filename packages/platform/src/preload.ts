import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AsrProgress,
  AsrRequest,
  ExportProgress,
  ExportRequest,
  ImportProgress,
  Project,
  YingjianApi,
} from './types';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: YingjianApi = {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  saveProject: (project: Project) => ipcRenderer.invoke('project:save', project),
  exportProjectFile: (project: Project) => ipcRenderer.invoke('project:exportFile', project),
  importProjectFile: () => ipcRenderer.invoke('project:importFile'),
  pickAndImport: (kind) => ipcRenderer.invoke('media:pickAndImport', kind),
  importPaths: (paths: string[]) => ipcRenderer.invoke('media:importPaths', paths),
  importDemo: () => ipcRenderer.invoke('media:importDemo'),
  pickSubtitleFile: () => ipcRenderer.invoke('subtitles:pickFile'),
  saveSubtitleFile: (content: string, defaultName: string) => ipcRenderer.invoke('subtitles:saveFile', content, defaultName),
  getAsrStatus: () => ipcRenderer.invoke('asr:status'),
  transcribe: (request: AsrRequest) => ipcRenderer.invoke('asr:transcribe', request),
  chooseExportPath: (defaultName: string) => ipcRenderer.invoke('export:choosePath', defaultName),
  exportVideo: (request: ExportRequest, outputPath: string) => ipcRenderer.invoke('export:video', request, outputPath),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  openExternalPath: (targetPath: string) => ipcRenderer.invoke('shell:openPath', targetPath),
  showItemInFolder: (targetPath: string) => ipcRenderer.invoke('shell:showItemInFolder', targetPath),
  openLibraryFolder: () => ipcRenderer.invoke('library:openFolder'),
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  notifyUiReady: () => ipcRenderer.invoke('app:uiReady'),
  confirmClose: () => ipcRenderer.invoke('window:confirmClose'),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  onImportProgress: (callback) => subscribe<ImportProgress>('import:progress', callback),
  onAsrProgress: (callback) => subscribe<AsrProgress>('asr:progress', callback),
  onExportProgress: (callback) => subscribe<ExportProgress>('export:progress', callback),
  onWindowMaximized: (callback) => subscribe<boolean>('window:maximized', callback),
  onCloseRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('window:close-requested', listener);
    return () => ipcRenderer.removeListener('window:close-requested', listener);
  },
};

contextBridge.exposeInMainWorld('yingjian', api);
