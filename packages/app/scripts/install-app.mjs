import { promises as fs, existsSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');
const buildDir = path.join(repoRoot, 'build');
const resourcesDir = path.join(repoRoot, 'resources');
const target = path.join(resourcesDir, 'app.asar');
const backup = path.join(resourcesDir, 'app.asar.yingjian-original');

function findBuiltAsar() {
  if (!existsSync(buildDir)) return null;
  const candidates = readdirSync(buildDir)
    .filter((name) => name === 'yingjian-studio.asar' || /^yingjian-studio\.\d+\.asar$/.test(name))
    .map((name) => {
      const fullPath = path.join(buildDir, name);
      try {
        const stat = statSync(fullPath);
        return stat.isFile() ? { fullPath, name, mtimeMs: stat.mtimeMs } : null;
      } catch {
        return null;
      }
    })
    .filter((item) => item !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] ?? null;
}

const picked = findBuiltAsar();
if (!picked) {
  throw new Error('未找到可用的 asar 包，请先运行 npm run build && npm run package');
}
const builtAsar = picked.fullPath;
await fs.mkdir(resourcesDir, { recursive: true });

if (existsSync(target) && !existsSync(backup)) {
  copyFileSync(target, backup);
  console.log(`已备份原始应用: ${backup}`);
}
try {
  copyFileSync(builtAsar, target);
} catch (error) {
  if (error && (error.code === 'EBUSY' || error.code === 'EPERM')) {
    throw new Error('resources/app.asar 正被占用，请先完全退出映间后再运行 npm run install-app。');
  }
  throw error;
}
const stat = await fs.stat(target);
console.log(`已安装到 ${target} (来源: ${picked.name}, ${(stat.size / 1024).toFixed(0)} KB)`);
console.log('启动方式: 双击 Yingjian.exe，或运行 npm start。');

// Best-effort cleanup of older fallback archives after a successful install.
try {
  for (const name of readdirSync(buildDir)) {
    if (name === 'yingjian-studio.asar' || name === picked.name) continue;
    if (/^yingjian-studio\.\d+\.asar$/.test(name)) {
      await fs.rm(path.join(buildDir, name), { force: true }).catch(() => undefined);
    }
  }
} catch {
  /* ignore cleanup errors */
}
