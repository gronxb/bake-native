// bake build with `intl`: an Android and an iOS app name everything inside the FormatJS library in their notices.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { onTestFinished, test, vi } from 'vitest';
import { intlSdk, sdkVersion, version } from '@bake-native/compiler';
import { checkOutputNotices, NOTICES, NOTICES_JSON, readNoticesJson } from '../src/notices.ts';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const plan = { version, apis: ['PluralRules'], locales: ['ko', 'en'] };

const component = (name: string, license: string) => ({
  name,
  version: '1.0.0',
  license,
  url: '',
  where: ['lib/'],
  texts: [{ title: 'LICENSE', text: `The license text of ${name}` }],
});
const COMMON = [
  component('FormatJS Hermes Intl', 'MIT AND BSD-3-Clause'),
  component('icu_locale', 'Unicode-3.0'),
  component('Unicode CLDR language data', 'Unicode-3.0'),
];
const LIBCXX = component('LLVM libc++ (C++ standard library)', 'Apache-2.0 WITH LLVM-exception');

/** Puts made-up FormatJS packages, with no library in them, into the app's cache, through the real download code. */
async function installFormatjs(root: string, families: Record<string, object[] | null>) {
  const work = mkdtempSync(join(tmpdir(), 'bake-intl-notices-'));
  onTestFinished(() => rmSync(work, { recursive: true, force: true }));
  const tar = (dir: string, ...files: string[]) => execFileSync('tar', ['-czf', '-', '-C', dir, ...files]);
  const pkg = join(work, 'package');
  mkdirSync(pkg);
  const asset = (file: string, bytes: Buffer) => {
    writeFileSync(join(pkg, file), bytes);
    return { file, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const sdk = Object.fromEntries(
    Object.entries(families).map(([family, components]) => {
      const dir = join(work, family);
      mkdirSync(join(dir, 'src'), { recursive: true });
      writeFileSync(join(dir, 'version.txt'), sdkVersion);
      writeFileSync(join(dir, 'LICENSE.md'), 'MIT');
      writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.html'), 'html');
      writeFileSync(join(dir, 'src/pluralrules.cpp'), '// adapter');
      if (components) writeFileSync(join(dir, NOTICES_JSON), JSON.stringify({ format: 1, components }));
      return [family, asset(`sdk-${family}.tar.gz`, tar(dir, '.'))];
    }),
  );
  const locales = Object.fromEntries(
    plan.locales.map((locale) => {
      const pack = { formatVersion: 1, locale, aliases: [], cardinal: {}, ordinal: {}, ranges: {} };
      return [locale, asset(`data-${locale}.json.gz`, gzipSync(JSON.stringify({ PluralRules: pack })))];
    }),
  );
  const index = { schema: 1, version: sdkVersion, sdk, packs: { PluralRules: locales } };
  writeFileSync(join(pkg, 'index.json'), JSON.stringify(index));
  const archive = tar(work, 'package');
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('https://unpkg.com/')) return new Response(readFileSync(join(pkg, url.split('/').at(-1)!)));
    if (url.endsWith('.tgz')) return new Response(archive);
    return Response.json({ dist: { integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64') } });
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  await intlSdk(root, 'android', plan);
  await intlSdk(root, 'ios', plan);
}

function app(intl: string) {
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-app-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'intl-app', private: true, type: 'module' }));
  writeFileSync(
    join(root, 'bake.config.ts'),
    `export default { targets: ["ios", "android"], bake: false, ${intl} };\n`,
  );
  writeFileSync(
    join(root, 'src/App.tsrx'),
    `export function App() @{\n  <text>{${intl ? "new Intl.PluralRules('ko').select(1)" : "'one'"}}</text>\n}\n`,
  );
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  return root;
}
/** Builds with a stand-in for Xcode's tool, because the made-up iOS package has no library to pack. */
function build(root: string, target: string) {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'xcodebuild'), '#!/bin/sh\nfor out; do :; done\nmkdir -p "$out"\n', { mode: 0o755 });
  return spawnSync(process.execPath, [bake, 'build', '--target', target, '--root', root], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
  });
}

test('Android and iOS apps with `intl` name every part of the library, with its license text', async () => {
  const root = app("locales: ['ko', 'en'], intl: ['PluralRules']");
  await installFormatjs(root, { android: [...COMMON, LIBCXX], apple: COMMON });
  const result = build(root, 'android,ios');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const [target, expected] of [
    ['android', [...COMMON, LIBCXX]],
    ['ios', COMMON],
  ] as const) {
    const dir = join(root, 'dist', target);
    const listed = readNoticesJson(join(dir, NOTICES_JSON)).filter((c) => c.where.includes(`the ${target} host`));
    const names = (components: readonly { name: string }[]) => components.map((c) => c.name).sort();
    assert.deepEqual(names(listed), names(expected), target);
    const text = readFileSync(join(dir, NOTICES), 'utf8');
    for (const { name } of expected) assert.ok(text.includes(`The license text of ${name}`), `${target}: ${name}`);
  }
}, 120_000);

test('an app without `intl` names none of it', () => {
  const root = app('');
  const result = build(root, 'android,ios');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const target of ['android', 'ios'])
    assert.doesNotMatch(readFileSync(join(root, 'dist', target, NOTICES), 'utf8'), /FormatJS|icu_locale|CLDR|libc\+\+/);
}, 120_000);

test('a FormatJS package without its notices stops the build', async () => {
  const root = app("locales: ['ko', 'en'], intl: ['PluralRules']");
  await installFormatjs(root, { android: null, apple: COMMON });
  const result = build(root, 'android');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /THIRD_PARTY_NOTICES\.json cannot be read/);
}, 120_000);

test('an output with the FormatJS library and without its entries is not complete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-intl-output-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'FormatJS_NOTICES.html'), 'html');
  writeFileSync(join(dir, NOTICES), '');
  writeFileSync(join(dir, NOTICES_JSON), JSON.stringify({ format: 1, components: [] }));
  const problems = checkOutputNotices(dir).join('\n');
  assert.match(problems, /FormatJS Hermes Intl/);
  assert.match(problems, /Unicode CLDR language data/);
});
