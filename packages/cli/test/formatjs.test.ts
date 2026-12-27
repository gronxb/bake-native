import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build, parseAst } from 'vite';
import { afterEach, test, vi } from 'vitest';
import { intlLint } from '../src/build-checks.ts';
import { formatjsEnabled, heldIntl, intlBootstrap, intlPlan, mergeIntlPlans } from '@bake-native/compiler';
import { registrationFiles, writeRegistration } from '@bake-native/codegen';
import { intlLibraryFiles } from '../src/intl-library-files.ts';
import { interfaceFingerprint } from '../src/fingerprint.ts';

const locales = ['ko', 'en'];
const packs = locales.map((locale) => ({
  kind: 'PluralRules',
  locale,
  tags: [locale],
  json: JSON.stringify({ locale }),
}));
const plural = intlPlan([parseAst('new Intl.PluralRules()')], locales, ['PluralRules'])!;

vi.mock('node:child_process', { spy: true });
afterEach(() => {
  vi.clearAllMocks();
});

test('only explicitly localized native bundles can extend the Hermes surface', () => {
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    assert.equal(formatjsEnabled(target, []), false);
    assert.equal(formatjsEnabled(target, locales), target !== 'web');
  }
  for (const named of [['PluralRules'], []]) {
    const program = parseAst('new Intl.PluralRules(); Intl.unknown();');
    const where = (offset: number) => ({ file: 'app.js', line: 1, column: offset + 1 });
    const errors = intlLint([{ program, where }], 'android', named);
    assert.equal(errors.length, named.length ? 1 : 2);
    assert.match(errors.at(-1)!.message, /Intl.unknown/);
  }
  const read = (file: string) =>
    intlLint([{ program: parseAst('new Intl.ListFormat()'), where: () => ({ file, line: 1, column: 1 }) }], 'ios')[0]
      .message;
  assert.match(
    read('node_modules/.pnpm/@acme+dates@1.0.0/node_modules/@acme/dates/a.js'),
    /^The package @acme\/dates uses it\. .*Add `intl: \['ListFormat'\]`/,
  );
  assert.match(read('src/App.tsx'), /^`Intl\.ListFormat` is not supported on ios/);
});

test('each error shows the whole list of the app, with the names it has and every missing one of the build', () => {
  const chunk = (code: string, file: string) => ({
    program: parseAst(code),
    where: () => ({ file, line: 1, column: 1 }),
  });
  const chunks = [chunk('new Intl.Segmenter()', 'a.js'), chunk('new Intl.ListFormat(); Intl.unknown()', 'b.js')];
  const messages = (named: string[]) => intlLint(chunks, 'ios', named).map((e) => e.message);
  const [segmenter, list, unknown] = messages(['PluralRules']);
  for (const message of [segmenter, list])
    assert.match(
      message,
      /Change `intl` in bake\.config\.ts to `intl: \['PluralRules', 'ListFormat', 'Segmenter'\]`/,
    );
  assert.doesNotMatch(unknown, /bake\.config/);
  assert.match(messages([])[0], /Add `intl: \['ListFormat', 'Segmenter'\]` beside `locales`/);
});

test('Intl diagnostics ignore unused exports but still check lazy code', async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'intl-fixture',
        resolveId(id) {
          if (['main', 'lib', 'lazy'].includes(id)) return id;
        },
        load(id) {
          if (id === 'main') return "import { label } from 'lib'; console.log(label); import('lazy')";
          if (id === 'lib')
            return "export const label = 'OK'; export function unused() { return new Intl.ListFormat() }";
          if (id === 'lazy') return 'console.log(new Intl.PluralRules())';
        },
      },
    ],
    build: { write: false, minify: false, rolldownOptions: { input: 'main' } },
  });
  const errors = (Array.isArray(result) ? result[0] : result).output.flatMap((chunk) => {
    if (chunk.type !== 'chunk') return [];
    const where = (offset: number) => ({ file: chunk.fileName, line: 1, column: offset + 1 });
    return intlLint([{ program: parseAst(chunk.code), where }], 'android');
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /Intl.PluralRules/);
  assert.match(errors[0].file, /lazy/);
});

test('Apple registration links the selected adapter and reuses the arm64 device and simulator archive', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-apple-'));
  try {
    const intl = { ...plural, sdk: root, packs };
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/pluralrules.cpp'), '// adapter');
    writeFileSync(join(root, 'THIRD_PARTY_NOTICES.html'), 'licenses');
    const run = vi.mocked(execFileSync);
    run.mockImplementationOnce((_file, args) => {
      mkdirSync((args as string[]).at(-1)!);
      return Buffer.alloc(0);
    });
    const generate = () => registrationFiles('ios', { bakenative: '.', out: root, intl });
    const files = generate();
    assert.deepEqual(generate(), files);
    assert.equal(run.mock.calls.length, 1);
    assert.match(JSON.stringify(run.mock.calls), /aarch64-apple-ios-sim/);
    const pkg = files.find((f) => f.path === 'Package.swift')!.text;
    assert.match(pkg, /_bake_app_install_intl/);
    assert.match(pkg, /pluralrules\.cpp/);
    assert.doesNotMatch(pkg, /segmenter\.cpp/);
    assert.throws(() => registrationFiles('mac', { bakenative: '.', prebuilt: true, intl }), /JSI headers/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('GPUI registration selects the host adapters and cleans stale Cargo inputs', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-gpui-intl-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/pluralrules.cpp'), '// adapter');
    writeFileSync(join(root, 'THIRD_PARTY_NOTICES.html'), 'licenses');
    for (const target of ['mac', 'windows'] as const) {
      const out = join(root, target);
      const options = { bakenative: '.', out };
      const files = registrationFiles(target, { ...options, intl: { ...plural, sdk: root, packs } });
      const contents = (path: string) => files.find((f) => f.path === path)!.text;
      assert.equal(contents('gpui-intl/sources.txt'), root + '\npluralrules.cpp\n');
      assert.equal(contents('gpui-intl/FormatJS_NOTICES.html'), 'licenses');
      assert.match(contents('gpui-intl/install.cpp'), /bake_app_install_intl/);
      if (target === 'mac') assert.match(contents('Package.swift'), /aarch64-apple-darwin.*libformatjs_intl_hermes\.a/);
      writeRegistration(out, files);
      assert.deepEqual(writeRegistration(out, files).written, []);
      writeRegistration(out, registrationFiles(target, options));
      assert.ok(!existsSync(join(out, 'gpui-intl/sources.txt')));
    }
    assert.equal(vi.mocked(execFileSync).mock.calls.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bake.config.ts decides what the binary gets, and the code which of it an update needs', () => {
  const named = ['Segmenter', 'PluralRules'];
  const plan = (code: string) => intlPlan([parseAst(code)], locales, named)!;
  const local = plan('function f(Intl, window){return [Intl.Locale, window.Intl.Segmenter]}');
  assert.deepEqual([local.apis, local.uses], [['PluralRules', 'Segmenter'], []]);
  assert.deepEqual(plan('new Intl.NumberFormat(); typeof Intl.PluralRules; "Segmenter" in Intl').uses, []);
  assert.deepEqual(plan('new Intl.PluralRules(); new Intl.ListFormat()').uses, ['PluralRules']);
  assert.equal(intlPlan([parseAst('new Intl.PluralRules()')], locales, []), undefined);
  const lazy = intlPlan(
    [parseAst('globalThis.Intl["Segmenter"];'), parseAst('const {ListFormat} = Intl')],
    ['fr', 'ko'],
    ['ListFormat', 'Segmenter'],
  )!;
  const merged = mergeIntlPlans([plural, lazy, plural])!;
  assert.deepEqual(merged.locales, ['ko', 'en', 'fr']);
  assert.deepEqual(merged.apis, ['PluralRules', 'ListFormat', 'Segmenter']);
  assert.throws(() => mergeIntlPlans([{ ...plural, apis: ['NumberFormat'] }]));
  assert.throws(() => mergeIntlPlans([{ ...plural, version: '0' }]));
  const hash = (intl: typeof plural) =>
    interfaceFingerprint({
      root: process.cwd(),
      target: 'android',
      specs: new Map(),
      surface: { intl },
    }).hash;
  assert.notEqual(hash(plural), hash(merged));
  assert.notEqual(hash(plural), hash({ ...plural, locales: ['fr'] }));
  // A call that comes or goes changes the update, not the binary.
  assert.equal(hash(plural), hash({ ...plural, uses: [] }));
});

test('each Android app links and installs only its own API', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-'));
  try {
    const link = { ...plural, sdk: root, packs };
    writeFileSync(join(root, 'THIRD_PARTY_NOTICES.html'), 'licenses');
    const files = registrationFiles('android', { intl: link, intlLibrary: intlLibraryFiles });
    const cmake = files.find((f) => f.path.endsWith('CMakeLists.txt'))!.text;
    assert.match(cmake, /pluralrules\.cpp/);
    assert.match(cmake, /--gc-sections/);
    assert.match(cmake, /ANDROID_ABI STREQUAL "armeabi-v7a"\)\n  set\(triple armv7-linux-androideabi\)/);
    // An SDK without the ABI's library stops CMake's configuration, before the linker.
    assert.match(
      cmake,
      /if\(NOT EXISTS "\$\{SDK\}\/lib\/\$\{triple\}\/libformatjs_intl_hermes\.a"\)\n  message\(FATAL_ERROR/,
    );
    // Its own jsi.cpp, and neither the host's libraries nor its headers.
    assert.ok(cmake.includes(`[==[${intlLibraryFiles.source.replaceAll('\\', '/')}]==]`));
    assert.match(cmake, /JSI_EXPORT=\)/);
    assert.doesNotMatch(cmake, /hermesvm|rustJniLibs|hermes-include/);
    assert.throws(() => registrationFiles('android', { intl: link }), /needs the files it is compiled with/);
    assert.doesNotMatch(cmake, /segmenter\.cpp|numberformat\.cpp|kolibri-android/);
    const out = join(root, 'generated');
    writeRegistration(out, files);
    assert.deepEqual(writeRegistration(out, files).written, []);
    writeRegistration(out, registrationFiles('android'));
    assert.ok(!existsSync(join(out, 'src/main/cpp/intl.cpp')));
    assert.ok(!existsSync(join(out, 'src/main/assets/FormatJS_NOTICES.html')));
    const start = intlBootstrap(link);
    assert.ok(Buffer.byteLength(start) < 256, 'the shell only passes the API and locale lists');
    assert.throws(() => runInNewContext(start, {}), /Rebuild the native host/);
    const requests: unknown[] = [];
    runInNewContext(start, {
      __bnPrepareIntl(version: string, tags: string[], apis: string[]) {
        requests.push({ version, locales: [...tags], apis: [...apis] });
      },
    });
    assert.deepEqual(requests, [heldIntl(plural)]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
