import { readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { PendingChange } from './types.ts';

export const IGNORED_DIRS = new Set(['node_modules', 'dist', '.bake', '.git']);
export const NATIVE_SOURCES = new Set(['.swift', '.m', '.mm', '.h', '.kt', '.java', '.rs', '.c', '.cc', '.cpp']);

export type WatchedFileKind = 'desktop-native-plugin' | 'native-source' | 'app-source';

export interface WatchDirEntry {
  name: string;
  isDirectory(): boolean;
}

export interface WatchFsDeps {
  readdirSync?: (dir: string) => readonly WatchDirEntry[];
}

/** Whether a changed path (relative to the root) can change the bundle. */
export function watchedChange(rel?: string | null): boolean {
  if (!rel) return false;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => IGNORED_DIRS.has(p) || p.startsWith('.'))) return false;
  const name = parts[parts.length - 1];
  return !(name.endsWith('~') || name.endsWith('.swp') || name.endsWith('.tmp'));
}

/** The files under `root` a change of which counts (watchedChange), relative, with `/`. */
export function watchedFiles(root: string, deps: WatchFsDeps = {}): Set<string> {
  const readDir = deps.readdirSync ?? ((dir: string) => readdirSync(dir, { withFileTypes: true }));
  const out = new Set<string>();
  const walk = (dir: string, rel: string) => {
    let entries: readonly WatchDirEntry[];
    try {
      entries = readDir(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (!watchedChange(path)) continue;
      if (e.isDirectory()) walk(join(dir, e.name), path);
      else out.add(path);
    }
  };
  walk(root, '');
  return out;
}

/** Classifies a normalized `/` relative path into a desktop plugin rebuild, non-reloaded native code, or app source. */
export function classifyWatchedFile(
  file: string,
  opts: { targets: readonly string[]; hasExplicitHost: boolean; managedPlugins: boolean },
): WatchedFileKind {
  const desktopPluginsManaged = !opts.hasExplicitHost || opts.managedPlugins;
  const ext = extname(file).toLowerCase();
  const isNativeSource = NATIVE_SOURCES.has(ext);
  const isDesktopNativeJson =
    desktopPluginsManaged &&
    file.startsWith('native/') &&
    file.endsWith('.native.json') &&
    (opts.targets.includes('mac') || opts.targets.includes('windows'));
  if (isNativeSource || isDesktopNativeJson) {
    const isDesktopNative =
      desktopPluginsManaged &&
      file.startsWith('native/') &&
      (isDesktopNativeJson ||
        (opts.targets.includes('mac') && ext === '.swift') ||
        (opts.targets.includes('windows') && ext === '.rs'));
    if (isDesktopNative) return 'desktop-native-plugin';
    if (isNativeSource) return 'native-source';
  }
  return 'app-source';
}

/** FSEvents on macOS can replay writes made just before the watcher started; ctime still updates on atomic replace. */
export function isStaleWatchCtime(ctimeMs: number, watchStartedAt: number): boolean {
  return Boolean(watchStartedAt && ctimeMs < watchStartedAt);
}

/** macOS can report the watched root directory's own basename as an ENOENT `change` event within itself. */
export function isDarwinRootDirNoise(opts: {
  watchStartedAt: number;
  errorCode?: string;
  eventType: string;
  rel: string;
  rootBasename: string;
}): boolean {
  return Boolean(
    opts.watchStartedAt && opts.errorCode === 'ENOENT' && opts.eventType === 'change' && opts.rel === opts.rootBasename,
  );
}

/** What a file's `stat` (with `bigint`) says of its last save. */
export interface SaveStamp {
  ctimeNs: bigint;
  ino: bigint;
  size: bigint;
}

/**
 * Tells a second report of one save from a new save. macOS can report a save again about 50 ms later, when its build
 * runs already. Each save gives the file another change time, also one that keeps its size or puts old content back.
 */
export function createSaveFilter(): {
  isRepeat(file: string, stamp: SaveStamp): boolean;
  /** `path` went or came. The files below a folder that is moved keep their stamps, so the next report of each is new. */
  forget(path: string): void;
} {
  const last = new Map<string, SaveStamp>();
  return {
    isRepeat(file, stamp) {
      const before = last.get(file);
      last.set(file, stamp);
      // A file system with a coarse clock (HFS+, FAT, some network drives) can give two saves one change time.
      if (!before || stamp.ctimeNs % 10_000_000n === 0n) return false;
      return before.ctimeNs === stamp.ctimeNs && before.ino === stamp.ino && before.size === stamp.size;
    },
    forget(path) {
      for (const file of last.keys()) if (file === path || file.startsWith(`${path}/`)) last.delete(file);
    },
  };
}

/** Coalesces file saves within a debounce window, preserving the earliest save timestamp and reason. */
export function mergePendingChange(
  current: PendingChange | null,
  files: readonly string[],
  structural: boolean,
  at: number,
  reason = 'save',
): PendingChange {
  const next: PendingChange = current
    ? { at: current.at, reason: current.reason, files: [...current.files], structural: current.structural }
    : { at, reason, files: [], structural: false };
  for (const f of files) {
    if (!next.files.includes(f)) next.files.push(f);
  }
  if (structural) next.structural = true;
  return next;
}

/**
 * Calls `run` once, `ms` after the last call. On a busy machine the time can be up while file changes
 * still wait to be read: Node runs timers first. `setImmediate` lets them be read, and start the time again.
 */
export function createDebounce(run: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ready: ReturnType<typeof setImmediate> | undefined;
  return () => {
    clearTimeout(timer);
    clearImmediate(ready);
    timer = setTimeout(() => (ready = setImmediate(run)), ms);
  };
}
