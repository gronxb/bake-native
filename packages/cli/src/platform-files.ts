// Platform files: on a target, an app import of `./Screen` resolves `Screen.<platform>.<ext>`
// before `Screen.<ext>`, as Metro does (docs/content/docs/guides/react-native.mdx, "Platform files").
//
//   ios      Screen.ios.*      Screen.native.*   Screen.*
//   android  Screen.android.*  Screen.native.*   Screen.*
//   mac      Screen.macos.*    Screen.mac.*      Screen.native.*   Screen.*
//   windows  Screen.windows.*  Screen.native.*   Screen.*
//   web      Screen.web.*                        Screen.*
//
// Only the app's own imports (relative or absolute, from a file of the app outside node_modules)
// without a script extension. Fails closed: two files for the same platform level (Screen.ios.tsx
// and Screen.ios.ts, or Screen.ios.tsx and Screen/index.ios.tsx) are `platform-file-ambiguous`;
// an import that has files for other targets only is `platform-file-missing`.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { importLine } from '@bake-native/compiler';
import type { BuildFinding } from './build-checks.ts';
import { createFileLookup, diskIo, type FileLookup } from './file-lookup.ts';

/** The platform suffixes each target tries, most specific first; the plain file comes after them. */
export const PLATFORM_SUFFIXES: Record<string, string[]> = {
  ios: ['ios', 'native'],
  android: ['android', 'native'],
  mac: ['macos', 'mac', 'native'],
  windows: ['windows', 'native'],
  web: ['web'],
};

/** Every suffix a platform file may carry (a file with one of them belongs to some target). */
const ALL_SUFFIXES = [...new Set(Object.values(PLATFORM_SUFFIXES).flat())];

/** The script extensions an import may leave out, in the order the bundler tries them. */
export const SCRIPT_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.tsrx', '.mjs'];

const SCRIPT = /\.(tsx?|jsx?|tsrx|mjs|cjs|mts|cts)$/;

const isFile = diskIo.stat;

/**
 * The files `base` (an import's absolute path without extension) can mean at one platform
 * level: `<base>.<suffix><ext>` and `<base>/index.<suffix><ext>` (suffix '' is the plain file).
 */
export function candidates(base: string, suffix: string, isFileFn: (p: string) => boolean = isFile): string[] {
  const dot = suffix ? `.${suffix}` : '';
  const out: string[] = [];
  for (const ext of SCRIPT_EXTENSIONS) if (isFileFn(`${base}${dot}${ext}`)) out.push(`${base}${dot}${ext}`);
  for (const ext of SCRIPT_EXTENSIONS) if (isFileFn(`${base}/index${dot}${ext}`)) out.push(`${base}/index${dot}${ext}`);
  return out;
}

/**
 * What `base` resolves to on `target`: { file } (a platform file), { plain: true } (no platform
 * file for this target: the bundler resolves it as usual), or { error, file? } (ambiguous, or files
 * for other targets only). `file` of an ambiguous result is the first candidate, so the build goes
 * on and reports every finding.
 */
export type PlatformResolution =
  | { error: 'platform-file-ambiguous'; files: string[]; suffix: string; file: string; plain?: undefined }
  | { error: 'platform-file-missing'; files: string[]; file?: undefined; plain?: undefined }
  | { file: string; error?: undefined; plain?: undefined }
  | { plain: true; error?: undefined; file?: undefined };

export interface PlatformFinding {
  file: string;
  line: number;
  column: number;
  id: string;
  message: string;
}

export function resolvePlatform(
  base: string,
  target: string,
  isFileFn: (p: string) => boolean = isFile,
): PlatformResolution {
  for (const suffix of PLATFORM_SUFFIXES[target] ?? []) {
    const found = candidates(base, suffix, isFileFn);
    if (found.length > 1) return { error: 'platform-file-ambiguous', files: found, suffix, file: found[0] };
    if (found.length === 1) return { file: found[0] };
  }
  const plain = candidates(base, '', isFileFn);
  if (plain.length) return { plain: true };
  const others = ALL_SUFFIXES.filter((s) => !(PLATFORM_SUFFIXES[target] ?? []).includes(s)).flatMap((s) =>
    candidates(base, s, isFileFn),
  );
  if (others.length) return { error: 'platform-file-missing', files: others };
  return { plain: true };
}

/**
 * The bundler plugin for `target` and the findings it collected: { plugin, errors }. Each finding
 * is { file, line, column, id, message } at the import, relative to `root`. The plugin keeps what it
 * found on the disk: a dev server calls `forget()` before each round, so that a platform file that
 * came or went counts.
 */
export function platformFiles(root: string, target: string, lookup: FileLookup = createFileLookup()) {
  const errors: PlatformFinding[] = [];
  /** The finding for each import, by the file and what it imports. */
  const missing = new Map<string, PlatformFinding>();
  const realCache = new Map<string, string>();
  const cachedReal = (p: string): string => {
    let r = realCache.get(p);
    if (r === undefined) {
      try {
        r = lookup.realpath(p);
      } catch {
        r = p;
      }
      realCache.set(p, r);
    }
    return r;
  };
  const resolvedCache = new Map<string, PlatformResolution>();
  const realRoot = cachedReal(root);
  const rel = (p: string): string => relative(realRoot, cachedReal(p)).replaceAll('\\', '/');
  const texts = new Map<string, string>();
  const text = (file: string): string => {
    if (!texts.has(file)) {
      let t = '';
      try {
        t = readFileSync(file, 'utf8');
      } catch {}
      texts.set(file, t);
    }
    return texts.get(file)!;
  };
  const report = (importer: string, source: string, id: string, message: string): void => {
    const file = rel(importer);
    const line = importLine(text(importer), source);
    // The message names the import: two of them can be on one line.
    let finding = errors.find((e) => e.file === file && e.line === line && e.message === message);
    if (!finding) errors.push((finding = { file, line, column: 1, id, message }));
    missing.set(`${file} ${source}`, finding);
  };
  const plugin = {
    name: 'bake-platform-files',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      // Rolldown hook filter: skip all bare package specifiers in Rust without crossing into JS.
      filter: { id: /^(?:\.{1,2}(?:\/|\\|\?|$)|\/|\\\\|[A-Za-z]:[\\/])/ },
      handler(source: string, importer?: string): string | null {
        if (!importer || importer.startsWith('\0') || source.startsWith('\0')) return null;
        const from = importer.split('?')[0];
        if (!isAbsolute(from) || from.includes('/node_modules/') || from.includes('\\node_modules\\')) return null;
        const realFrom = cachedReal(from);
        if (relative(realRoot, realFrom).startsWith('..')) return null;
        const bare = source.split(/[?#]/)[0];
        if (!(bare.startsWith('./') || bare.startsWith('../') || bare === '.' || bare === '..' || isAbsolute(bare)))
          return null;
        const last = bare.split('/').pop()!;
        // An explicit extension or platform (`./Screen.tsx`, `./Screen.ios`) means that file.
        if (SCRIPT.test(last) || ALL_SUFFIXES.some((s) => last.endsWith(`.${s}`))) return null;
        const base = resolve(dirname(realFrom), bare);
        let r = resolvedCache.get(base);
        if (!r) {
          r = resolvePlatform(base, target, lookup.isFile);
          resolvedCache.set(base, r);
        }
        if ('suffix' in r) {
          const names = r.files.map(rel);
          report(
            from,
            source,
            r.error,
            `\`${source}\` is ambiguous on ${target}: ${names.join(' and ')} both match the .${r.suffix} platform files, and the build does not pick one. Instead: keep one of them, or import one file with its extension (platform-file-ambiguous).`,
          );
        } else if ('files' in r) {
          const names = r.files.map(rel);
          const stem = rel(base);
          const want = PLATFORM_SUFFIXES[target].map((s) => `${stem}.${s}.tsx`);
          report(
            from,
            source,
            r.error,
            `\`${source}\` has no file for ${target}: only ${names.join(', ')} ${names.length === 1 ? 'exists' : 'exist'}, which other targets use. Instead: add ${[...want, `${stem}.tsx`].join(', ')}, or import it only in a branch on import.meta.env.BAKE_TARGET (platform-file-missing).`,
          );
          return null;
        }
        return r.file ?? null;
      },
    },
  };
  const forget = () => {
    lookup.forget();
    realCache.clear();
    resolvedCache.clear();
    texts.clear();
  };
  /** Whether the finding says the same as this error of the bundler: that the import has no file. */
  const explains = (finding: PlatformFinding, error: any): boolean =>
    error?.code === 'UNRESOLVED_IMPORT' && missing.get(`${rel(error.id)} ${error.exporter}`) === finding;
  return { plugin, errors, explains, forget };
}

/**
 * Runs a bundler build. When it fails with `cause`, `onFindings(errors, cause)` throws what was found until then:
 * imports without a file for the platform, and what the renderers and the CSS check `refused`.
 */
export async function withPlatformFindings<T>(
  platform: { errors: PlatformFinding[] },
  onFindings: (errors: BuildFinding[], cause: unknown) => void,
  run: () => Promise<T> | T,
  refused: readonly BuildFinding[] = [],
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const found: BuildFinding[] = [...refused, ...platform.errors];
    if (found.length) onFindings(found, e);
    throw e;
  }
}
