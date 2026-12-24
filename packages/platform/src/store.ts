import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { MediaAsset, Project } from './types';
import { createDefaultProject, sanitizeProject } from './timeline';

/**
 * Owns the on-disk editing project and the live asset registry used by the
 * yj-media:// protocol handler. All writes are atomic and serialized.
 */
export class StudioStore {
  readonly userDataDir: string;
  readonly studioDir: string;
  readonly thumbsDir: string;
  readonly tempDir: string;
  readonly projectFile: string;
  private project!: Project;
  private readonly registry = new Map<string, MediaAsset>();
  private saveChain: Promise<void> = Promise.resolve();
  recoveredFromBackup = false;

  constructor(userDataDir: string) {
    this.userDataDir = userDataDir;
    this.studioDir = path.join(userDataDir, 'studio');
    this.thumbsDir = path.join(this.studioDir, 'thumbs');
    this.tempDir = path.join(this.studioDir, 'temp');
    this.projectFile = path.join(this.studioDir, 'project.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.thumbsDir, { recursive: true });
    await fs.mkdir(this.tempDir, { recursive: true });
    let loaded: Project | null = null;
    try {
      const raw = await fs.readFile(this.projectFile, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!parsed || typeof parsed !== 'object') throw new Error('项目文件不是有效对象');
      loaded = sanitizeProject(parsed);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        const backup = path.join(this.studioDir, `project.broken-${Date.now()}.json`);
        try {
          await fs.copyFile(this.projectFile, backup);
        } catch {
          /* the original file may be unreadable or already gone */
        }
        console.error('[project] 项目文件损坏，已备份并重置：', backup, error);
        this.recoveredFromBackup = true;
      }
    }
    this.project = loaded ?? sanitizeProject(createDefaultProject());
    this.refreshRegistry();
    if (!loaded) await this.saveProject(this.project);
  }

  getProject(): Project {
    return this.project;
  }

  private refreshRegistry(): void {
    this.registry.clear();
    for (const asset of this.project.assets) this.registry.set(asset.id, asset);
  }

  registerAssets(assets: MediaAsset[]): void {
    for (const asset of assets) this.registry.set(asset.id, asset);
  }

  listAssets(): MediaAsset[] {
    return [...this.registry.values()];
  }

  findAsset(id: string): MediaAsset | undefined {
    return this.registry.get(id) ?? this.project.assets.find((asset) => asset.id === id);
  }

  hasAssetPath(filePath: string): boolean {
    const target = path.resolve(filePath).toLowerCase();
    for (const asset of this.registry.values()) {
      if (path.resolve(asset.path).toLowerCase() === target) return true;
    }
    return false;
  }

  getThumbPath(assetId: string): string {
    return path.join(this.thumbsDir, `${assetId}.jpg`);
  }

  async saveProject(raw: unknown): Promise<{ savedAt: number }> {
    const project = sanitizeProject(raw);
    project.createdAt = this.project.createdAt;
    project.updatedAt = Date.now();
    this.project = project;
    this.refreshRegistry();
    const snapshot = JSON.stringify(project, null, 2);
    const file = this.projectFile;
    const tmp = `${file}.tmp`;
    const task = this.saveChain.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, file);
    });
    this.saveChain = task.catch(() => undefined);
    await task;
    return { savedAt: project.updatedAt };
  }

  /** Replaces the single stored project (used by project import), keeping the imported timestamps. */
  async replaceProject(raw: unknown): Promise<{ savedAt: number }> {
    const project = sanitizeProject(raw);
    project.updatedAt = Date.now();
    const snapshot = JSON.stringify(project, null, 2);
    const file = this.projectFile;
    const tmp = `${file}.tmp`;
    const task = this.saveChain.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, file);
    });
    this.saveChain = task.catch(() => undefined);
    await task;
    this.project = project;
    this.refreshRegistry();
    return { savedAt: project.updatedAt };
  }
}
