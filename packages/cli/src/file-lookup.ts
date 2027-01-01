// Asks the disk about many files next to each other with few calls. An import without an extension
// can mean a dozen names, and an app has thousands of imports: one `stat` for each name was a quarter
// of the start of `bake dev` on a large app. The answers are the ones `stat` and `realpath` give.
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

export interface FileLookupIo {
  /** The names in a folder and whether each one is a plain file. Throws as `readdirSync`. */
  list(dir: string): Iterable<{ name: string; file: boolean }>;
  /** `statSync(path).isFile()`, false when there is nothing. */
  stat(path: string): boolean;
  /** Whether the path itself is a link. Throws when there is nothing. */
  isLink(path: string): boolean;
  /** `realpathSync(path)`, with the long names of a Windows path. */
  realpath(path: string): string;
}

/** Windows also knows `runneradmin` as `RUNNER~1`. The bundler uses the long name, and `realpathSync` keeps what it gets. */
const SHORT_NAME = /~\d/;
const isShort = (path: string) => process.platform === 'win32' && SHORT_NAME.test(path);

/** The folder of an app, for every later step. It stays a link, unless the link leads to a short Windows name. */
export function appFolder(path: string): string {
  const folder = resolve(path);
  if (process.platform !== 'win32' || !existsSync(folder)) return folder;
  const real = realpathSync(folder);
  return isShort(real) ? realpathSync.native(real) : folder;
}

export const diskIo: FileLookupIo = {
  *list(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) yield { name: entry.name, file: entry.isFile() };
  },
  stat(path) {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  isLink: (path) => lstatSync(path).isSymbolicLink(),
  realpath(path) {
    const real = realpathSync(path);
    return isShort(real) ? realpathSync.native(real) : real;
  },
};

/**
 * Names that a disk may know under another spelling: outside ASCII (composed or not), or with the `~`
 * of a short Windows name. A listing cannot answer for them.
 */
const PLAIN_NAME = /^[\x20-\x7d]+$/;

export interface FileLookup {
  isFile(path: string): boolean;
  /** The real path. Throws when there is nothing, as `realpathSync`. */
  realpath(path: string): string;
  /** Forgets every answer: a file may have come, gone or become a link. */
  forget(): void;
}

/** File questions answered from one listing per folder, until `forget()`. */
export function createFileLookup(io: FileLookupIo = diskIo): FileLookup {
  // Of each folder: its plain files, and every name in it in lower case. Null: it cannot be listed.
  const folders = new Map<string, { files: Set<string>; names: Set<string> } | null>();
  const realFolders = new Map<string, string>();

  function folder(dir: string) {
    let found = folders.get(dir);
    if (found !== undefined) return found;
    const files = new Set<string>();
    const names = new Set<string>();
    // The folder above was listed and does not name this one: most `<import>/index` names end here.
    const above = folders.get(dirname(dir));
    const name = basename(dir);
    if (above && PLAIN_NAME.test(name) && !above.names.has(name.toLowerCase())) {
      folders.set(dir, (found = { files, names }));
      return found;
    }
    try {
      for (const entry of io.list(dir)) {
        names.add(entry.name.toLowerCase());
        if (entry.file) files.add(entry.name);
      }
      found = { files, names };
    } catch (error: any) {
      // A folder that may be entered but not listed still has files.
      found = error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? { files, names } : null;
    }
    folders.set(dir, found);
    return found;
  }

  function realFolder(dir: string): string {
    const parent = dirname(dir);
    if (parent === dir) return io.realpath(dir);
    let real = realFolders.get(dir);
    if (real === undefined) realFolders.set(dir, (real = realOf(dir)));
    return real;
  }

  function realOf(path: string): string {
    const parent = dirname(path);
    if (parent === path || SHORT_NAME.test(basename(path)) || io.isLink(path)) return io.realpath(path);
    return resolve(realFolder(parent), basename(path));
  }

  return {
    isFile(path) {
      const full = resolve(path);
      const name = basename(full);
      const listed = PLAIN_NAME.test(name) ? folder(dirname(full)) : null;
      if (!listed) return io.stat(path);
      if (listed.files.has(name)) return true;
      // Listed under another case, as a link or as a folder: the disk decides.
      return listed.names.has(name.toLowerCase()) && io.stat(path);
    },
    realpath: (path) => realOf(resolve(path)),
    forget() {
      folders.clear();
      realFolders.clear();
    },
  };
}
