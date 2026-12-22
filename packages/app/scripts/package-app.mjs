import { createPackage } from '@electron/asar';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(appDir, '../..');
const stagingDir = path.join(repoRoot, 'build', 'app-staging');
const output = path.join(repoRoot, 'build', 'yingjian-studio.asar');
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
await fs.rm(output, { force: true });
await createPackage(stagingDir, output);
const stat = await fs.stat(output);
console.log(`打包完成: ${output} (${(stat.size / 1024).toFixed(0)} KB)`);
