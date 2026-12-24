import { createPackage } from '@electron/asar';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(appDir, '../..');
const buildDir = path.join(repoRoot, 'build');
const stagingDir = path.join(buildDir, 'app-staging');
const output = path.join(buildDir, 'yingjian-studio.asar');
const tmpOutput = path.join(buildDir, `yingjian-studio.tmp-${process.pid}.asar`);
const appPackageSource = JSON.parse(await fs.readFile(path.join(appDir, 'package.json'), 'utf8'));

for (const required of ['dist/main/index.cjs', 'dist/preload/index.cjs', 'dist/renderer/index.html']) {
  await fs.access(path.join(repoRoot, required)).catch(() => {
    throw new Error(`缺少构建产物 ${required}，请先运行 npm run build`);
  });
}

await fs.rm(stagingDir, { recursive: true, force: true });
await fs.mkdir(stagingDir, { recursive: true });
await fs.cp(path.join(repoRoot, 'dist'), path.join(stagingDir, 'dist'), { recursive: true });

const appPackage = {
  name: 'yingjian-media',
  productName: appPackageSource.productName,
  version: appPackageSource.version,
  description: appPackageSource.description,
  main: 'dist/main/index.cjs',
  author: appPackageSource.author,
  license: appPackageSource.license,
  private: true,
};
await fs.writeFile(path.join(stagingDir, 'package.json'), JSON.stringify(appPackage, null, 2) + '\n', 'utf8');

await fs.rm(tmpOutput, { force: true });
await createPackage(stagingDir, tmpOutput);

let finalOutput = output;
try {
  await fs.rm(output, { force: true });
  await fs.rename(tmpOutput, output);
} catch (error) {
  if (error && (error.code === 'EBUSY' || error.code === 'EPERM' || error.code === 'EACCES')) {
    finalOutput = path.join(buildDir, `yingjian-studio.${Date.now()}.asar`);
    await fs.rename(tmpOutput, finalOutput);
    console.warn(
      `提示: ${path.basename(output)} 被其他进程占用，本次包改写为 ${path.basename(finalOutput)}；install-app 会自动选择最新包。`,
    );
  } else {
    await fs.rm(tmpOutput, { force: true }).catch(() => undefined);
    throw error;
  }
}

const stat = await fs.stat(finalOutput);
console.log(`打包完成: ${finalOutput} (${(stat.size / 1024).toFixed(0)} KB)`);

// Best-effort cleanup of older temporary/fallback archives (skip locked or latest files).
try {
  for (const name of await fs.readdir(buildDir)) {
    if (name === path.basename(finalOutput) || name === 'yingjian-studio.asar') continue;
    if (/^yingjian-studio\.(?:tmp-)?\d+\.asar$/.test(name)) {
      await fs.rm(path.join(buildDir, name), { force: true }).catch(() => undefined);
    }
  }
} catch {
  /* ignore cleanup errors */
}
