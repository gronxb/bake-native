import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, test, vi } from 'vitest';
import { intlSdk } from '@bake-native/compiler';
import { sdkVersion, version } from '@bake-native/compiler';
import { intlInstaller } from '@bake-native/compiler';
import { webPackages } from '@bake-native/compiler';

const plan = { version, apis: ['PluralRules'], locales: ['ko', 'en-US', 'en'] };
let root: string;
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

function fixture() {
  root = mkdtempSync(join(tmpdir(), 'bake-assets-'));
  const pkg = join(root, 'package');
  mkdirSync(pkg);
  const tar = (...files: string[]) => execFileSync('tar', ['-czf', '-', '-C', root, ...files]);
  const asset = (file: string, bytes: Buffer) => {
    writeFileSync(join(pkg, file), bytes);
    return { file, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  writeFileSync(join(root, 'version.txt'), sdkVersion);
  const sdk = asset('sdk-android.tar.gz', tar('version.txt'));
  const data = new Map<string, Buffer>();
  const packs = Object.fromEntries(
    ['ko', 'en', 'zh', 'zh-Hant', 'zh-Hans'].map((locale) => {
      const file = `data-${locale}.json.gz`;
      const record = { formatVersion: 1, locale, aliases: [] };
      const bytes = gzipSync(JSON.stringify({ PluralRules: record, ListFormat: { ...record, label: 'other API' } }));
      data.set(file, bytes);
      return [locale, asset(file, bytes)];
    }),
  );
  const index = {
    schema: 1,
    version: sdkVersion,
    sdk: {
      android: sdk,
      windows: asset('sdk-windows.tar.gz', tar('version.txt')),
      apple: asset('sdk-apple.tar.gz', tar('version.txt')),
    },
    packs: { PluralRules: packs, ListFormat: packs },
  };
  const urls: string[] = [];
  const state = { offline: false, badNpm: false, badCdn: false };
  let archive: Buffer;
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    assert(!state.offline, 'unexpected network request');
    if (url.startsWith('https://unpkg.com/'))
      return new Response(state.badCdn ? 'bad' : data.get(url.split('/').at(-1)!)!);
    assert(url.startsWith('https://registry.npmjs.org/@bake-native'));
    if (url.endsWith('.tgz')) return new Response(state.badNpm ? 'bad' : archive);
    assert(url.endsWith('/' + version));
    writeFileSync(join(pkg, 'index.json'), JSON.stringify(index));
    archive = tar('package');
    return Response.json({ dist: { integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64') } });
  });
  return { index, urls, state };
}

test('installed web CLI verifies selected files, their dependencies and the offline cache', async () => {
  root = mkdtempSync(join(tmpdir(), 'bake-web-assets-'));
  const dep = '@formatjs/fast-memoize';
  const name = '@formatjs/intl-listformat';
  const files = new Map<string, string>();
  function pkg(id: string, entries: Record<string, string>) {
    const hashes: Record<string, string> = {};
    for (const [file, text] of Object.entries({ 'LICENSE.md': 'license', ...entries })) {
      hashes[file] = createHash('sha256').update(text).digest('base64');
      files.set(`https://unpkg.com/${id}@1/${file}`, text);
    }
    return { version: '1', files: hashes };
  }
  const catalog = {
    [name]: pkg(name, {
      'package.json': JSON.stringify({ dependencies: { [dep]: '1' } }),
      'locale-data/ko.js': 'ko',
      'locale-data/de.js': 'de',
    }),
    [dep]: pkg(dep, { 'package.json': '{}', 'index.js': 'helper' }),
  };
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    assert(files.has(url), url);
    return new Response(files.get(url));
  });
  const web = webPackages(root, catalog);
  const [path] = await Promise.all([web.prepare(name, 'locale-data/ko.js'), web.prepare(name, 'locale-data/ko.js')]);
  assert.equal(urls.length, 6);
  assert.equal(new Set(urls).size, 6);
  assert(!urls.some((url) => url.endsWith('de.js')));
  assert(urls.some((url) => url.endsWith('fast-memoize@1/index.js')));
  assert.equal(await webPackages(root, catalog).prepare(name, 'locale-data/ko.js'), path);
  assert.equal(urls.length, 6);
  writeFileSync(path, 'corrupt');
  await webPackages(root, catalog).prepare(name, 'locale-data/ko.js');
  assert.equal(readFileSync(path, 'utf8'), 'ko');
  assert.equal(urls.length, 7);
});

test('one platform download for concurrent builds, exact native data selection and offline reuse', async () => {
  const { urls, state } = fixture();
  const [link] = await Promise.all([intlSdk(root, 'android', plan), intlSdk(root, 'android', plan)]);
  assert.equal(urls.length, 4);
  assert.deepEqual(
    link.packs.map((p) => [p.locale, p.tags]),
    [
      ['ko', ['ko']],
      ['en', ['en-US', 'en']],
    ],
  );
  assert(!intlInstaller(link).includes('other API'));
  state.offline = true;
  const later = await intlSdk(root, 'android', { ...plan, apis: ['ListFormat'], locales: ['ko'] });
  assert.equal(later.sdk, link.sdk);
  assert(intlInstaller(later).includes('other API'));
  assert.equal(urls.length, 4);
  writeFileSync(join(link.sdk, 'version.txt'), 'damaged');
  await assert.rejects(intlSdk(root, 'android', plan), /Damaged FormatJS cache/);
});

test('GPUI downloads its platform SDK once and shares locale packs with SwiftPM', async () => {
  const { urls } = fixture();
  const windows = await intlSdk(root, 'windows', plan);
  const mac = await intlSdk(root, 'mac', plan);
  const ios = await intlSdk(root, 'ios', plan);
  assert.notEqual(windows.sdk, mac.sdk);
  assert.deepEqual(ios, mac);
  assert.deepEqual(windows.packs, mac.packs);
  assert.equal(urls.filter((url) => url.includes('formatjs-windows-') && url.endsWith('.tgz')).length, 1);
  assert.equal(urls.filter((url) => url.includes('formatjs-apple-') && url.endsWith('.tgz')).length, 1);
  assert.equal(urls.filter((url) => url.endsWith('.json.gz')).length, 2);
});

test('no data for Segmenter, script-aware parents, missing language fails before downloading data', async () => {
  const { urls } = fixture();
  const link = await intlSdk(root, 'android', { ...plan, apis: ['Segmenter'] });
  assert.deepEqual(link.packs, []);
  assert.equal(urls.length, 2);
  await assert.rejects(intlSdk(root, 'android', { ...plan, locales: ['de'] }), /PluralRules data for de/);
  const zh = await intlSdk(root, 'android', { ...plan, locales: ['zh-TW-u-nu-latn'] });
  assert.equal(zh.packs[0].locale, 'zh-Hant');
  const cn = await intlSdk(root, 'android', { ...plan, locales: ['zh-CN'] });
  assert.equal(cn.packs[0].locale, 'zh-Hans');
  assert.equal(urls.length, 4);
});

test('neither the CDN nor the registry can supply bytes that disagree with the selected SDK', async () => {
  const { index } = fixture();
  index.packs.PluralRules.ko.sha256 = 'bad';
  await assert.rejects(intlSdk(root, 'android', { ...plan, locales: ['ko'] }), /checksum for data-ko/);
});

test('bad CDN and corrupt cached packs recover from the verified npm archive', async () => {
  const { state, urls } = fixture();
  state.badCdn = true;
  const ko = { ...plan, locales: ['ko'] };
  const link = await intlSdk(root, 'android', ko);
  assert(urls.some((url) => url.endsWith('formatjs-data-' + version + '.tgz')));
  writeFileSync(join(root, '.bake', 'formatjs', version, 'data-ko.json.gz'), 'bad');
  state.badCdn = false;
  assert.deepEqual(await intlSdk(root, 'android', ko), link);
  assert(urls.at(-1)!.endsWith('data-ko.json.gz'));
});

test('rejects corrupt packages, incompatible indexes, mismatched digests and unsafe names', async () => {
  const { state, index } = fixture();
  state.badNpm = true;
  await assert.rejects(intlSdk(root, 'android', plan), /integrity/);
  state.badNpm = false;
  index.schema = 2;
  await assert.rejects(intlSdk(root, 'android', plan), /Incompatible/);
  index.schema = 1;
  const saved = index.sdk.android.sha256;
  index.sdk.android.sha256 = 'bad';
  await assert.rejects(intlSdk(root, 'android', plan), /SDK checksum/);
  index.sdk.android.sha256 = saved;
  index.packs.PluralRules.ko.file = '../bad';
  await assert.rejects(intlSdk(root, 'android', plan), /Invalid FormatJS data path/);
});

test('a package that is not on npm is named with its version, the APIs that need it and what to do', async () => {
  root = mkdtempSync(join(tmpdir(), 'bake-missing-'));
  vi.stubGlobal('fetch', async () => new Response('Not found', { status: 404 }));
  const error = await intlSdk(root, 'android', { ...plan, apis: ['PluralRules', 'ListFormat'] }).catch((e) => e);
  assert(error.message.includes(`@bake-native/formatjs-android@${version} is not on npm`), error.message);
  assert.match(error.message, /Intl\.PluralRules, Intl\.ListFormat/);
  assert.match(error.message, /remove `locales` from bake\.config\.ts/);
  assert.doesNotMatch(error.message, /network/i);
  await assert.rejects(intlSdk(root, 'ios', plan), /@bake-native\/formatjs-apple@/);
});

test('missing locale data names the data package, not the platform package', async () => {
  fixture();
  const registry = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string) =>
    /formatjs-data/.test(url) ? new Response('Not found', { status: 404 }) : registry(url),
  );
  await assert.rejects(intlSdk(root, 'android', plan), /@bake-native\/formatjs-data@.* is not on npm/);
});

test('no connection, no answer in time and a server error are not reported as a missing package', async () => {
  root = mkdtempSync(join(tmpdir(), 'bake-network-'));
  const failures: [() => Promise<Response>, RegExp][] = [
    [
      async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('lookup'), { code: 'ENOTFOUND' }) });
      },
      /Could not reach registry\.npmjs\.org \(ENOTFOUND\).*network connection/,
    ],
    [
      async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
      /Could not reach registry\.npmjs\.org \(no answer within 120 seconds\).*network connection/,
    ],
    [async () => new Response('', { status: 503 }), /registry\.npmjs\.org answered 503 .*Try again later/],
  ];
  for (const [answer, message] of failures) {
    vi.stubGlobal('fetch', answer);
    const error = await intlSdk(root, 'android', plan).catch((e) => e);
    assert.match(error.message, message);
    assert.doesNotMatch(error.message, /not on npm/);
  }
});

test('a first build without a network names the package, who needs it and where later builds find it', async () => {
  fixture();
  const registry = globalThis.fetch;
  const offline = async () => {
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('lookup'), { code: 'ENOTFOUND' }) });
  };
  const wanted = { ...plan, apis: ['PluralRules', 'ListFormat'], locales: ['ko'] };
  const failure = () => intlSdk(root, 'android', wanted).catch((e) => e.message);

  vi.stubGlobal('fetch', offline);
  const sdk = await failure();
  assert(sdk.startsWith(`@bake-native/formatjs-android@${version} could not be downloaded. `), sdk);
  assert.match(sdk, /needs it for Intl\.PluralRules, Intl\.ListFormat/);
  assert.match(sdk, /because bake\.config\.ts sets `locales`/);
  assert.match(sdk, /Could not reach registry\.npmjs\.org \(ENOTFOUND\)/);
  assert(sdk.includes(join(root, '.bake', 'formatjs', version)), sdk);

  // The library is there, the language data is not.
  vi.stubGlobal('fetch', async (url: string) => (/formatjs-data/.test(url) ? offline() : registry(url)));
  assert.match(await failure(), /^@bake-native\/formatjs-data@\S+ could not be downloaded\. /);

  // One build with a network is enough for this app and its languages.
  vi.stubGlobal('fetch', registry);
  await intlSdk(root, 'android', wanted);
  vi.stubGlobal('fetch', offline);
  assert.equal((await intlSdk(root, 'android', wanted)).packs.length, 2);
});
