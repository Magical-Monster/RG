import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');

const workspaceSources = {
  '@yingjian/platform': path.join(repoRoot, 'packages/platform/src/index.ts'),
  '@yingjian/platform/node': path.join(repoRoot, 'packages/platform/src/node.ts'),
  '@yingjian/captions': path.join(repoRoot, 'packages/captions/src/index.ts'),
  '@yingjian/captions/node': path.join(repoRoot, 'packages/captions/src/node.ts'),
};

/** Exact-name resolution keeps the browser-safe and Node-only entries separate. */
const workspaceSourcesPlugin = {
  name: 'yingjian-workspace-sources',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^@yingjian\/(platform|captions)(\/node)?$/ }, (args) => {
      const target = workspaceSources[args.path];
      return target ? { path: target } : undefined;
    });
  },
};

const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  absWorkingDir: repoRoot,
  plugins: [workspaceSourcesPlugin],
};

await build({
  ...shared,
  entryPoints: ['packages/app/src/main.ts'],
  outfile: 'dist/main/index.cjs',
});

await build({
  ...shared,
  entryPoints: ['packages/platform/src/preload.ts'],
  outfile: 'dist/preload/index.cjs',
});

console.log('main + preload built');
