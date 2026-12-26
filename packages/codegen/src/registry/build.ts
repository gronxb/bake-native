import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readNativeDeps } from '../deps/parse.ts';
import { NativeDepsError } from '../deps/types.ts';
import { readViewSpec } from '../views/ts-spec.ts';
import { classify, desktopViewPlatforms, platformsOf, specName, walkFiles } from './files.ts';
import {
  MODULE_SLUG,
  OFFICIAL,
  REGISTRY_FORMAT,
  normalize,
  sha256,
  type ModuleMeta,
  type RegistryIndex,
  type RegistryIndexVersion,
  type RegistryItem,
  type RegistryItemFile,
  type RegistryKind,
} from './types.ts';
import { compareVersions, parseVersion, satisfies } from './versions.ts';

/** One module's metadata (`module.json` in its source folder), checked. */
export function readModuleMeta(dir: string, name: string): ModuleMeta {
  const file = join(dir, 'module.json');
  if (!existsSync(file)) throw new Error(`${file} is missing (name, version, description)`);
  let meta: any;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
  const where = `registry/modules/${name}/module.json`;
  if (meta.name !== name) throw new Error(`${where}: "name" must be "${name}" (the folder name)`);
  if (!parseVersion(meta.version))
    throw new Error(`${where}: "version" must be major.minor.patch, not ${JSON.stringify(meta.version)}`);
  if (typeof meta.description !== 'string' || !meta.description) throw new Error(`${where}: "description" is required`);
  for (const d of meta.dependencies ?? [])
    if (!MODULE_SLUG.test(d)) throw new Error(`${where}: dependency ${JSON.stringify(d)} is not a module name`);
  if (meta.kind !== undefined && meta.kind !== 'module' && meta.kind !== 'view')
    throw new Error(`${where}: "kind" must be "module" or "view", not ${JSON.stringify(meta.kind)}`);
  if (meta.bake !== undefined && meta.oct !== undefined)
    throw new Error(`${where}: use only the bake version range; remove the legacy oct key`); // bake-legacy-name
  satisfies('0.0.0', meta.bake ?? meta.oct);
  for (const [v, note] of Object.entries(meta.upgradeNotes ?? {}))
    if (!parseVersion(v) || compareVersions(v, meta.version) > 0 || typeof note !== 'string' || !note)
      throw new Error(`${where}: "upgradeNotes" has a text for each version up to ${meta.version}, not for ${v}`);
  const unknown = Object.keys(meta).filter(
    (k) =>
      ![
        '$schema',
        'name',
        'version',
        'description',
        'kind',
        'bake',
        /* bake-legacy-name */ 'oct',
        'dependencies',
        'upgradeNotes',
      ].includes(k),
  );
  if (unknown.length)
    throw new Error(
      `${where}: unknown key ${unknown.join(', ')} (name, version, description, kind, bake, dependencies, upgradeNotes)`,
    );
  return meta;
}

/** The item (one version of a module, with its files' text) from its source folder. */
export function moduleItem(
  dir: string,
  name: string,
  meta: ModuleMeta = readModuleMeta(dir, name),
  format = REGISTRY_FORMAT,
): RegistryItem {
  const kind: RegistryKind = meta.kind ?? 'module';
  const files: RegistryItemFile[] = walkFiles(dir)
    .filter((p) => p !== 'module.json')
    .map((path) => {
      const content = normalize(readFileSync(join(dir, path), 'utf8'));
      return { path, ...classify(path, kind), sha256: sha256(content), content };
    });
  if (kind === 'view') desktopViewPlatforms(files, (f) => f.content);
  const specs = files.filter((f) => f.role === 'spec');
  if (specs.length !== 1)
    throw new Error(`registry/modules/${name}: needs exactly one <Name>.native.ts spec, has ${specs.length}`);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(specName(files)!))
    throw new Error(
      `registry/modules/${name}/${specs[0]!.path}: the spec's name is UpperCamelCase (Clipboard.native.ts)`,
    );
  if (kind === 'view') {
    readViewSpec(specs[0]!.content, `registry/modules/${name}/${specs[0]!.path}`);
  }
  // Its native dependencies (<Name>.native.json), as an app reads them; text only, so binaries
  // are published elsewhere and declared by URL.
  try {
    readNativeDeps(dir, join(dir, specs[0]!.path), { registry: true });
  } catch (e) {
    if (!(e instanceof NativeDepsError)) throw e;
    throw new Error(e.findings.map((f) => `registry/modules/${name}/${f.file}:${f.line}: ${f.message}`).join('\n'));
  }
  return {
    format,
    name,
    module: specName(files)!,
    ...(kind === 'view' ? { kind } : {}),
    version: meta.version,
    description: meta.description,
    [format === 1 ? 'oct' : 'bake']: meta.bake ?? meta.oct ?? '*', // bake-legacy-name
    dependencies: [...(meta.dependencies ?? [])].sort(),
    ...(meta.upgradeNotes ? { upgradeNotes: meta.upgradeNotes } : {}),
    platforms: platformsOf(files),
    files,
  } as RegistryItem;
}

/** The item as published: canonical JSON (keys in a fixed order, two-space indent, final newline). */
export const itemText = (item: RegistryItem): string => JSON.stringify(item, null, 2) + '\n';

/** The index entry of an item: everything but the files' text, and the item's own hash. */
function indexEntry(item: RegistryItem, text: string): RegistryIndexVersion {
  return {
    module: item.module,
    ...(item.kind === 'view' ? { kind: 'view' as const } : {}),
    description: item.description,
    bake: item.bake ?? item.oct,
    dependencies: item.dependencies,
    platforms: item.platforms,
    files: item.files.map(({ content: _content, ...f }) => f),
    sha256: sha256(text),
  };
}

/**
 * Builds a registry from `<dir>/modules/<name>/` into the served directory `<dir>/r/`:
 * `r/index.json` and `r/<name>/<version>.json`. Versions published before stay (their items are kept and
 * listed); a source whose version is already published with other content is an error (bump the
 * version). `check`: write nothing, return the stale files instead. Returns { written, stale, modules }.
 */
export function buildRegistry(
  dir: string,
  { check = false, name = OFFICIAL }: { check?: boolean; name?: string } = {},
): { written: string[]; stale: string[]; modules: string[] } {
  const src = join(dir, 'modules');
  const written: string[] = [];
  const stale: string[] = [];
  const index: RegistryIndex = {
    $comment:
      'Generated by `bake registry build` from modules/<name>/. Do not edit; a published version never changes (bump module.json "version").',
    format: REGISTRY_FORMAT,
    name,
    modules: {},
  };
  const put = (file: string, text: string): void => {
    const same = existsSync(file) && normalize(readFileSync(file, 'utf8')) === text;
    if (same) return;
    if (check) {
      stale.push(file);
      return;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    written.push(file);
  };
  const names = existsSync(src)
    ? readdirSync(src)
        .filter((n) => statSync(join(src, n)).isDirectory())
        .sort()
    : [];
  for (const n of names) {
    if (!MODULE_SLUG.test(n)) throw new Error(`registry/modules/${n}: module names are lowercase letters, digits and dashes`);
    const modDir = join(src, n);
    const meta = readModuleMeta(modDir, n);
    const itemFile = join(dir, 'r', n, `${meta.version}.json`);
    const previous = existsSync(itemFile) ? normalize(readFileSync(itemFile, 'utf8')) : undefined;
    const item = moduleItem(modDir, n, meta, previous && JSON.parse(previous).format === 1 ? 1 : REGISTRY_FORMAT);
    const text = itemText(item);
    if (previous !== undefined && previous !== text) {
      throw new Error(
        `registry/modules/${n} changed, but version ${item.version} is already published (r/${n}/${item.version}.json): bump "version" in module.json`,
      );
    }
    put(itemFile, text);
    // Every published version of the module (the new one included), oldest first.
    const versions: Record<string, RegistryIndexVersion> = {};
    const published =
      existsSync(join(dir, 'r', n)) && statSync(join(dir, 'r', n)).isDirectory()
        ? readdirSync(join(dir, 'r', n))
            .filter((f) => f.endsWith('.json'))
            .map((f) => f.slice(0, -5))
        : [];
    for (const v of [...new Set([...published, item.version])].filter(parseVersion).sort(compareVersions)) {
      const t = v === item.version ? text : normalize(readFileSync(join(dir, 'r', n, `${v}.json`), 'utf8'));
      versions[v] = indexEntry(JSON.parse(t), t);
    }
    const latest = Object.keys(versions).sort(compareVersions).at(-1)!;
    if (latest !== item.version)
      throw new Error(`registry/modules/${n}: version ${item.version} is older than the published ${latest}`);
    index.modules[n] = { latest, description: item.description, versions };
  }
  for (const n of names)
    for (const d of index.modules[n]!.versions[index.modules[n]!.latest]!.dependencies) {
      if (!index.modules[d])
        throw new Error(`registry/modules/${n}: depends on ${d}, which the registry does not have`);
    }
  put(join(dir, 'r', 'index.json'), JSON.stringify(index, null, 2) + '\n');
  return { written, stale, modules: names };
}
