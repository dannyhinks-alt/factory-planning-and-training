/**
 * `npm run build:offline` must produce the three self-contained apps in
 * dist-offline/, each a single HTML file with no network references, so they
 * run from file:// or a USB stick.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const outDir = resolve(root, 'dist-offline');

const BUNDLES = [
  { file: 'index.html', title: 'Factory Planning and Training v1.0 — SQCDP Factory Model' },
  { file: 'lean-workbench.html', title: 'Factory Planning and Training v1.0 — Lean Analysis & Cell Design Workbench' },
  { file: 'facilitator-pm.html', title: 'Factory Planning and Training v1.0 — Facilitator PM & 1-to-1 Group Console' },
];

describe('offline build (dist-offline/)', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [resolve(root, 'scripts/build-offline.mjs')], { cwd: root, stdio: 'pipe' });
  }, 180_000);

  for (const bundle of BUNDLES) {
    describe(bundle.file, () => {
      const read = (): string => readFileSync(resolve(outDir, bundle.file), 'utf8');

      it('exists and carries the v1.0 title', () => {
        expect(existsSync(resolve(outDir, bundle.file))).toBe(true);
        expect(read()).toContain(`<title>${bundle.title}</title>`);
      });

      it('is a single file with every script and stylesheet inlined', () => {
        const html = read();
        expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
        expect(html).not.toMatch(/<link[^>]*rel="stylesheet"[^>]*href=/i);
        expect(html).toMatch(/<script[^>]*>[\s\S]{1000,}<\/script>/);
        expect(html).toMatch(/<style[^>]*>[\s\S]+<\/style>/);
      });

      it('makes no network requests (no http(s) src/href, no CDN, no fetch of remote URLs)', () => {
        const html = read();
        expect(html).not.toMatch(/(src|href)\s*=\s*["']https?:/i);
        expect(html).not.toMatch(/@import\s+url\(\s*["']?https?:/i);
        expect(html).not.toMatch(/fetch\(\s*["']https?:/i);
      });

      it('uses no brand names', () => {
        expect(read()).not.toMatch(/Apex|Valvue/);
      });
    });
  }
});
