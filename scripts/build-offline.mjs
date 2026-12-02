// Builds the three self-contained offline apps into dist-offline/:
// index.html, lean-workbench.html and facilitator-pm.html. Every script and
// stylesheet is inlined (vite-plugin-singlefile), so each file works from
// file:// or a USB stick with no network.
import { rmSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'dist-offline');

export const APPS = [
  { dir: 'apps/main', html: 'index.html' },
  { dir: 'apps/workbench', html: 'lean-workbench.html' },
  { dir: 'apps/facilitator', html: 'facilitator-pm.html' },
];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const app of APPS) {
  await build({
    root: resolve(root, app.dir),
    base: './',
    logLevel: 'warn',
    plugins: [viteSingleFile({ removeViteModuleLoader: true })],
    build: {
      outDir,
      emptyOutDir: false,
      target: 'es2020',
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      reportCompressedSize: false,
      rollupOptions: { input: resolve(root, app.dir, app.html) },
    },
  });
  console.log(`built dist-offline/${app.html}`);
}
