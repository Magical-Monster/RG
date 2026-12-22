import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const packageDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(packageDir, '../..');

export default defineConfig({
  root: path.join(packageDir, 'src'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@yingjian/platform': path.join(repoRoot, 'packages/platform/src/index.ts'),
      '@yingjian/captions': path.join(repoRoot, 'packages/captions/src/index.ts'),
    },
  },
  server: {
    port: 5273,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(repoRoot, 'dist/renderer'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'chrome130',
  },
});
