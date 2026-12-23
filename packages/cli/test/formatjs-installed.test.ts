import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { intlSdk, sdkVersion, version } from '@bake-native/compiler';

// The app installed the FormatJS packages itself: an own npm mirror, a lockfile, no network.
const plan = { version, apis: ['PluralRules'], locales: ['ko'] };
const ANDROID = '@bake-native/formatjs-android';
const DATA = '@bake-native/formatjs-data';
let root: string;
let requests: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bake-installed-'));
  writeFileSync(join(root, 'package.json'), '{}');
  requests = [];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('lookup'), { code: 'ENOTFOUND' }) });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const folder = (name: string, at = root) => join(at, 'node_modules', name);

/** Writes both packages into node_modules. `label` tells one copy of the library from another. */
function install({ at = root, android = version, data = version, label = 'installed' } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'bake-installed-sdk-'));
  writeFileSync(join(work, 'version.txt'), sdkVersion);
  writeFileSync(join(work, 'label.txt'), label);
  const sdk = execFileSync('tar', ['-czf', '-', 'version.txt', 'label.txt'], { cwd: work });
  rmSync(work, { recursive: true });
  const pack = gzipSync(JSON.stringify({ PluralRules: { formatVersion: 1, locale: 'ko', aliases: [] } }));
  const index = JSON.stringify({
    schema: 1,
    version: sdkVersion,
    sdk: { android: { file: 'sdk-android.tar.gz', sha256: sha(sdk) } },
    packs: { PluralRules: { ko: { file: 'data-ko.json.gz', sha256: sha(pack) } } },
  });
  const write = (name: string, packageVersion: string, file: string, bytes: Buffer) => {
    mkdirSync(folder(name, at), { recursive: true });
    writeFileSync(join(folder(name, at), 'package.json'), JSON.stringify({ name, version: packageVersion }));
    writeFileSync(join(folder(name, at), 'index.json'), index);
    writeFileSync(join(folder(name, at), file), bytes);
  };
  write(ANDROID, android, 'sdk-android.tar.gz', sdk);
  write(DATA, data, 'data-ko.json.gz', pack);
}
const build = (app = root) => intlSdk(app, 'android', plan);
const failure = (app = root) =>
  build(app).then(
    () => assert.fail('the build went on'),
    (error) => error.message as string,
  );
const labelOf = async (sdk: string) => (await import('node:fs')).readFileSync(join(sdk, 'label.txt'), 'utf8');

test('installed packages are used without any request, also on the next build', async () => {
  install();
  const link = await build();
  assert.deepEqual(
    link.packs.map((p) => p.locale),
    ['ko'],
  );
  assert.equal(await labelOf(link.sdk), 'installed');
  assert.deepEqual(await build(), link);
  assert.deepEqual(requests, []);
});

test('an installed package goes before the copy of an earlier build', async () => {
  install({ label: 'first' });
  assert.equal(await labelOf((await build()).sdk), 'first');
  install({ label: 'second' });
  assert.equal(await labelOf((await build()).sdk), 'second');
  assert.deepEqual(requests, []);
});

test('a wrong version names both versions and is never replaced by a copy or a download', async () => {
  install();
  await build();
  for (const [name, versions] of [
    [ANDROID, { android: '1.0.0' }],
    [DATA, { data: '1.0.0' }],
  ] as const) {
    install(versions);
    const message = await failure();
    assert(message.startsWith(`${name}@1.0.0 is installed, but this bake-native needs ${version}. `), message);
    assert(message.includes(`${name}@${version}`), message);
  }
  assert.deepEqual(requests, []);
});

test('a damaged or missing file of an installed package stops the build', async () => {
  for (const [name, file] of [
    [ANDROID, 'sdk-android.tar.gz'],
    [DATA, 'data-ko.json.gz'],
  ]) {
    install();
    writeFileSync(join(folder(name), file), 'damaged');
    const damaged = await failure();
    assert(damaged.startsWith(`${file} in the installed ${name}@${version} is damaged. `), damaged);
    rmSync(join(folder(name), file));
    const missing = await failure();
    assert(missing.startsWith(`${file} in the installed ${name}@${version} is missing. `), missing);
  }
  assert.deepEqual(requests, []);
});

test('it is found where pnpm links it and in the root of a workspace', async () => {
  install();
  for (const name of [ANDROID, DATA]) {
    const store = join(root, 'node_modules', '.pnpm', name.replace('/', '+'), 'node_modules', name);
    mkdirSync(dirname(store), { recursive: true });
    renameSync(folder(name), store);
    symlinkSync(store, folder(name), 'junction');
  }
  assert.equal(await labelOf((await build()).sdk), 'installed');

  const app = join(root, 'apps', 'phone');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{}');
  assert.equal(await labelOf((await build(app)).sdk), 'installed');

  // The app's own copy goes before the one of the workspace.
  install({ at: app, label: 'own' });
  assert.equal(await labelOf((await build(app)).sdk), 'own');
  assert.deepEqual(requests, []);
});

test('without a network the error names the install command of the package manager in use', async () => {
  const command = async (app = root) => (await failure(app)).match(/run `([^`]+)`/)?.[1];
  assert.equal(await command(), `npm install --save-dev --save-exact ${ANDROID}@${version}`);
  const app = join(root, 'apps', 'phone');
  mkdirSync(app, { recursive: true });
  for (const [lockfile, start] of [
    ['bun.lock', 'bun add --dev --exact'],
    ['yarn.lock', 'yarn add --dev --exact'],
    ['pnpm-lock.yaml', 'pnpm add --save-dev --save-exact'],
  ]) {
    writeFileSync(join(root, lockfile), '');
    assert.equal(await command(app), `${start} ${ANDROID}@${version}`);
    rmSync(join(root, lockfile));
  }

  // The library is installed, the language data is not.
  install();
  cpSync(folder(DATA), join(root, 'moved'), { recursive: true });
  rmSync(folder(DATA), { recursive: true });
  assert.equal(await command(), `npm install --save-dev --save-exact ${DATA}@${version}`);
});
