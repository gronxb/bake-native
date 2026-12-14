import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { declaredPaths } from '../deps/types.ts';
import { hasConflictMarkers } from '../merge.ts';
import { classify, desktopViewPlatforms, platformsOf, specName, walkFiles } from './files.ts';
import { safePath } from './remote.ts';
import {
  LEGACY_LOCK_FILE,
  LOCK_FILE,
  LOCK_FORMAT,
  MODULES_DIR,
  MODULE_SLUG,
  OFFICIAL,
  RESERVED_MODULE_DIRS,
  sha256,
  type AppModule,
  type LockEntry,
  type ModulesLock,
  type RegistryItem,
  type RegistryKind,
} from './types.ts';
import { parseVersion } from './versions.ts';

/** An empty lock. */
export const emptyLock = (): ModulesLock => ({
  $comment:
    'Written by bake add / bake module upgrade: the registry version and file hashes each module in native/ came from. Commit it.',
  format: LOCK_FORMAT,
  modules: {},
});

function lockName(root: string): string {
  if (!existsSync(join(root, LEGACY_LOCK_FILE))) return LOCK_FILE;
  if (existsSync(join(root, LOCK_FILE)))
    throw new Error(
      `Both ${LOCK_FILE} and ${LEGACY_LOCK_FILE} exist: reconcile their module versions and hashes into ${LOCK_FILE}, then remove ${LEGACY_LOCK_FILE}`,
    );
  return LEGACY_LOCK_FILE;
}

/** Read-only commands also read the original filename without modifying the app. */
export function readLock(root: string): ModulesLock {
  const filename = lockName(root);
  const file = join(root, filename);
  if (!existsSync(file)) return emptyLock();
  let lock: any;
  try {
    lock = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${filename}: not JSON (${(e as Error).message}); restore it from version control`);
  }
  if (lock?.format !== LOCK_FORMAT)
    throw new Error(`${filename}: format ${JSON.stringify(lock?.format)}; this bake reads format ${LOCK_FORMAT}`);
  if (!lock.modules || typeof lock.modules !== 'object') throw new Error(`${filename}: "modules" is missing`);
  for (const [name, m] of Object.entries<any>(lock.modules)) {
    if (!MODULE_SLUG.test(name) || RESERVED_MODULE_DIRS.has(name))
      throw new Error(`${filename}: ${JSON.stringify(name)} is not a module name`);
    if (!parseVersion(m?.version)) throw new Error(`${filename}: ${name}: "version" is missing`);
    if (typeof m.registry !== 'string') throw new Error(`${filename}: ${name}: "registry" is missing`);
    if (!m.files || typeof m.files !== 'object') throw new Error(`${filename}: ${name}: "files" is missing`);
    for (const [p, h] of Object.entries<any>(m.files)) {
      safePath(p, `${filename}: ${name}`);
      if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(`${filename}: ${name}: ${p}: not a sha256`);
    }
  }
  return lock;
}

/** Writes the lock: modules sorted by name, files by path. */
export function writeLock(root: string, lock: ModulesLock): void {
  const modules = Object.fromEntries(
    Object.keys(lock.modules)
      .sort()
      .map((n) => {
        const m = lock.modules[n]!;
        return [
          n,
          {
            ...m,
            registry: m.registry === /* bake-legacy-name */ 'octapus' ? OFFICIAL : m.registry,
            files: Object.fromEntries(
              Object.keys(m.files)
                .sort()
                .map((p) => [p, m.files[p]!]),
            ),
          },
        ]; // bake-legacy-name
      }),
  );
  const filename = lockName(root);
  const current = join(root, filename);
  const temp = `${current}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify({ ...lock, ...emptyLock(), modules }, null, 2) + '\n');
    renameSync(temp, current);
    if (filename !== LOCK_FILE) renameSync(current, join(root, LOCK_FILE));
  } finally {
    rmSync(temp, { force: true });
  }
}

/** The lock entry for `item` with the files `copied` (paths). */
export function lockEntry(item: RegistryItem, registry: string, copied: string[]): LockEntry {
  return {
    registry,
    module: item.module,
    ...(item.kind === 'view' ? { kind: 'view' as const } : {}),
    version: item.version,
    sha256: item.sha256,
    files: Object.fromEntries(item.files.filter((f) => copied.includes(f.path)).map((f) => [f.path, f.sha256])),
  };
}

export const moduleDir = (root: string, name: string): string => join(root, MODULES_DIR, name);

/**
 * The modules (and registry custom views) in the app's native/ folder: every native/<name>/ with a
 * `<Name>.native.ts` spec, locked or written by the app itself.
 */
export function appModules(root: string): AppModule[] {
  const base = join(root, MODULES_DIR);
  if (!existsSync(base)) return [];
  const out: AppModule[] = [];
  for (const name of readdirSync(base).sort()) {
    const dir = join(base, name);
    if (RESERVED_MODULE_DIRS.has(name) || !statSync(dir).isDirectory()) continue;
    const all = walkFiles(dir).map((path) => ({ path, ...classify(path) }));
    const module = specName(all);
    if (!module) continue;
    // The native dependencies' folders and binaries (<Module>.native.json) are not its sources.
    const skip = declaredPaths(dir, module);
    const specEntry = all.find((f) => f.role === 'spec');
    const specText = specEntry ? readFileSync(join(dir, specEntry.path), 'utf8') : '';
    const kind: RegistryKind = /\bextends\s+NativeView\b/.test(specText) ? 'view' : 'module';
    // The linker generates module contracts itself. A view's generated component is client source.
    if (kind === 'module') skip.push('generated');
    const files = all
      .filter((f) => !skip.some((p) => f.path === p || f.path.startsWith(`${p}/`)))
      .map((f) => ({ path: f.path, ...classify(f.path, kind) }));
    if (kind === 'view') desktopViewPlatforms(files, (f) => readFileSync(join(dir, f.path), 'utf8'));
    out.push({ name, module, kind, dir, files, platforms: platformsOf(files) });
  }
  return out;
}

/** The registry custom views (`kind === 'view'`) in the app's `native/` folder. */
export function appViewModules(root: string): AppModule[] {
  return appModules(root).filter((m) => m.kind === 'view');
}

/**
 * Fail closed on the app's modules before a build (`bake build`, `bake check`): { errors, warnings },
 * each a message.
 *
 * Errors: a lock that does not parse; a locked module whose folder or one of whose locked files was
 * deleted; a module file with conflict markers left by `bake upgrade`; a module whose spec name is
 * not the one the lock recorded; two modules with one spec name. Warnings: a locked spec edited in
 * the app (the glue follows the app's spec; `bake diff` shows the change).
 */
export function verifyModules(root: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  let lock: ModulesLock;
  try {
    lock = readLock(root);
  } catch (e) {
    return { errors: [(e as Error).message], warnings };
  }
  const filename = lockName(root);
  const present = appModules(root);
  for (const [name, entry] of Object.entries(lock.modules)) {
    const dir = moduleDir(root, name);
    if (!existsSync(dir)) {
      errors.push(
        `${MODULES_DIR}/${name} was deleted, but ${filename} still lists ${name}@${entry.version}: restore it (bake add ${name} --overwrite) or remove the module (bake module remove ${name})`,
      );
      continue;
    }
    const missing = Object.keys(entry.files).filter((p) => !existsSync(join(dir, p)));
    if (missing.length)
      errors.push(
        `${MODULES_DIR}/${name}: ${missing.join(', ')} ${missing.length === 1 ? 'was' : 'were'} deleted, but ${filename} lists ${missing.length === 1 ? 'it' : 'them'} (${name}@${entry.version}): restore with bake add ${name} --overwrite, or remove the module (bake module remove ${name})`,
      );
    const mod = present.find((m) => m.name === name);
    if (!mod) {
      if (!missing.length)
        errors.push(
          `${MODULES_DIR}/${name} has no <Name>.native.ts spec, but ${filename} lists ${name}@${entry.version}`,
        );
      continue;
    }
    if (entry.module && mod.module !== entry.module)
      errors.push(
        `${MODULES_DIR}/${name}: the spec is ${mod.module}.native.ts, but ${name}@${entry.version} is ${entry.module} (renaming a registry module breaks bake module upgrade: keep the name, or remove it from ${filename} to own it as an app module)`,
      );
    for (const f of mod.files.filter((f) => f.role === 'spec')) {
      const locked = entry.files[f.path];
      if (locked && sha256(readFileSync(join(dir, f.path), 'utf8')) !== locked) {
        warnings.push(
          `${MODULES_DIR}/${name}/${f.path} differs from ${name}@${entry.version}: the generated glue follows your spec, so each implementation must match it (bake module diff ${name} shows the change)`,
        );
      }
    }
  }
  for (const m of present) {
    for (const f of m.files) {
      if (f.role === 'doc' && !/\.(md|txt|json|ts|js)$/.test(f.path)) continue;
      const text = readFileSync(join(m.dir, f.path), 'utf8');
      if (hasConflictMarkers(text))
        errors.push(
          `${MODULES_DIR}/${m.name}/${f.path} has merge conflict markers (from bake module upgrade): resolve them, then build again`,
        );
    }
  }
  const byModule = new Map<string, string[]>();
  for (const m of present) byModule.set(m.module, [...(byModule.get(m.module) ?? []), m.name]);
  for (const [module, names] of byModule)
    if (names.length > 1)
      errors.push(
        `${names.map((n) => `${MODULES_DIR}/${n}`).join(' and ')} both declare ${module}: one native module per name`,
      );
  return { errors, warnings };
}
