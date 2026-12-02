// Reports files over 350 lines and functions over 40 lines in a directory of .ts files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FUNCTION_START = /^\s*(export\s+)?(async\s+)?function\s+\w+|^\s*(export\s+)?const\s+\w+\s*=\s*(async\s*)?\([^)]*\)\s*(:\s*[^=]+)?=>\s*\{\s*$/;

export function measure(dir) {
  const files = [];
  const functions = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory() || !/\.(ts|mjs|js)$/.test(name) || name.endsWith('.d.ts')) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    files.push({ file: path, lines: lines.length });
    lines.forEach((line, i) => {
      if (!FUNCTION_START.test(line)) return;
      let depth = 0;
      let opened = false;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === '{') { depth++; opened = true; }
          if (ch === '}') depth--;
        }
        if (opened && depth <= 0) {
          functions.push({ file: path, name: line.trim().slice(0, 60), lines: j - i + 1 });
          return;
        }
      }
    });
  }
  return { files, functions };
}

if (process.argv[2]) {
  const { files, functions } = measure(process.argv[2]);
  for (const f of files.filter((x) => x.lines > 350)) console.log('FILE', f.file, f.lines);
  for (const f of functions.filter((x) => x.lines > 40)) console.log('FUNC', f.file, f.lines, f.name);
}
