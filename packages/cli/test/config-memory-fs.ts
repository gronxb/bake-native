import { dirname, relative, resolve } from 'node:path';
import type { ConfigFs } from '../cli/config/fs.ts';

export interface MemoryFsSpec {
  root: string;
  cwd?: string;
  /** Map of relative (to `root`) or absolute file paths to UTF-8 contents. */
  files?: Record<string, string>;
  /** Explicit directories (useful for empty directories). */
  dirs?: string[];
  /** Map of symlink path (relative to `root` or absolute) to target path (relative to `root` or absolute). */
  symlinks?: Record<string, string>;
  /** Directories for which `readdirSync` throws. */
  unreadableDirs?: string[];
}

/** In-memory `ConfigFs` implementation for zero-disk-I/O unit testing. */
export function createMemoryFs(spec: MemoryFsSpec): ConfigFs {
  const root = resolve(spec.root);
  const cwd = spec.cwd ? resolve(spec.cwd) : root;
  const files = new Map<string, string>();
  const dirs = new Set<string>([root]);
  const symlinks = new Map<string, string>();
  const unreadableDirs = new Set<string>();

  const toAbs = (p: string) => resolve(root, p);
  const addAncestors = (absPath: string) => {
    let cur = dirname(absPath);
    while (cur !== dirname(cur)) {
      dirs.add(cur);
      cur = dirname(cur);
    }
    dirs.add(cur);
  };

  for (const d of spec.dirs ?? []) {
    const abs = toAbs(d);
    dirs.add(abs);
    addAncestors(abs);
  }
  for (const [p, content] of Object.entries(spec.files ?? {})) {
    const abs = toAbs(p);
    files.set(abs, content);
    addAncestors(abs);
  }
  for (const [link, target] of Object.entries(spec.symlinks ?? {})) {
    const absLink = toAbs(link);
    const absTarget = toAbs(target);
    symlinks.set(absLink, absTarget);
    addAncestors(absLink);
  }
  for (const d of spec.unreadableDirs ?? []) {
    unreadableDirs.add(toAbs(d));
  }

  const resolveSymlinkChain = (absPath: string): string => {
    // Walk symlinked prefixes so paths inside a symlinked directory resolve to the real target path.
    let current = resolve(absPath);
    for (let depth = 0; depth < 16; depth++) {
      let replaced = false;
      for (const [link, target] of symlinks.entries()) {
        if (current === link) {
          current = target;
          replaced = true;
          break;
        }
        const rel = relative(link, current);
        if (rel && !rel.startsWith('..') && rel !== current) {
          current = resolve(target, rel);
          replaced = true;
          break;
        }
      }
      if (!replaced) break;
    }
    return current;
  };

  const hasEntry = (absPath: string): boolean => {
    if (files.has(absPath) || dirs.has(absPath) || symlinks.has(absPath)) return true;
    const real = resolveSymlinkChain(absPath);
    return real !== absPath && (files.has(real) || dirs.has(real));
  };

  return {
    cwd: () => cwd,
    existsSync(path) {
      return hasEntry(resolve(cwd, path));
    },
    statSync(path) {
      const real = resolveSymlinkChain(resolve(cwd, path));
      if (files.has(real)) return { isFile: () => true, isDirectory: () => false };
      if (dirs.has(real)) return { isFile: () => false, isDirectory: () => true };
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    },
    lstatSync(path) {
      const abs = resolve(cwd, path);
      if (symlinks.has(abs)) return { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true };
      const real = resolveSymlinkChain(abs);
      if (files.has(real)) return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false };
      if (dirs.has(real)) return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false };
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    },
    readdirSync(path) {
      const real = resolveSymlinkChain(resolve(cwd, path));
      if (unreadableDirs.has(real)) throw Object.assign(new Error(`EACCES: ${path}`), { code: 'EACCES' });
      if (!dirs.has(real)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
      const children = new Set<string>();
      for (const candidate of [...files.keys(), ...dirs.values(), ...symlinks.keys()]) {
        if (dirname(candidate) === real && candidate !== real) {
          children.add(relative(real, candidate));
        }
      }
      return [...children].sort();
    },
    realpathSync(path) {
      const real = resolveSymlinkChain(resolve(cwd, path));
      if (!files.has(real) && !dirs.has(real)) {
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
      }
      return real;
    },
    readFileSync(path) {
      const real = resolveSymlinkChain(resolve(cwd, path));
      const content = files.get(real);
      if (content === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
      return content;
    },
  };
}
