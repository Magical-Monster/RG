import type { Project } from './types';
import { sanitizeProject } from './timeline';

export const PROJECT_FILE_FORMAT = 'yingjian-project';
export const PROJECT_FILE_VERSION = 1;
export const PROJECT_FILE_EXTENSION = 'yjproj';

export interface ProjectFileEnvelope {
  format: typeof PROJECT_FILE_FORMAT;
  formatVersion: number;
  appVersion?: string;
  exportedAt: string;
  project: Project;
}

/** Serializes a project into the portable `.yjproj` JSON envelope. */
export function serializeProjectFile(
  project: Project,
  options: { appVersion?: string; exportedAt?: string } = {},
): string {
  if (!project || typeof project !== 'object') throw new Error('项目数据无效');
  const envelope: ProjectFileEnvelope = {
    format: PROJECT_FILE_FORMAT,
    formatVersion: PROJECT_FILE_VERSION,
    ...(options.appVersion?.trim() ? { appVersion: options.appVersion.trim() } : {}),
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    project: sanitizeProject(project),
  };
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

/**
 * Accepts both the exported envelope (`.yjproj`) and a raw project.json payload.
 * The result is always passed through `sanitizeProject` since it may come from
 * another machine or an older version.
 */
export function parseProjectFile(text: string): Project {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('项目文件不是有效的 JSON，无法导入');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('项目文件内容无效');
  }
  const record = raw as Record<string, unknown>;
  let candidate: unknown = raw;
  if ('format' in record || 'project' in record) {
    if (record.format !== PROJECT_FILE_FORMAT) {
      throw new Error('项目文件格式不匹配，请选择映间导出的 .yjproj 项目文件');
    }
    if (Number(record.formatVersion) !== PROJECT_FILE_VERSION) {
      throw new Error(`不支持的项目文件版本：${String(record.formatVersion ?? '未知')}`);
    }
    if (!record.project || typeof record.project !== 'object' || Array.isArray(record.project)) {
      throw new Error('项目文件缺少有效的项目数据');
    }
    candidate = record.project;
  }
  return sanitizeProject(candidate);
}
