import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { diffStat, unifiedDiff } from '../merge.ts';
import { filesFor } from './files.ts';
import { moduleDir, readLock } from './lock.ts';
import { openRegistry, registryLocation } from './remote.ts';
import {
  LOCK_FILE,
  MODULES_DIR,
  OFFICIAL,
  normalize,
  sha256,
  type LockEntry,
  type ModulesLock,
  type OpenedRegistry,
  type RegistryItem,
  type RegistryLocation,
} from './types.ts';

export interface RegistryContext {
  root: string;
  registries?: Record<string, RegistryLocation>;
  repo?: string | null;
  registry?: string | null;
}

export interface DiffModulesContext extends RegistryContext {
  targets: string[];
  stat?: boolean;
  log?: (line: string) => void;
}

export interface DiffChange {
  path: string;
  op: string;
  stat: string;
  patch?: string;
}

export interface DiffModuleResult {
  name: string;
  version: string;
  /** `version`, or `version+dirty.<hash>` when the app edited its copy (bake status). */
  label: string;
  latest: string;
  local: DiffChange[];
  upstream: DiffChange[];
  missing: string[];
  own: string[];
}

/** A registry module as the app has it now, against the version the lock recorded (`bake status`). */
export interface ModuleStatus {
  name: string;
  module: string | null;
  registry: string;
  /** The version the lock recorded: the base the app's copy came from. */
  version: string;
  /** Whether the folder differs from that version: an edited, deleted or added file. */
  dirty: boolean;
  /** Locked files whose text differs from the registry's. */
  modified: string[];
  /** Locked files the app deleted. */
  deleted: string[];
  /** Files in the folder the lock does not list: the app's own additions. */
  own: string[];
  /**
   * `2.1.0` for an untouched copy, `2.1.0+dirty.<8 hex>` for an edited one: the version it came from
   * and, as semver build metadata, a hash of the app's files, so two different edits of one version
   * have two labels.
   */
  label: string;
}

const rel = (root: string, p: string): string => relative(root, p).split(sep).join('/');
export const readTextOrNull = (file: string): string | null =>
  existsSync(file) ? normalize(readFileSync(file, 'utf8')) : null;
export const formatDiffStat = (before: string | null | undefined, after: string | null | undefined): string => {
  const { added, removed } = diffStat(before ?? '', after ?? '');
  return `+${added} -${removed}`;
};

/**
 * Opens registries by location once per command. `ctx`: { root, registries (bake.config.ts),
 * repo (the checkout bake runs from, for the official registry), registry (--registry) }.
 */
export function openRegistries(ctx: RegistryContext) {
  const open = new Map<string, Promise<OpenedRegistry>>();
  /** The registry of a lock entry or request: { reg, label } (label: what the lock records). */
  return async function get(alias?: string | null): Promise<{ reg: OpenedRegistry; label: string }> {
    const label = ctx.registry ?? alias ?? OFFICIAL;
    const location =
      ctx.registry ?? registryLocation(alias ?? OFFICIAL, { registries: ctx.registries, repo: ctx.repo });
    const key = typeof location === 'string' ? location : location.url;
    if (!open.has(key)) open.set(key, openRegistry(location, { cwd: ctx.root, label }));
    return { reg: await open.get(key)!, label };
  };
}

/** The base item of a locked module: the registry's copy of the locked version, checked against the lock. */
export async function lockedItem(
  reg: OpenedRegistry,
  name: string,
  entry: LockEntry,
): Promise<RegistryItem & { sha256: string }> {
  const item = await reg.item(name, entry.version);
  if (entry.sha256 && item.sha256 !== entry.sha256) {
    throw new Error(
      `${name}@${entry.version} in registry ${reg.label} is not the one ${LOCK_FILE} recorded (sha256 ${item.sha256.slice(0, 12)}…, locked ${entry.sha256.slice(0, 12)}…): a published version changed in place. Do not trust it; ask the registry's owner, or pin another registry with --registry.`,
    );
  }
  return item;
}

/** The modules a command acts on: `name` (must be locked) or every locked module. */
export function selectedModules(lock: ModulesLock, name?: string | null): string[] {
  if (!name) return Object.keys(lock.modules).sort();
  if (!lock.modules[name]) throw new Error(`${name} is not in ${LOCK_FILE} (bake add ${name} adds it)`);
  return [name];
}

/** Files of the app's module folder that the lock does not list (the app's own additions). */
export function untrackedFiles(dir: string, entry: LockEntry): string[] {
  if (!existsSync(dir)) return [];
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((e) => (statSync(join(d, e)).isDirectory() ? walk(join(d, e)) : [rel(dir, join(d, e))]));
  return walk(dir)
    .filter((p) => !(p in entry.files))
    .sort();
}

/** `2.1.0`, or `2.1.0+dirty.<8 hex of the app's files>` when the app edited its copy. */
export function versionLabel(version: string, localHash: string | null): string {
  return localHash ? `${version}+dirty.${localHash.slice(0, 8)}` : version;
}

/**
 * Each locked module (or `name`) against the version it came from, from the lock's hashes alone (no
 * registry): which files the app modified, deleted or added, and the label `bake status`, `bake diff`
 * and the native fingerprint print for it.
 */
export function moduleStatus(root: string, name?: string | null): ModuleStatus[] {
  const lock = readLock(root);
  return selectedModules(lock, name).map((n) => {
    const entry = lock.modules[n]!;
    const dir = moduleDir(root, n);
    const modified: string[] = [];
    const deleted: string[] = [];
    const present: [string, string][] = [];
    for (const [p, h] of Object.entries(entry.files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const text = readTextOrNull(join(dir, p));
      if (text === null) {
        deleted.push(p);
        continue;
      }
      const local = sha256(text);
      if (local !== h) modified.push(p);
      present.push([p, local]);
    }
    const own = untrackedFiles(dir, entry);
    for (const p of own) present.push([p, sha256(readTextOrNull(join(dir, p)) ?? '')]);
    const dirty = modified.length > 0 || deleted.length > 0 || own.length > 0;
    // The app's copy as it is: every file it has, by path and hash, and the ones it deleted.
    const localHash = dirty
      ? sha256(
          [
            ...present.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([p, h]) => `${p}\0${h}`),
            ...deleted.map((p) => `${p}\0-`),
          ].join('\n'),
        )
      : null;
    return {
      name: n,
      module: entry.module ?? null,
      registry: entry.registry,
      version: entry.version,
      dirty,
      modified,
      deleted,
      own,
      label: versionLabel(entry.version, localHash),
    };
  });
}

/** bake status: each registry module's version and whether the app edited it. */
export function statusModules(
  name: string | null | undefined,
  { root, log = () => {} }: { root: string; log?: (line: string) => void },
): { modules: ModuleStatus[] } {
  const modules = moduleStatus(root, name);
  const width = Math.max(0, ...modules.map((m) => m.name.length));
  const labelWidth = Math.max(0, ...modules.map((m) => m.label.length));
  for (const m of modules) {
    const parts = [
      m.modified.length ? `modified: ${m.modified.join(', ')}` : '',
      m.deleted.length ? `deleted: ${m.deleted.join(', ')}` : '',
      m.own.length ? `added: ${m.own.join(', ')}` : '',
    ].filter(Boolean);
    log(`${m.name.padEnd(width)}  ${m.label.padEnd(labelWidth)}  ${m.dirty ? `dirty (${parts.join('; ')})` : 'clean'}`);
  }
  if (!modules.length) log(`no registry modules (${LOCK_FILE} lists none)`);
  else if (modules.some((m) => m.dirty))
    log(
      'bake module diff <name> shows the edits; of them, only a spec (<Name>.native.ts) edit can change the OTA fingerprint',
    );
  return { modules };
}

/**
 * Local edits against the locked version, and the registry's changes from the locked version
 * to its latest (for the app's targets). `ctx`: { root, targets, registries, repo, registry,
 * stat (no patches), log }.
 */
export async function diffModules(
  name: string | null | undefined,
  ctx: DiffModulesContext,
): Promise<{ modules: DiffModuleResult[] }> {
  const { root, targets, log = () => {} } = ctx;
  const lock = readLock(root);
  const get = openRegistries(ctx);
  const out: DiffModuleResult[] = [];
  for (const n of selectedModules(lock, name)) {
    const entry = lock.modules[n]!;
    const { reg } = await get(ctx.registry ? null : entry.registry);
    const base = await lockedItem(reg, n, entry);
    const latestVersion = reg.entry(n).latest;
    const latest = latestVersion === entry.version ? base : await reg.item(n, latestVersion);
    const dir = moduleDir(root, n);
    const local: DiffChange[] = [];
    for (const f of base.files.filter((f) => f.path in entry.files)) {
      const text = readTextOrNull(join(dir, f.path));
      if (text === f.content) continue;
      local.push({
        path: f.path,
        op: text === null ? 'D' : 'M',
        stat: formatDiffStat(f.content, text),
        ...(ctx.stat
          ? {}
          : {
              patch: unifiedDiff(f.content, text, {
                from: `a/${f.path} (${n}@${entry.version})`,
                to: `b/${f.path} (local)`,
              }),
            }),
      });
    }
    const upstream: DiffChange[] = [];
    if (latest !== base) {
      const want = filesFor(latest.files, targets);
      const paths = [
        ...new Set([...want.map((f) => f.path), ...base.files.filter((f) => f.path in entry.files).map((f) => f.path)]),
      ].sort();
      for (const p of paths) {
        const a = base.files.find((f) => f.path === p)?.content ?? null;
        const b = want.find((f) => f.path === p)?.content ?? null;
        if (a === b) continue;
        upstream.push({
          path: p,
          op: a === null ? 'A' : b === null ? 'D' : 'M',
          stat: formatDiffStat(a, b),
          ...(ctx.stat
            ? {}
            : {
                patch: unifiedDiff(a, b, {
                  from: `a/${p} (${n}@${entry.version})`,
                  to: `b/${p} (${n}@${latestVersion})`,
                }),
              }),
        });
      }
    }
    // Files of a target the app declares that the add did not copy (a target added later).
    const missing = filesFor(base.files, targets)
      .filter((f) => !(f.path in entry.files) && !existsSync(join(dir, f.path)))
      .map((f) => f.path);
    const own = untrackedFiles(dir, entry);
    const label = moduleStatus(root, n)[0]!.label;
    out.push({ name: n, version: entry.version, label, latest: latestVersion, local, upstream, missing, own });
    const state = [
      local.length ? `${local.length} local change${local.length === 1 ? '' : 's'}` : 'no local changes',
      latestVersion === entry.version ? 'up to date' : `${latestVersion} available`,
    ].join(', ');
    log(`${n}  ${label}${latestVersion === entry.version ? '' : ` → ${latestVersion}`}  (${state})`);
    if (local.length) {
      log(`  local changes against ${n}@${entry.version}:`);
      for (const c of local) log(`    ${c.op} ${MODULES_DIR}/${n}/${c.path}  (${c.stat})`);
    }
    if (upstream.length) {
      log(`  registry changes ${entry.version} → ${latestVersion}:`);
      for (const c of upstream) log(`    ${c.op} ${c.path}  (${c.stat})`);
    }
    if (missing.length) log(`  not copied (a target added since): ${missing.join(', ')}; bake add ${n} copies them`);
    if (own.length) log(`  the app's own files (not from the registry): ${own.join(', ')}`);
    if (!ctx.stat) {
      for (const c of [...local, ...upstream]) if (c.patch) log(c.patch.trimEnd());
    }
  }
  if (!out.length) log(`no registry modules (${LOCK_FILE} lists none)`);
  return { modules: out };
}
