import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classify } from './files.ts';
import {
  MODULE_SLUG,
  OFFICIAL,
  OFFICIAL_URL,
  REGISTRY_FORMAT,
  sha256,
  type OpenRegistryEntry,
  type OpenedRegistry,
  type RegistryIndex,
  type RegistryItem,
  type RegistryLocation,
} from './types.ts';
import { parseVersion } from './versions.ts';

/** A file path inside a module folder: relative, forward slashes, no `..`. */
export function safePath(path: string, where: string): string {
  if (
    !path ||
    path.startsWith('/') ||
    /^[A-Za-z]:/.test(path) ||
    path.includes('\\') ||
    path.split('/').some((s) => s === '..' || s === '' || s === '.')
  ) {
    throw new Error(`${where}: file path ${JSON.stringify(path)} is not a plain relative path`);
  }
  return path;
}

/** Checks an index (parsed index.json); throws naming the first problem. */
export function parseIndex(index: any, where = 'index.json'): RegistryIndex {
  if (!index || typeof index !== 'object' || Array.isArray(index))
    throw new Error(`${where}: not a registry index (an object)`);
  if (index.format !== 1 && index.format !== REGISTRY_FORMAT)
    throw new Error(
      `${where}: registry format ${JSON.stringify(index.format)}; bake reads formats 1 and ${REGISTRY_FORMAT} (update @bake-native/core, or use a registry built for it)`,
    );
  if (!index.modules || typeof index.modules !== 'object') throw new Error(`${where}: "modules" is missing`);
  for (const [name, m] of Object.entries<any>(index.modules)) {
    if (!MODULE_SLUG.test(name))
      throw new Error(`${where}: module name ${JSON.stringify(name)} is not lowercase letters, digits and dashes`);
    if (!m?.versions || !m.versions[m.latest])
      throw new Error(`${where}: ${name}: "latest" (${m?.latest}) is not one of its versions`);
    for (const [v, e] of Object.entries<any>(m.versions)) {
      if (!parseVersion(v)) throw new Error(`${where}: ${name}@${v}: not a version`);
      if (!/^[0-9a-f]{64}$/.test(e?.sha256 ?? '')) throw new Error(`${where}: ${name}@${v}: "sha256" is missing`);
      if (
        !Array.isArray(e.files) ||
        !e.files.every((f: any) => typeof f.path === 'string' && /^[0-9a-f]{64}$/.test(f.sha256 ?? ''))
      )
        throw new Error(`${where}: ${name}@${v}: "files" needs a path and sha256 for each file`);
      for (const f of e.files) safePath(f.path, `${where}: ${name}@${v}`);
    }
  }
  return index;
}

/** The base URL of a registry location: an http(s) or file URL, or a directory. */
export function registryBase(location: string, cwd = process.cwd()): string {
  if (/^(https?|file):\/\//.test(location)) return location.replace(/\/+$/, '');
  return pathToFileURL(resolve(cwd, location)).href.replace(/\/+$/, '');
}

/** `${NAME}` in registry headers, from the environment; a missing variable is an error that names it. */
export function expandHeaders(
  headers: Record<string, string> = {},
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [
      k,
      String(v).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
        const val = env[name];
        if (val === undefined)
          throw new Error(`registry header ${k} needs the environment variable ${name}, which is not set`);
        return val;
      }),
    ]),
  );
}

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  if (url.startsWith('file:')) {
    const file = fileURLToPath(url);
    if (!existsSync(file)) throw new Error(`${file} does not exist`);
    return readFileSync(file, 'utf8');
  }
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
  if (!res.ok)
    throw new Error(
      `GET ${url}: HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' (a private registry: set its headers in bake.config.ts registries)' : ''}`,
    );
  return res.text();
}

/**
 * A registry at `location` (see registryBase): { base, index, item(name, version) }. `item`
 * checks the item against the index (its hash, and each file's) before returning it.
 */
export async function openRegistry(
  location: RegistryLocation,
  { cwd, label }: { cwd?: string; label?: string } = {},
): Promise<OpenedRegistry> {
  // { url, headers } (bake.config.ts registries) or a URL / directory.
  const headers = typeof location === 'object' && location ? expandHeaders(location.headers) : {};
  const locationUrl = typeof location === 'string' ? location : location.url;
  const base = registryBase(locationUrl, cwd);
  const where = label ?? base;
  let text: string;
  try {
    text = await fetchText(`${base}/index.json`, headers);
  } catch (e) {
    throw new Error(`registry ${where}: cannot read index.json: ${(e as Error).message}`);
  }
  let index: RegistryIndex;
  try {
    index = JSON.parse(text);
  } catch (e) {
    throw new Error(`registry ${where}: index.json is not JSON: ${(e as Error).message}`);
  }
  parseIndex(index, `registry ${where}: index.json`);
  const items = new Map<string, RegistryItem & { sha256: string }>();
  const reg: OpenedRegistry = {
    base,
    label: where,
    index,
    /** The index entry of name@version (latest when version is undefined); throws when it has none. */
    entry(name: string, version?: string): OpenRegistryEntry {
      const m = index.modules[name];
      if (!m)
        throw new Error(
          `registry ${where} has no module "${name}" (it has: ${Object.keys(index.modules).join(', ') || 'none'})`,
        );
      const v = version ?? m.latest;
      const e = m.versions[v];
      if (!e)
        throw new Error(
          `registry ${where}: ${name} has no version ${v} (it has: ${Object.keys(m.versions).join(', ')})`,
        );
      return { name, version: v, latest: m.latest, ...e };
    },
    async item(name: string, version?: string): Promise<RegistryItem & { sha256: string }> {
      const e = this.entry(name, version);
      const key = `${name}@${e.version}`;
      if (items.has(key)) return items.get(key)!;
      const url = `${base}/${name}/${e.version}.json`;
      let t: string;
      try {
        t = await fetchText(url, headers);
      } catch (err) {
        throw new Error(`registry ${where}: cannot read ${name}@${e.version}: ${(err as Error).message}`);
      }
      if (sha256(t) !== e.sha256)
        throw new Error(
          `registry ${where}: ${name}@${e.version} does not match its index hash (the item changed after it was published, or the download is damaged)`,
        );
      const item: any = JSON.parse(t);
      if (item.format !== 1 && item.format !== REGISTRY_FORMAT)
        throw new Error(`registry ${where}: ${key}: unsupported item format ${item.format}`);
      if (item.name !== name || item.version !== e.version)
        throw new Error(`registry ${where}: ${name}/${e.version}.json is ${item.name}@${item.version}`);
      for (const f of item.files) {
        safePath(f.path, `registry ${where}: ${key}`);
        if (sha256(f.content) !== f.sha256)
          throw new Error(`registry ${where}: ${key}: ${f.path} does not match its hash`);
        Object.assign(f, {
          role: f.role ?? classify(f.path).role,
          platforms: f.platforms ?? classify(f.path).platforms,
        });
      }
      item.bake = item.bake ?? item.oct;
      item.sha256 = e.sha256;
      items.set(key, item);
      return item;
    },
  };
  return reg;
}

/** `name`, `name@1.2.0`, `alias/name`, `alias/name@1.2.0` -> { registry, name, version }. */
export function parseRequest(spec: string): { registry: string | null; name: string; version: string | null } {
  const m = /^(?:([a-z][a-z0-9-]*)\/)?([a-z][a-z0-9-]*)(?:@(\d+\.\d+\.\d+))?$/.exec(spec);
  if (!m)
    throw new Error(`"${spec}" is not a module (name, name@1.2.3, registry/name or registry/name@1.2.3; lowercase)`);
  return { registry: m[1] ?? null, name: m[2]!, version: m[3] ?? null };
}

/**
 * The location of a registry alias: `bakenative` is BAKE_REGISTRY, else the checkout's registry/
 * (registry/r) when bake runs from one, else the published registry; others come from bake.config.ts `registries`
 * (a URL or directory, or { url, headers }).
 */
export function registryLocation(
  alias: string | null | undefined,
  { registries = {}, repo }: { registries?: Record<string, RegistryLocation>; repo?: string | null } = {},
): RegistryLocation {
  if (alias === OFFICIAL || alias === /* bake-legacy-name */ 'octapus' || alias == null) {
    const override = registries[OFFICIAL] ?? registries.octapus; // bake-legacy-name
    if (override) return override;
    if (process.env.BAKE_REGISTRY) return process.env.BAKE_REGISTRY;
    if (repo && existsSync(join(repo, 'registry/r/index.json'))) return join(repo, 'registry/r');
    return OFFICIAL_URL;
  }
  if (/^(https?|file):\/\//.test(alias)) return alias;
  const loc = registries[alias];
  if (!loc)
    throw new Error(
      `no registry "${alias}": add it to bake.config.ts (registries: { ${alias}: 'https://…' }) or pass --registry <url>`,
    );
  return loc;
}
