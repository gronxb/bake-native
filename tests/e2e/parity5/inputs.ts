import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Each target can be built separately. Keep the digest with its output so a later
// makeVariant() cannot accidentally certify a stale bundle as current.
export function stampInputs(root: string, target: string) {
  const hash = createHash('sha256');
  const inputs = [
    'src',
    'fonts',
    'native',
    'assets',
    'package.json',
    'bake.config.ts',
    'tsconfig.json',
    'postcss.config.js',
    'postcss.config.ts',
    'bake-modules.json',
  ];
  function add(path: string) {
    const file = join(root, path);
    if (statSync(file).isDirectory()) {
      for (const name of readdirSync(file).sort()) add(path + '/' + name);
      return;
    }
    const digest = createHash('sha256').update(readFileSync(file)).digest();
    hash.update(path).update('\0').update(digest);
  }
  for (const path of inputs) if (existsSync(join(root, path))) add(path);
  writeFileSync(join(root, 'dist', target, 'parity5-source.txt'), hash.digest('hex'));
}

export function sourceStamp(dir: string) {
  return readFileSync(join(dir, 'parity5-source.txt'), 'utf8');
}

interface Capture {
  viewport: number[];
  scale: number;
}

export function inputFailures(native: Capture, web: Capture, source: string, reference: string) {
  const failures: string[] = [];
  if (!source || source !== reference) failures.push(`bundle source differs (native ${source}, Chromium ${reference})`);
  for (const key of ['width', 'height', 'DPR']) {
    const index = key === 'width' ? 0 : 1;
    const value = (c: Capture) => (key === 'DPR' ? c.scale : c.viewport[index]);
    const a = value(native),
      b = value(web);
    if (!Number.isFinite(a) || a <= 0 || a !== b) failures.push(`${key} differs (native ${a}, Chromium ${b})`);
  }
  return failures;
}

/** Captures (sizes in px) that are not the whole window the cell asked for (CSS px). */
export function captureFailures(
  asked: readonly [number, number],
  scale: number,
  captures: { name: string; size: number[] }[],
) {
  const wanted = asked.map((side) => Math.round(side * scale)).join('×');
  return captures
    .filter(({ size }) => size.join('×') !== wanted)
    .map(({ name, size }) => `${name} capture ${size.join('×')} px, the cell asked for ${wanted} px (window clamped?)`);
}
