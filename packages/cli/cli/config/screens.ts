import { relative } from 'node:path';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import { locate, resolveContainedRelativePath } from './source.ts';
import type { FailFn, ResolvedScreen, ResolvedScreens } from './types.ts';

/** Valid URL/filename-safe launch screen identifier: lowercase alphanumeric, `_`, `-`, starting with `[a-z0-9]`. */
export const SCREEN_ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const SCREEN_ENTRY_EXT_RE = /\.(?:tsx|tsrx|jsx|js|mjs|ts)$/i;

/**
 * `screens`: either a non-empty array of unique screen IDs (first is default) or a non-empty map
 * of screen ID -> `{ entry?: string; default?: boolean }` (at most one `default: true`).
 */
export function validateScreens(
  raw: unknown,
  rootDir: string,
  text: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): ResolvedScreens | undefined {
  if (raw === undefined) return undefined;
  const at = locate(text, 'screens');

  if (Array.isArray(raw)) {
    if (!raw.length) {
      fail(at, `screens must be non-empty, such as screens: ['login', 'main']`);
    }
    const seen = new Set<string>();
    const entries: ResolvedScreen[] = [];
    raw.forEach((item, i) => {
      const where =
        (typeof item === 'string' && locate(text, `'${item}'`)) ||
        (typeof item === 'string' && locate(text, `"${item}"`)) ||
        at;
      if (typeof item !== 'string' || !SCREEN_ID_RE.test(item)) {
        fail(
          where,
          `screens[${i}]: ${JSON.stringify(item)} is not a valid screen id (must match ^[a-z0-9][a-z0-9_-]*$)`,
        );
      }
      if (seen.has(item)) {
        fail(where, `screens[${i}]: "${item}" is listed twice`);
      }
      seen.add(item);
      entries.push({ name: item, default: i === 0 });
    });
    return {
      names: entries.map((e) => e.name),
      defaultScreen: entries[0].name,
      entries,
      allHaveEntries: false,
    };
  }

  if (raw === null || typeof raw !== 'object') {
    fail(
      at,
      `screens must be a non-empty array of screen names or an object mapping screen names to { entry?, default? }, not ${JSON.stringify(raw)}`,
    );
  }

  const keys = Object.keys(raw as Record<string, unknown>);
  if (!keys.length) {
    fail(at, `screens must declare at least one screen, such as screens: { login: { default: true }, main: {} }`);
  }

  const entries: ResolvedScreen[] = [];
  let explicitDefault: string | undefined;

  for (const name of keys) {
    const where = locate(text, name) || at;
    if (!SCREEN_ID_RE.test(name)) {
      fail(where, `screens.${name}: "${name}" is not a valid screen id (must match ^[a-z0-9][a-z0-9_-]*$)`);
    }
    const val = (raw as Record<string, unknown>)[name];
    if (val === null || typeof val !== 'object' || Array.isArray(val)) {
      fail(where, `screens.${name} must be an object { entry?, default? }, not ${JSON.stringify(val)}`);
    }
    const obj = val as Record<string, unknown>;
    const allowed = ['entry', 'default', 'bake', 'firstScreen'];
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) {
        fail(locate(text, k) || where, `unknown key screens.${name}.${k}; allowed: ${allowed.join(', ')}`);
      }
    }
    if (obj.default !== undefined && typeof obj.default !== 'boolean') {
      fail(locate(text, 'default') || where, `screens.${name}.default must be a boolean`);
    }
    if (obj.bake !== undefined && typeof obj.bake !== 'boolean') {
      fail(locate(text, 'bake') || where, `screens.${name}.bake must be a boolean`);
    }
    if (obj.firstScreen !== undefined && obj.firstScreen !== 'empty') {
      fail(
        locate(text, 'firstScreen') || where,
        `screens.${name}.firstScreen must be 'empty' or left out, not ${JSON.stringify(obj.firstScreen)}`,
      );
    }
    if (obj.default === true) {
      if (explicitDefault !== undefined) {
        fail(
          where,
          `screens.${name}.default: at most one screen may set default: true ("${explicitDefault}" is already marked default)`,
        );
      }
      explicitDefault = name;
    }
    let entry: string | undefined;
    let entryAbs: string | undefined;
    if (obj.entry !== undefined) {
      const abs = resolveContainedRelativePath(
        obj.entry,
        `screens.${name}.entry`,
        rootDir,
        where,
        fail,
        SCREEN_ENTRY_EXT_RE,
        'a relative component file (.tsx, .tsrx, .jsx, .js, .mjs, .ts)',
        fs,
      );
      if (!fs.lstatSync(abs).isFile()) {
        fail(where, `screens.${name}.entry: "${obj.entry}" must be a file, not a directory`);
      }
      entryAbs = abs;
      entry = relative(fs.realpathSync(rootDir), abs).replaceAll('\\', '/');
    }
    entries.push({
      name,
      ...(entry ? { entry, entryAbs } : {}),
      default: obj.default === true,
      ...(obj.bake === false ? { bake: false } : {}),
      ...(obj.firstScreen === 'empty' ? { firstScreen: 'empty' as const } : {}),
    });
  }

  const defaultScreen = explicitDefault ?? entries[0].name;
  for (const e of entries) {
    e.default = e.name === defaultScreen;
  }

  return {
    names: entries.map((e) => e.name),
    defaultScreen,
    entries,
    allHaveEntries: entries.every((e) => Boolean(e.entry)),
  };
}
