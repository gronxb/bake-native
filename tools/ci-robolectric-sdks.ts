// Prints the Android SDK levels that the Robolectric tests name, such as `28.29.34`, for the key of the
// Gradle cache in `.github/workflows/parity.yml`. Robolectric downloads one large jar per level. A cache
// whose key matches is never saved again, so without the levels in the key a new one is downloaded on every run.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The sorted levels in `sdk = [28, 34]` or `sdk = 28` of files that use Robolectric. */
export function robolectricSdks(sources: readonly string[]): string[] {
  const levels = new Set<string>();
  for (const source of sources) {
    if (!source.includes('org.robolectric')) continue;
    for (const [, value] of source.matchAll(/\bsdk\s*=\s*(\[[^\]]*\]|[\w.]+)/g)) {
      for (const [level] of value!.matchAll(/[\w.]+/g)) levels.add(level);
    }
  }
  return [...levels].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const files = execFileSync('git', ['ls-files', '-z', '*.kt'], { cwd: root, encoding: 'utf8' }).split('\0');
  const levels = robolectricSdks(files.filter(Boolean).map((file) => readFileSync(join(root, file), 'utf8')));
  if (levels.length === 0) throw new Error('No Robolectric test names an SDK level');
  console.log(levels.join('.'));
}
