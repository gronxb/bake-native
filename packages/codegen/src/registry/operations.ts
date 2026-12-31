// bake add / bake upgrade / bake remove: registry modules in an app (docs/design/bake-add.md).
//
// Every function takes the app root and a `log(line)`, returns a summary object (the CLI prints
// it with --json) and throws an Error whose message is what the user sees. Nothing here
// overwrites a file the app changed: `add` refuses, `upgrade` merges three ways (base: the
// version in the lock) and leaves conflict markers, which the build then refuses.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { merge3 } from '../merge.ts';
import { filesFor } from './files.ts';
import { lockEntry, moduleDir, readLock, writeLock } from './lock.ts';
import { parseRequest } from './remote.ts';
import {
  formatDiffStat,
  lockedItem,
  openRegistries,
  readTextOrNull,
  selectedModules,
  untrackedFiles,
  type RegistryContext,
} from './status-diff.ts';
import { ALL_TARGETS, LOCK_FILE, MODULES_DIR, sha256, type RegistryKind } from './types.ts';
import { compareVersions, satisfies } from './versions.ts';

export interface AddModulesContext extends RegistryContext {
  targets: string[];
  overwrite?: boolean;
  dryRun?: boolean;
  bakeVersion?: string;
  log?: (line: string) => void;
}

export interface UpgradeModulesContext extends RegistryContext {
  targets: string[];
  dryRun?: boolean;
  to?: string;
  bakeVersion?: string;
  log?: (line: string) => void;
}

export interface RemoveModuleContext {
  root: string;
  force?: boolean;
  dryRun?: boolean;
  log?: (line: string) => void;
}

interface AddFileChange {
  path: string;
  op: string;
  stat?: string;
  content?: string;
  before?: string | null;
}

export interface AddModuleResult {
  name: string;
  module: string;
  kind: RegistryKind;
  version: string;
  registry: string;
  platforms: string[];
  unsupported: string[];
  files: { path: string; op: string; stat?: string }[];
}

interface UpgradeFileResult {
  op: string;
  text: string | null;
  note?: string;
  conflicts?: number;
}

interface UpgradeFileEntry extends UpgradeFileResult {
  path: string;
  stat: string;
}

export interface UpgradeModuleResult {
  name: string;
  from: string;
  to: string;
  files: Omit<UpgradeFileEntry, 'text'>[];
  conflicts: number;
}

/**
 * Copies modules into native/<name>/. `requests`: ['clipboard', 'acme/camera@1.2.0'].
 * `ctx`: { root, targets, registries, repo, registry, overwrite, dryRun, bakeVersion, log }.
 */
export async function addModules(
  requests: readonly string[],
  ctx: AddModulesContext,
): Promise<{ added: AddModuleResult[]; warnings: string[] }> {
  const { root, targets, log = () => {} } = ctx;
  const get = openRegistries(ctx);
  const lock = readLock(root);
  const queue = requests.map((r) => ({ ...parseRequest(r), requested: true }));
  const done = new Set<string>();
  const results: AddModuleResult[] = [];
  const warnings: string[] = [];
  while (queue.length) {
    const req = queue.shift()!;
    if (done.has(req.name)) continue;
    done.add(req.name);
    const locked = lock.modules[req.name];
    // A dependency the app already has stays as it is (bake upgrade moves it).
    if (!req.requested && locked) continue;
    const { reg, label } = await get(req.registry ?? (locked && !ctx.registry ? locked.registry : null));
    const item = await reg.item(req.name, req.version ?? undefined);
    if (ctx.bakeVersion && !satisfies(ctx.bakeVersion, item.bake)) {
      throw new Error(
        `${item.name}@${item.version} needs bake ${item.bake}; this is @bake-native/core ${ctx.bakeVersion} (update @bake-native/core, or add an older version: bake add ${item.name}@<version>)`,
      );
    }
    if (locked && locked.version !== item.version && !ctx.overwrite) {
      throw new Error(
        `${item.name}@${locked.version} is already in ${MODULES_DIR}/${item.name}: bake module upgrade ${item.name} merges ${item.version} into it (bake module diff ${item.name} shows the changes first)`,
      );
    }
    const unsupported = targets.filter((t) => !item.platforms.includes(t));
    if (unsupported.length) {
      warnings.push(
        `${item.name}@${item.version} has no ${unsupported.join(', ')} implementation (it implements ${item.platforms.join(', ') || 'no target'}): a ${unsupported.join(' or ')} build that calls native.${item.module} fails until native/${item.name} has one`,
      );
    }
    const dir = moduleDir(root, item.name);
    const files = filesFor(item.files, targets);
    const changes: AddFileChange[] = [];
    const blocked: string[] = [];
    for (const f of files) {
      const dest = join(dir, f.path);
      const local = readTextOrNull(dest);
      if (local === f.content) {
        changes.push({ path: f.path, op: '=' });
        continue;
      }
      if (local !== null && !ctx.overwrite) {
        // Adding a module again (e.g. for a target added since) keeps the app's edits of the files it
        // took before; a file the lock does not know is the app's own and is not overwritten.
        if (locked?.version === item.version && f.path in locked.files) {
          changes.push({ path: f.path, op: 'kept' });
          continue;
        }
        blocked.push(f.path);
        continue;
      }
      changes.push({
        path: f.path,
        op: local === null ? 'A' : 'M',
        stat: formatDiffStat(local, f.content),
        content: f.content,
        before: local,
      });
    }
    if (blocked.length) {
      throw new Error(
        `${MODULES_DIR}/${item.name}: ${blocked.join(', ')} ${blocked.length === 1 ? 'differs' : 'differ'} from ${item.name}@${item.version} and would be overwritten; pass --overwrite to replace ${blocked.length === 1 ? 'it' : 'them'} with the registry's copy`,
      );
    }
    if (!ctx.dryRun) {
      for (const c of changes.filter((c) => c.op === 'A' || c.op === 'M')) {
        mkdirSync(dirname(join(dir, c.path)), { recursive: true });
        writeFileSync(join(dir, c.path), c.content!);
      }
      // Files of other targets taken earlier stay locked (they are still on disk).
      const keep = Object.keys(locked?.version === item.version ? locked.files : {}).filter((p) =>
        existsSync(join(dir, p)),
      );
      lock.modules[item.name] = lockEntry(item, label, [...new Set([...files.map((f) => f.path), ...keep])]);
      writeLock(root, lock);
    }
    results.push({
      name: item.name,
      module: item.module,
      kind: item.kind ?? 'module',
      version: item.version,
      registry: label,
      platforms: item.platforms,
      unsupported,
      files: changes.map(({ content: _content, before: _before, ...c }) => c),
    });
    for (const d of item.dependencies)
      if (!done.has(d)) queue.push({ registry: req.registry, name: d, version: null, requested: false });
  }
  for (const r of results) {
    log(
      `${ctx.dryRun ? 'would add' : '✓'} ${r.name}@${r.version}  (${r.module}; ${r.registry}; implements ${r.platforms.join(', ')})`,
    );
    for (const f of r.files)
      log(
        `    ${f.op} ${MODULES_DIR}/${r.name}/${f.path}${f.stat ? `  (${f.stat})` : f.op === '=' ? '  (unchanged)' : ''}`,
      );
  }
  for (const w of warnings) log(`warning: ${w}`);
  if (results.length && !ctx.dryRun) {
    log(`    ${LOCK_FILE} records ${results.map((r) => `${r.name}@${r.version}`).join(', ')}`);
    for (const item of results) {
      const entry = item.kind === 'view' ? '' : `/${item.module}.native`;
      log(`    import { ${item.module} } from '../${MODULES_DIR}/${item.name}${entry}'`);
    }
    log(
      'Rebuild the app. Greenfield templates register linked items automatically. Brownfield hosts register them before loading the bundle.',
    );
  }
  return { added: results, warnings };
}

/**
 * Merges the registry's latest version (or `to`) into each selected module: three ways, with the
 * locked version as the base. Conflicts are written with markers, the lock moves to the new
 * version, and the result says so (the CLI exits 1; the build refuses the markers). `dryRun`
 * writes nothing. `ctx`: { root, targets, registries, repo, registry, dryRun, to, bakeVersion, log }.
 */
export async function upgradeModules(
  name: string | null | undefined,
  ctx: UpgradeModulesContext,
): Promise<{ modules: UpgradeModuleResult[]; conflicts: number }> {
  if (ctx.to && !name) {
    throw new Error('--to requires a module name (bake module upgrade <name> --to <version>).');
  }
  const { root, targets, log = () => {} } = ctx;
  const lock = readLock(root);
  const get = openRegistries(ctx);
  const out: UpgradeModuleResult[] = [];
  for (const n of selectedModules(lock, name)) {
    const entry = lock.modules[n]!;
    const { reg, label } = await get(ctx.registry ? null : entry.registry);
    const base = await lockedItem(reg, n, entry);
    const target = ctx.to ?? reg.entry(n).latest;
    if (compareVersions(target, entry.version) <= 0) {
      if (target !== entry.version)
        throw new Error(
          `${n}: ${target} is older than the locked ${entry.version} (bake module upgrade does not go back; bake add ${n}@${target} --overwrite replaces the module)`,
        );
      log(`${n}@${entry.version}  up to date`);
      out.push({ name: n, from: entry.version, to: entry.version, files: [], conflicts: 0 });
      continue;
    }
    const next = await reg.item(n, target);
    if (ctx.bakeVersion && !satisfies(ctx.bakeVersion, next.bake))
      throw new Error(`${n}@${target} needs bake ${next.bake}; this is @bake-native/core ${ctx.bakeVersion}`);
    const dir = moduleDir(root, n);
    const want = filesFor(next.files, targets);
    const deleted = Object.keys(entry.files).filter((p) => !existsSync(join(dir, p)));
    if (deleted.length)
      throw new Error(
        `${MODULES_DIR}/${n}: ${deleted.join(', ')} ${deleted.length === 1 ? 'was' : 'were'} deleted; restore ${deleted.length === 1 ? 'it' : 'them'} (bake add ${n} --overwrite) or remove the module (bake module remove ${n}) before upgrading`,
      );
    const labels = { ours: `local (${MODULES_DIR}/${n})`, base: `${n}@${entry.version}`, theirs: `${n}@${target}` };
    const files: UpgradeFileEntry[] = [];
    const paths = [...new Set([...Object.keys(entry.files), ...want.map((f) => f.path)])].sort();
    for (const p of paths) {
      const b = p in entry.files ? (base.files.find((f) => f.path === p)?.content ?? null) : null;
      const theirs = want.find((f) => f.path === p)?.content ?? null;
      const local = readTextOrNull(join(dir, p));
      let result: UpgradeFileResult;
      if (theirs === null) {
        // Gone from the registry (or not for the app's targets any more).
        result =
          local === b
            ? { op: 'D', text: null }
            : {
                op: 'kept',
                text: local,
                note: `removed in ${n}@${target}; kept your edited copy (now the app's own file)`,
              };
      } else if (local === null) result = { op: 'A', text: theirs };
      else if (local === theirs) result = { op: '=', text: local };
      else if (b === null) {
        // New in the registry, but the app already has a file there: both sides added it.
        const m = merge3('', local, theirs, labels);
        result = { op: m.conflicts ? 'C' : 'M', text: m.text, conflicts: m.conflicts };
      } else if (local === b) result = { op: 'M', text: theirs };
      else if (theirs === b) result = { op: 'kept', text: local, note: 'your edit; the registry did not change it' };
      else {
        const m = merge3(b, local, theirs, labels);
        result = { op: m.conflicts ? 'C' : 'merged', text: m.text, conflicts: m.conflicts };
      }
      files.push({ path: p, ...result, stat: formatDiffStat(local, result.text) });
    }
    const conflicts = files.reduce((k, f) => k + (f.conflicts ?? 0), 0);
    if (!ctx.dryRun) {
      for (const f of files) {
        const dest = join(dir, f.path);
        if (f.text === null) {
          if (existsSync(dest)) rmSync(dest);
          continue;
        }
        if (readTextOrNull(dest) === f.text) continue;
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, f.text);
      }
      lock.modules[n] = lockEntry(
        next,
        entry.registry ?? label,
        want.map((f) => f.path),
      );
      writeLock(root, lock);
    }
    out.push({
      name: n,
      from: entry.version,
      to: target,
      files: files.map(({ text: _text, ...f }) => f),
      conflicts,
    });
    log(
      `${ctx.dryRun ? 'would upgrade' : conflicts ? '✗' : '✓'} ${n}  ${entry.version} → ${target}${conflicts ? `  (${conflicts} conflict${conflicts === 1 ? '' : 's'})` : ''}`,
    );
    for (const f of files.filter((f) => f.op !== '=')) {
      log(
        `    ${f.op.padEnd(6)} ${MODULES_DIR}/${n}/${f.path}  (${f.stat})${f.note ? `  ${f.note}` : ''}${f.conflicts ? `  ${f.conflicts} conflict${f.conflicts === 1 ? '' : 's'}` : ''}`,
      );
    }
    for (const [version, note] of Object.entries(next.upgradeNotes ?? {}).sort(([a], [b]) => compareVersions(a, b)))
      if (compareVersions(version, entry.version) > 0 && compareVersions(version, target) <= 0)
        log(`    note  ${n}@${version}: ${note}`);
  }
  const conflicted = out.filter((m) => m.conflicts);
  if (conflicted.length) {
    log(
      `${ctx.dryRun ? 'would leave' : 'left'} conflict markers (<<<<<<< local … >>>>>>> registry) in ${conflicted.map((m) => `${MODULES_DIR}/${m.name}`).join(', ')}: resolve them, then build (bake build refuses a module file with markers)`,
    );
  }
  return { modules: out, conflicts: conflicted.length };
}

/** Removes a registry module: its folder (refusing edited files without `force`) and its lock entry. */
export function removeModule(
  name: string,
  { root, force = false, dryRun = false, log = () => {} }: RemoveModuleContext,
): { removed: string } {
  const lock = readLock(root);
  const entry = lock.modules[name];
  if (!entry) throw new Error(`${name} is not in ${LOCK_FILE}`);
  const dir = moduleDir(root, name);
  const edited = Object.entries(entry.files)
    .filter(([p, h]) => existsSync(join(dir, p)) && sha256(readFileSync(join(dir, p), 'utf8')) !== h)
    .map(([p]) => p);
  const own = untrackedFiles(dir, entry);
  if ((edited.length || own.length) && !force) {
    throw new Error(
      `${MODULES_DIR}/${name} has ${[edited.length ? `edited files (${edited.join(', ')})` : '', own.length ? `files of the app's own (${own.join(', ')})` : ''].filter(Boolean).join(' and ')}: pass --force to delete them too`,
    );
  }
  if (!dryRun) {
    rmSync(dir, { recursive: true, force: true });
    delete lock.modules[name];
    writeLock(root, lock);
  }
  log(`${dryRun ? 'would remove' : '✓ removed'} ${MODULES_DIR}/${name} (${name}@${entry.version})`);
  return { removed: name };
}

export { ALL_TARGETS };
