/** The parts of a package.json that say which file an import gets. */
export interface PackageManifest {
  name?: string;
  version?: string;
  main?: string;
  module?: string;
  exports?: ExportTarget;
  imports?: Record<string, ExportTarget>;
  browser?: FileField;
  'react-native'?: FileField;
}

export type ExportTarget = string | null | undefined | ExportTarget[] | { [key: string]: ExportTarget };

/** A `browser` or `react-native` field: one entry file, or other files (or none) for single modules. */
export type FileField = string | Record<string, string | false>;

/** The file a target names under `conditions`: null when it is closed, undefined when nothing matches. */
function pick(target: ExportTarget, conditions: ReadonlySet<string>): string | null | undefined {
  if (typeof target === 'string') return target;
  if (!target) return target as null | undefined;
  if (Array.isArray(target)) return target.map((one) => pick(one, conditions)).find((file) => file);
  for (const [name, one] of Object.entries(target)) {
    if (name !== 'default' && !conditions.has(name)) continue;
    const file = pick(one, conditions);
    if (file !== undefined) return file;
  }
  return undefined;
}

/** `exports` as a table with one row for each subpath, also when the package has only a main entry. */
function table(exports: ExportTarget): Record<string, ExportTarget> {
  if (!exports) return {};
  const rows = typeof exports === 'object' && !Array.isArray(exports) ? Object.keys(exports) : [];
  return rows.some((key) => key.startsWith('.')) ? (exports as Record<string, ExportTarget>) : { '.': exports };
}

function lookUp(rows: Record<string, ExportTarget>, key: string, conditions: ReadonlySet<string>): string | undefined {
  if (key in rows && !key.includes('*')) return pick(rows[key], conditions) ?? undefined;
  // Node takes the pattern with the longest text before its star.
  let best: { row: string; star: string } | undefined;
  for (const row of Object.keys(rows)) {
    const [before, after] = row.split('*');
    if (after === undefined || !key.startsWith(before!) || !key.endsWith(after)) continue;
    if (key.length < row.length || (best && best.row.indexOf('*') >= before!.length)) continue;
    best = { row, star: key.slice(before!.length, key.length - after.length) };
  }
  return best && pick(rows[best.row], conditions)?.replaceAll('*', () => best.star);
}

/** The file behind `<package>` (subpath `.`) or `<package>/<subpath>` in `exports`. */
export const exportedFile = (manifest: PackageManifest, subpath: string, conditions: ReadonlySet<string>) =>
  lookUp(table(manifest.exports), subpath, conditions);

/** The target of a package's own `#name` import. */
export const importedFile = (manifest: PackageManifest, name: string, conditions: ReadonlySet<string>) =>
  lookUp(manifest.imports ?? {}, name, conditions);

/**
 * Every file the package names for React Native only. A file with a star stands for all files of that
 * pattern. The list does not depend on what the app imports, so an import added later cannot change
 * the file that an earlier one got.
 */
export function nativeFiles(manifest: PackageManifest, conditionSets: ReadonlySet<string>[]): string[] {
  const files = new Set<string>();
  for (const conditions of conditionSets) {
    const native = new Set([...conditions, 'react-native']);
    for (const target of [...Object.values(table(manifest.exports)), ...Object.values(manifest.imports ?? {})]) {
      const file = pick(target, native);
      if (file && file !== pick(target, conditions)) files.add(file);
    }
  }
  const field = manifest['react-native'];
  if (typeof field === 'string') {
    if (!manifest.exports) files.add(field);
  } else {
    for (const file of Object.values(field ?? {})) if (file) files.add(file);
  }
  return [...files];
}

/** What a field that maps modules has for a file (`./lib/a.js`, also written `./lib/a`) or a module name. */
export function mappedModule(field: FileField | undefined, module: string): string | false | undefined {
  if (!field || typeof field === 'string') return undefined;
  for (const key of [module, module.replace(/\.[cm]?js$/, ''), module.replace(/\/index\.[cm]?js$/, '')]) {
    if (Object.hasOwn(field, key)) return field[key];
  }
  return undefined;
}

/** The file behind `<package>`, with `main` for a package without `exports`. */
export function mainFile(manifest: PackageManifest, conditions: ReadonlySet<string>): string {
  const file = exportedFile(manifest, '.', conditions) ?? manifest.module ?? manifest.main ?? 'index.js';
  return file.startsWith('./') ? file : `./${file}`;
}

/** The file for browsers that an entry has in place of `taken`, the file it gives without them. */
export function browserFile(
  manifest: PackageManifest,
  subpath: string,
  conditions: ReadonlySet<string>,
  taken: string,
): string | undefined {
  const { browser } = manifest;
  if (manifest.exports) {
    const file = exportedFile(manifest, subpath, new Set([...conditions, 'browser']));
    if (file && file !== exportedFile(manifest, subpath, conditions)) return file;
  } else if (typeof browser === 'string') {
    return subpath === '.' ? browser : undefined;
  }
  return mappedModule(browser, taken) || undefined;
}

const MADE_FOR_REACT_NATIVE = /^(?:react-native|expo)(?:[-/]|$)|^@(?:react-native(?:-[\w-]+)?|expo)\//;

/** `react-native` itself, or a package that is made for it and needs it. */
export const needsReactNative = (module: string): boolean => MADE_FOR_REACT_NATIVE.test(module);

const BARE = /^(?:@[^/:]+\/)?[^./\\:#\0@][^/\\:]*(?=\/|$)/;

/** The package that an import names. A path, a `#` import and a module with a scheme (`node:fs`) name none. */
export const packageName = (source: string): string | undefined => BARE.exec(source)?.[0];
