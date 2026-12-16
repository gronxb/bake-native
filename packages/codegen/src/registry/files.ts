import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ALL_TARGETS, type ClassifiedFile, type ModuleFile, type RegistryKind } from './types.ts';

/** The greenfield GPUI view factory is shared by macOS and Windows. */
export const desktopViewDefinition = (text: string): boolean => /^\s*pub\s+fn\s+definition\s*\(/m.test(text);

/** Keep the hashes of published Windows-only placeholders that have no GPUI factory. */
export function desktopViewPlatforms<T extends ModuleFile>(files: T[], read: (file: T) => string): void {
  const rust = files.filter((f) => f.path.endsWith('.rs'));
  if (rust.some((f) => f.role === 'impl' && desktopViewDefinition(read(f))))
    for (const f of rust) f.platforms = ['mac', 'windows'];
}

/**
 * The role and platforms of a module file by its name: { role: 'spec' | 'client' | 'impl' | 'test' | 'doc',
 * platforms: string[] } (spec, client, and doc: every target).
 */
export function classify(path: string, kind: RegistryKind = 'module'): ClassifiedFile {
  const base = path.split('/').pop()!;
  if (/\.native\.ts$/.test(base)) return { role: 'spec', platforms: [...ALL_TARGETS] };
  // A view can implement its fallback using renderer primitives on every target.
  if (kind === 'view' && /\.portable\.tsx?$/.test(base)) return { role: 'impl', platforms: [...ALL_TARGETS] };
  const test =
    /(Tests?\.swift|Test\.kt|_test\.rs|\.test\.[cm]?[jt]sx?)$/.test(base) || path.split('/').includes('tests');
  const lang = /\.web\.[cm]?[jt]sx?$/.test(base)
    ? ['web']
    : /\.test\.[cm]?[jt]sx?$/.test(base)
      ? ['web']
      : /\.ios\.swift$/.test(base)
        ? ['ios']
        : /\.mac\.swift$/.test(base)
          ? ['mac']
          : /\.swift$/.test(base)
            ? ['ios', 'mac']
            : /\.kt$/.test(base)
              ? ['android']
              : /\.rs$/.test(base)
                ? ['windows']
                : null;
  if (!lang) {
    if (/\.(tsx|jsx|tsrx)$/.test(base) || (kind === 'view' && /\.ts$/.test(base))) {
      return { role: 'client', platforms: [...ALL_TARGETS] };
    }
    return { role: 'doc', platforms: [...ALL_TARGETS] };
  }
  return { role: test ? 'test' : 'impl', platforms: lang };
}

/** The targets a module implements: the union of its implementation files' platforms, in ALL_TARGETS order. */
export function platformsOf(files: { role: string; platforms: string[] }[]): string[] {
  const have = new Set(files.filter((f) => f.role === 'impl').flatMap((f) => f.platforms));
  return ALL_TARGETS.filter((t) => have.has(t));
}

/** The files of `files` that an app with `targets` gets: spec, client TS/TSX, docs, and impl / tests of those targets. */
export function filesFor<T extends { role: string; platforms: string[] }>(files: T[], targets: string[]): T[] {
  return files.filter(
    (f) => f.role === 'spec' || f.role === 'client' || f.role === 'doc' || f.platforms.some((p) => targets.includes(p)),
  );
}

/** The spec's module name (`Clipboard.native.ts` -> Clipboard), or null. */
export function specName(files: { path: string; role?: string }[]): string | null {
  const spec = files.find((f) => (f.role ?? classify(f.path).role) === 'spec');
  return spec
    ? spec.path
        .split('/')
        .pop()!
        .replace(/\.native\.ts$/, '')
    : null;
}

export function walkFiles(dir: string, base = dir): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((entry) => {
      const p = join(dir, entry);
      return statSync(p).isDirectory() ? walkFiles(p, base) : [relative(base, p).split(sep).join('/')];
    });
}
