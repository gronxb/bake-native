// The app's public folder on the web (`public/`, or its own `vite.publicDir`): each file in it has
// a fixed address, `/<path>`, which `bake dev` serves and `bake build` copies next to index.html.
// A public file never takes the address of a file the build writes: that is a finding, not a file
// silently lost.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { resolvePublicDir } from '@bake-native/bundler-vite';
import type { BuildFinding } from './build-checks.ts';

/** What every web build writes, whatever the app is (`assets` is a folder). */
const FIXED_OUTPUTS = ['index.html', 'assets/', 'THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.json'];

/** The app's public folder (absolute), or false when the app turned it off. */
export function publicFolder(opts: Record<string, any>): string | false {
  return resolvePublicDir(opts.root, opts.vite);
}

/**
 * The public files that share their address with an output, as `[public file, output]`. An output
 * that ends in `/` is a folder: files in it are no conflict, a file with its name is. Upper and
 * lower case are the same address, as they are on the disks of macOS and Windows.
 */
export function publicConflicts(files: readonly string[], outputs: Iterable<string>): [string, string][] {
  const written = new Map<string, string>();
  for (const output of outputs) written.set(output.replace(/\/$/, '').toLowerCase(), output);
  return files.flatMap((file): [string, string][] => {
    const output = written.get(file.toLowerCase());
    return output === undefined ? [] : [[file, output]];
  });
}

/** The findings for the public files of `opts` that `outputs`, else every web build, also writes. */
export function publicFolderFindings(
  opts: Record<string, any>,
  outputs: Iterable<string> = FIXED_OUTPUTS,
): BuildFinding[] {
  const dir = publicFolder(opts);
  if (!dir || opts.vite?.build?.copyPublicDir === false) return [];
  const shown = (path: string) => relative(opts.root, path).replaceAll('\\', '/');
  return publicConflicts(filesIn(dir), outputs).map(([name, output]) => {
    const file = shown(join(dir, name));
    const written = `${shown(join(opts.out ?? join(opts.root, 'dist'), 'web'))}/${output}`;
    return {
      file,
      line: 1,
      column: 1,
      id: 'public-file-conflict',
      message: `\`${file}\` has the address of \`${written}\`, which the web build writes. Instead: rename or remove the public file (public-file-conflict).`,
    };
  });
}

/** The files under `dir`, relative and with `/`; none when there is no such folder. */
function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  } catch (e: any) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return [];
    throw e;
  }
}
