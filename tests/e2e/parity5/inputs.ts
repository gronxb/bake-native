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

/** The variant's own files are not all a build takes: `digest` stands for the packages, the registry
 *  and the lockfile (support/source-digest.ts `FRAMEWORK_ROOTS`). */
export function stampFramework(root: string, target: string, digest: string) {
  writeFileSync(join(root, 'dist', target, 'parity5-framework.txt'), digest);
}

/** The framework stamp of a build, or null for one from before there was a stamp. */
export function frameworkStamp(dir: string): string | null {
  const file = join(dir, 'parity5-framework.txt');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** Whether the native build and the Chromium page took the same framework. Without a stamp that is
 *  unknown, never equal: a note for a saved cell, which cannot get one any more, else a failure. */
export function frameworkFindings(native: string | null, web: string | null, saved: boolean) {
  const failures: string[] = [],
    notes: string[] = [];
  const unknown = [!native && 'the native build', !web && 'the Chromium page'].filter(Boolean).join(' and ');
  if (unknown) (saved ? notes : failures).push(`framework sources unknown: no stamp in ${unknown}`);
  else if (native !== web)
    failures.push(`framework sources differ (native ${native}, Chromium ${web}): packages, registry or lockfile`);
  return { failures, notes };
}

/** For a script that compares a native build with a page and has no cell to fail: stops it when the two
 *  come from other sources, or when a build has no stamp. */
export function requireSameSources(nativeDir: string, webDir: string) {
  const { failures } = frameworkFindings(frameworkStamp(nativeDir), frameworkStamp(webDir), false);
  if (sourceStamp(nativeDir) !== sourceStamp(webDir)) failures.push("the variant's own files differ");
  if (failures.length)
    throw new Error(`${nativeDir} and ${webDir}: ${failures.join('; ')}. Run parity5/build.ts for both targets`);
}

interface Capture {
  viewport: number[];
  scale: number;
}

/** The viewport Chromium is asked for. It takes whole CSS px only, so a native side of 696.333 px
 *  (a bar of fractional height) becomes 696. The one place that rounds: cell.ts asks with it, and
 *  `inputFailures` expects exactly it. */
export const chromiumSide = (nativeSide: number) => Math.round(nativeSide);

export function inputFailures(native: Capture, web: Capture, source: string, reference: string) {
  const failures: string[] = [];
  if (!source || source !== reference) failures.push(`bundle source differs (native ${source}, Chromium ${reference})`);
  for (const key of ['width', 'height', 'DPR']) {
    const index = key === 'width' ? 0 : 1;
    const value = (c: Capture) => (key === 'DPR' ? c.scale : c.viewport[index]);
    const a = value(native),
      b = value(web),
      expected = key === 'DPR' ? a : chromiumSide(a);
    if (!Number.isFinite(a) || a <= 0 || expected <= 0 || expected !== b)
      failures.push(`${key} differs (native ${a}, Chromium ${b})`);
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
