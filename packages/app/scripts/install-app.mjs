import { promises as fs, existsSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');
const builtAsar = path.join(repoRoot, 'build', 'yingjian-studio.asar');
const resourcesDir = path.join(repoRoot, 'resources');
const target = path.join(resourcesDir, 'app.asar');
const backup = path.join(resourcesDir, 'app.asar.yingjian-original');

if (!existsSync(builtAsar)) {
  throw new Error('未找到 build/yingjian-studio.asar，请先运行 npm run build && npm run package');
}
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
console.log(`已安装到 ${target} (${(stat.size / 1024).toFixed(0)} KB)`);
console.log('启动方式: 双击 Yingjian.exe，或运行 npm start。');
