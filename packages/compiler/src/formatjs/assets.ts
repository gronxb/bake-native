import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { installCommand, installedPackage } from './installed.ts';
import { localeCandidates, sdkVersion, version, type IntlLink, type IntlPlan } from './plan.ts';
import { packKinds } from './registration.ts';

type Family = 'apple' | 'android' | 'windows';
type Asset = { file: string; sha256: string };
interface Index {
  schema: number;
  version: string;
  sdk: Record<Family, Asset>;
  packs: Record<string, Record<string, Asset>>;
}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const inflight = new Map<string, Promise<unknown>>();
async function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = load();
  inflight.set(key, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(key);
  }
}

const TIMEOUT_SECONDS = 120;

/** The server has no such file. Other failures say nothing about whether it exists. */
class NotFoundError extends Error {}

/** No usable answer: no network, a proxy, a timeout or a server error. */
class UnreachableError extends Error {}

export async function download(url: string): Promise<Buffer> {
  const { host } = new URL(url);
  let response: Response;
  let bytes: ArrayBuffer;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_SECONDS * 1000) });
    bytes = await response.arrayBuffer();
  } catch (error: any) {
    const reason =
      error?.name === 'TimeoutError'
        ? `no answer within ${TIMEOUT_SECONDS} seconds`
        : (error?.cause?.code ?? error?.message ?? error);
    throw new UnreachableError(
      `Could not reach ${host} (${reason}) to download ${url}. Check the network connection and proxy, then build again.`,
      { cause: error },
    );
  }
  if (response.status === 404) throw new NotFoundError(`${host} has no ${url}`);
  if (!response.ok) throw new UnreachableError(`${host} answered ${response.status} for ${url}. Try again later.`);
  return Buffer.from(bytes);
}

const packageName = (part: Family | 'data') => `@bake-native/formatjs-${part}`;

// The registry is the trust root, including for the per-file hashes used on the CDN.
async function npm(root: string, part: Family | 'data', apis: string[], cache: string) {
  const name = packageName(part);
  const users = apis.map((api) => `Intl.${api}`).join(', ');
  try {
    return await npmArchive(name, version);
  } catch (error) {
    if (error instanceof UnreachableError)
      throw new Error(
        `${name}@${version} could not be downloaded. This app needs it for ${users}, because bake.config.ts sets \`locales\`. ` +
          `${error.message} Later builds of this app with the same languages use the copy in ${cache} and need no network. ` +
          `To build without this download, install the package in the app: run \`${installCommand(root, `${name}@${version}`)}\`.`,
        { cause: error },
      );
    if (!(error instanceof NotFoundError)) throw error;
    throw new Error(
      `${name}@${version} is not on npm, and this app needs it for ${users}. ` +
        'Use a bake-native version whose FormatJS packages are published, or remove `locales` from bake.config.ts: ' +
        'the build then names a replacement for each of these APIs.',
      { cause: error },
    );
  }
}

export async function npmArchive(name: string, archiveVersion: string): Promise<Buffer> {
  const registry = 'https://registry.npmjs.org/';
  const metadata = await download(registry + name.replace('/', '%2f') + '/' + archiveVersion);
  const { dist } = JSON.parse(metadata.toString());
  const bytes = await download(`${registry}${name}/-/${name.split('/').at(-1)}-${archiveVersion}.tgz`);
  if (dist?.integrity !== 'sha512-' + createHash('sha512').update(bytes).digest('base64'))
    throw new Error(`Invalid npm integrity for ${name}@${archiveVersion}`);
  return bytes;
}

export function member(input: Buffer, name: string): Buffer {
  return execFileSync('tar', ['-xOzf', '-', 'package/' + name], { input, maxBuffer: 512 << 20 });
}

// Verify the extracted headers, sources, libraries and index on warm builds too.
function fingerprint(dir: string) {
  const hash = createHash('sha256');
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    const path = join(dir, name);
    if (lstatSync(path).isFile())
      hash
        .update(name)
        .update('\0')
        .update(sha(readFileSync(path)));
  }
  return hash.digest('hex');
}

function parseIndex(bytes: Buffer, family: Family): Index {
  const index = JSON.parse(bytes.toString());
  if (
    index.schema !== 1 ||
    index.version !== sdkVersion ||
    index.sdk?.[family]?.file !== `sdk-${family}.tar.gz` ||
    !index.packs
  )
    throw new Error('Incompatible FormatJS SDK index');
  return index;
}

/** The SDK of one platform, unpacked in the cache: from the package the app installed, else from npm. */
function platform(root: string, cache: string, family: Family, apis: string[]) {
  const installed = installedPackage(root, packageName(family), version);
  const installedIndex = installed?.read('index.json');
  // A folder per installed copy, so neither another copy nor a download is taken for it.
  const dir = join(cache, installedIndex ? `${family}-installed-${sha(installedIndex).slice(0, 16)}` : family);
  const sdk = join(dir, 'sdk');
  function cached() {
    const expected = readFileSync(join(dir, 'digest'), 'utf8');
    if (fingerprint(sdk) !== expected) throw new Error(`Damaged FormatJS cache. Remove ${dir} and rebuild.`);
    return { sdk, index: parseIndex(readFileSync(join(sdk, 'index.json')), family) };
  }
  return once(dir, async () => {
    // Checked on every build: a package manager may have changed the installed copy since.
    const local = installed && installedIndex && parseIndex(installedIndex, family).sdk[family];
    if (local && sha(installed.read(local.file)) !== local.sha256) throw installed.damaged(local.file);
    if (existsSync(dir)) return cached();
    const bytes = installed ? undefined : await npm(root, family, apis, cache);
    const read = (file: string) => (bytes ? member(bytes, file) : installed!.read(file));
    const manifest = read('index.json');
    const index = parseIndex(manifest, family);
    const asset = index.sdk[family];
    const input = read(asset.file);
    if (sha(input) !== asset.sha256) throw new Error('Invalid FormatJS SDK checksum');
    const list = execFileSync('tar', ['-tvzf', '-'], { input, encoding: 'utf8' });
    if (list.split(/\r?\n/).some((line) => line && !/^[-d]/.test(line)))
      throw new Error('Unexpected FormatJS SDK entry');
    const paths = execFileSync('tar', ['-tzf', '-'], { input, encoding: 'utf8' });
    if (paths.split(/\r?\n/).some((path) => /[\\:]|^\/|(^|\/)\.\.(\/|$)/.test(path)))
      throw new Error('Unsafe FormatJS SDK path');
    const tmp = mkdtempSync(join(cache, '.sdk-'));
    try {
      const out = join(tmp, 'sdk');
      mkdirSync(out);
      // Not -C: the tar of Git Bash reads the \r or \t in a Windows path as an escape.
      execFileSync('tar', ['-xzmf', '-'], { input, cwd: out });
      if (readFileSync(join(out, 'version.txt'), 'utf8').trim() !== sdkVersion)
        throw new Error('Incompatible FormatJS SDK version');
      writeFileSync(join(out, 'index.json'), manifest);
      writeFileSync(join(tmp, 'digest'), fingerprint(out));
      try {
        renameSync(tmp, dir);
      } catch (error) {
        if (existsSync(dir)) return cached(); // Another build populated it first.
        throw error;
      }
      return { sdk, index };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}

function resolvePack(index: Index, kind: string, tag: string) {
  for (const key of localeCandidates(tag)) {
    const asset = index.packs[kind]?.[key];
    if (!asset) continue;
    if (!/^data-[a-zA-Z0-9-]+\.json\.gz$/.test(asset.file)) throw new Error('Invalid FormatJS data path');
    return asset;
  }
  throw new Error(`Missing FormatJS ${kind} data for ${tag}`);
}

async function localeData(cache: string, asset: Asset, fallback: () => Promise<Buffer>) {
  const path = join(cache, asset.file);
  return once(path + ':' + asset.sha256, async () => {
    if (existsSync(path)) {
      const bytes = readFileSync(path);
      if (sha(bytes) === asset.sha256) return bytes;
    }
    // On a CDN miss use the same verified data package directly from npm.
    let bytes = await download(`https://unpkg.com/@bake-native/formatjs-data@${version}/${asset.file}`).catch(
      () => undefined,
    );
    if (!bytes || sha(bytes) !== asset.sha256) {
      bytes = member(await fallback(), asset.file);
    }
    if (sha(bytes) !== asset.sha256) throw new Error(`Invalid FormatJS checksum for ${asset.file}`);
    const tmp = mkdtempSync(join(cache, '.pack-'));
    try {
      writeFileSync(join(tmp, 'data'), bytes);
      renameSync(join(tmp, 'data'), path);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    return bytes;
  });
}

export async function intlSdk(root: string, target: string, plan: IntlPlan): Promise<IntlLink> {
  if (plan.version !== version) throw new Error('Incompatible FormatJS requirements. Rebuild the bundle.');
  const cache = join(root, '.bake', 'formatjs', version);
  mkdirSync(cache, { recursive: true });
  const { sdk, index } = await platform(
    root,
    cache,
    target === 'android' || target === 'windows' ? target : 'apple',
    plan.apis,
  );
  const installedData = installedPackage(root, packageName('data'), version);
  const load = async (asset: Asset) => {
    if (!installedData) return localeData(cache, asset, fallback);
    const bytes = installedData.read(asset.file);
    if (sha(bytes) !== asset.sha256) throw installedData.damaged(asset.file);
    return bytes;
  };
  const selected = new Map<string, { asset: Asset; kinds: Map<string, string[]> }>();
  for (const kind of packKinds(plan.apis)) {
    for (const tag of plan.locales) {
      const asset = resolvePack(index, kind, tag);
      const entry = selected.get(asset.file) ?? { asset, kinds: new Map<string, string[]>() };
      entry.kinds.set(kind, [...(entry.kinds.get(kind) ?? []), tag]);
      selected.set(asset.file, entry);
    }
  }
  // Bound concurrent downloads for large locale lists. A CDN outage should
  // fetch the full npm archive at most once, even across successive batches.
  let archive: Promise<Buffer> | undefined;
  const fallback = () => (archive ??= once(join(cache, 'data.tgz'), () => npm(root, 'data', plan.apis, cache)));
  const packs: IntlLink['packs'] = [];
  const entries = [...selected.values()];
  for (let i = 0; i < entries.length; i += 6) {
    const groups = await Promise.all(
      entries.slice(i, i + 6).map(async ({ asset, kinds }) => {
        const bytes = await load(asset);
        const data = JSON.parse(gunzipSync(bytes).toString());
        return [...kinds].map(([kind, tags]) => {
          const pack = data[kind];
          if (pack?.formatVersion !== 1 || asset.file !== `data-${pack.locale}.json.gz` || !Array.isArray(pack.aliases))
            throw new Error(`Invalid FormatJS ${kind} pack in ${asset.file}`);
          return { kind, tags, locale: pack.locale, json: JSON.stringify(pack) };
        });
      }),
    );
    packs.push(...groups.flat());
  }
  return { ...plan, sdk, packs };
}
