// The OTA compatibility fingerprint (src/fingerprint.ts), `bake status` labels for edited registry
// modules (src/bake-add.ts moduleStatus) and micro-native spec signatures for owned modules
// (compat.ts).
//   pnpm exec vitest run packages/cli/test/fingerprint.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import {
  BATCH_CONTRACT,
  RUNTIME_PROVIDES,
  bundleRequires,
  check,
  checkUses,
  memberSignatures,
} from '@bake-native/compiler';
import { moduleStatus, versionLabel } from '../src/bake-add.ts';
import {
  FINGERPRINT_ENGINE,
  fingerprintCliArgs,
  fingerprintDiff,
  globFiles,
  globRegExp,
  interfaceFingerprint,
  moduleInterface,
  otaFingerprint,
} from '../src/fingerprint.ts';
import { parseModuleSpec, specsSchema } from '../src/native-specs.ts';
import { sha256 } from '../src/registry.ts';

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-fingerprint-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir: string, files: Record<string, string>) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
}

const SPEC = `import type { NativeModule } from '@bake-native/core';
/** Echoes text. */
export interface Echo extends NativeModule {
  /** Says it back. */
  echo(text: string): Promise<string>;
  ping(times: number): void;
}
`;
const CLIPBOARD_SPEC = `import type { NativeModule } from '@bake-native/core';
export interface Clipboard extends NativeModule {
  getString(): Promise<string>;
  setString(text: string): Promise<void>;
}
`;
const spec = (text: string, file = 'Echo.native.ts') => parseModuleSpec(text, file);
const specs = (text = SPEC) => new Map([['Echo', spec(text)]]);
const print = (root: string, over: Record<string, any> = {}) =>
  interfaceFingerprint({
    root,
    target: 'android',
    surface: { modules: [], nativeModules: ['Echo'], views: {} },
    specs: specs(),
    ...over,
  });

test('a host-only dependency tracks the called methods and whether the bundle needs them', () => {
  const root = tmp();
  const fingerprint = (method: string, optional = false) =>
    print(root, {
      surface: {
        [optional ? 'optionalNativeModules' : 'nativeModules']: ['Greeting'],
        runtimeCalls: { Greeting: [method] },
      },
    }).hash;
  assert.notEqual(fingerprint('hello'), fingerprint('welcome'));
  assert.notEqual(fingerprint('hello'), fingerprint('hello', true));
});

test("a spec's interface leaves out docs and parameter names, and keeps types", () => {
  const base = moduleInterface(spec(SPEC));
  assert.match(base, /^module Echo\n/);
  assert.match(base, /member echo:asyncFunction\(string\)->string/);
  const renamed = SPEC.replace('echo(text: string)', 'echo(words: string)').replace(
    '/** Says it back. */',
    '/** Repeats. */',
  );
  assert.equal(moduleInterface(spec(renamed)), base, 'docs and parameter names do not cross the bridge');
  const retyped = SPEC.replace('ping(times: number)', 'ping(times: string)');
  assert.notEqual(moduleInterface(spec(retyped)), base, 'a parameter type does');
  const reordered = SPEC.replace(
    '  /** Says it back. */\n  echo(text: string): Promise<string>;\n  ping(times: number): void;\n',
    '  ping(times: number): void;\n  echo(text: string): Promise<string>;\n',
  );
  assert.equal(moduleInterface(spec(reordered)), base, 'member order does not');
});

test('the OTA fingerprint follows the interface, never the implementation', () => {
  const root = tmp();
  const a = print(root);
  assert.equal(a.engine, FINGERPRINT_ENGINE);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  // The same specs and surface: the same hash, whatever the Swift / Kotlin / Rust files say.
  put(root, { 'native/echo/Echo.kt': 'class EchoModule // edited' });
  assert.equal(print(root).hash, a.hash);
  // Where the module came from (bake status) is reported, not hashed.
  const labelled = print(root, { labels: new Map([['Echo', 'echo@1.0.0+dirty.0123abcd']]) });
  assert.equal(labelled.hash, a.hash);
  assert.deepEqual(labelled.sources.find((s) => s.type === 'contents' && s.id === 'module:Echo')!.reasons, [
    'app-module',
    'echo@1.0.0+dirty.0123abcd',
  ]);
  // A spec change, a newly called module, a view, another target or runtime: another hash.
  const changed = print(root, {
    specs: specs(SPEC.replace('ping(times: number): void', 'ping(times: number): number')),
  });
  assert.notEqual(changed.hash, a.hash);
  assert.deepEqual(fingerprintDiff(a, changed), [{ id: 'module:Echo', change: 'changed' }]);
  const more = print(root, {
    surface: { modules: ['Share'], nativeModules: ['Echo'], views: { Map: '0011223344556677' } },
  });
  assert.deepEqual(fingerprintDiff(a, more), [
    { id: 'module:Share', change: 'added' },
    { id: 'view:Map', change: 'added' },
  ]);
  assert.notEqual(print(root, { target: 'ios' }).hash, a.hash);
  assert.notEqual(print(root, { hermesBytecode: 1 }).hash, a.hash);
  // The runtime's own version is not the contract: only what it provides is.
  assert.equal(print(root, { runtimeVersion: '9.9.9' }).hash, a.hash);
});

test("a first-party module the app owns (bake add clipboard) is hashed by the app's spec", () => {
  const root = tmp();
  const owned = print(root, { surface: { modules: ['Echo'] } });
  assert.deepEqual(owned.sources.find((s) => s.type === 'contents' && s.id === 'module:Echo')!.reasons, ['app-module']);
  const ownedByNative = print(root, {
    surface: { modules: [], native: { 'Clipboard.getString': '0123456789abcdef' } },
    specs: new Map([['Clipboard', spec(CLIPBOARD_SPEC, 'Clipboard.native.ts')]]),
  });
  assert.deepEqual(ownedByNative.sources.find((s) => s.type === 'contents' && s.id === 'module:Clipboard')!.reasons, [
    'app-module',
  ]);
  const runtime = print(root, { surface: { modules: ['Clipboard'] }, specs: new Map() });
  const clip = runtime.sources.find((s) => s.type === 'contents' && s.id === 'module:Clipboard')!;
  assert.deepEqual(clip.reasons, ['first-party-module']);
  assert.notEqual(
    print(root, { surface: { modules: ['Clipboard'] }, specs: new Map(), runtimeVersion: '9.9.9' }).hash,
    runtime.hash,
  );
  assert.throws(() => print(root, { surface: { nativeModules: ['Missing'] } }), /native\.Missing: .*no spec/);
});

test('digest stability, nativeVersion and extraSources', () => {
  const root = tmp();
  put(root, { 'config/app.json': '{"a":1}', 'config/skip.json': '{}', 'ios/only.txt': 'x' });
  const fp = print(root, {
    options: { nativeVersion: 3, extraSources: { android: ['config/'] }, ignorePaths: ['config/skip.json'] },
  });
  const ids = fp.sources.map((s) => (s.type === 'contents' ? s.id : s.filePath));
  assert.deepEqual(ids, ['module:Echo', 'nativeVersion', 'runtime', 'target', 'config/app.json']);
  // Sources sorted by `<type>:<id>`, then sha256 over the engine and each type, id and hash.
  const digest = createHash('sha256').update(`${FINGERPRINT_ENGINE}\0`);
  const keyed = fp.sources
    .map((s) => [`${s.type}:${s.type === 'contents' ? s.id : s.filePath}`, s] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [, s] of keyed) digest.update(`${s.type}\0${s.type === 'contents' ? s.id : s.filePath}\0${s.hash}\0`);
  assert.equal(fp.hash, digest.digest('hex'));
  assert.notEqual(
    print(root, { options: { nativeVersion: 4 } }).hash,
    print(root, { options: { nativeVersion: 3 } }).hash,
  );
});

test('globs: *, **, ? and {a,b}', () => {
  assert.ok(globRegExp('**/*.json').test('a/b/c.json'));
  assert.ok(globRegExp('**/*.json').test('c.json'));
  assert.ok(!globRegExp('*.json').test('a/c.json'));
  assert.ok(globRegExp('ios/{Info,Other}.plist').test('ios/Other.plist'));
  assert.ok(globRegExp('a?.txt').test('ab.txt'));
  const root = tmp();
  put(root, { 'a/x.json': '', 'a/y.txt': '', 'node_modules/z.json': '' });
  assert.deepEqual(globFiles(root, ['**/*.json']), ['a/x.json']);
});

test('bake status: an edited registry module is <version>+dirty.<hash of its files>', () => {
  const root = tmp();
  const KT = 'class EchoModule\n';
  put(root, {
    'native/echo/Echo.native.ts': SPEC,
    'native/echo/Echo.kt': KT,
    'bake-modules.json': JSON.stringify({
      format: 1,
      modules: {
        echo: {
          registry: 'bakenative',
          module: 'Echo',
          version: '1.2.0',
          sha256: 'f'.repeat(64),
          files: { 'Echo.native.ts': sha256(SPEC), 'Echo.kt': sha256(KT) },
        },
      },
    }),
  });
  const [clean] = moduleStatus(root);
  assert.equal(clean.label, '1.2.0');
  assert.equal(clean.dirty, false);
  // CRLF is the same text (the registry hashes LF).
  put(root, { 'native/echo/Echo.kt': KT.replace('\n', '\r\n') });
  assert.equal(moduleStatus(root)[0].label, '1.2.0');

  put(root, { 'native/echo/Echo.kt': 'class EchoModule // mine\n' });
  const [edited] = moduleStatus(root);
  assert.equal(edited.dirty, true);
  assert.deepEqual(edited.modified, ['Echo.kt']);
  assert.match(edited.label, /^1\.2\.0\+dirty\.[0-9a-f]{8}$/);
  put(root, { 'native/echo/Echo.kt': 'class EchoModule // another edit\n' });
  assert.notEqual(moduleStatus(root)[0].label, edited.label, 'two edits, two labels');
  put(root, { 'native/echo/Echo.kt': 'class EchoModule // mine\n' });
  assert.equal(moduleStatus(root)[0].label, edited.label, 'the same edit, the same label');

  put(root, { 'native/echo/Echo.kt': KT, 'native/echo/Extra.kt': 'object Extra\n' });
  assert.deepEqual(moduleStatus(root)[0].own, ['Extra.kt']);
  assert.equal(moduleStatus(root)[0].dirty, true);
  unlinkSync(join(root, 'native/echo/Extra.kt'));
  unlinkSync(join(root, 'native/echo/Echo.kt'));
  assert.deepEqual(moduleStatus(root)[0].deleted, ['Echo.kt']);
  assert.equal(versionLabel('2.0.0', null), '2.0.0');
  assert.throws(() => moduleStatus(root, 'nope'), /nope is not in bake-modules\.json/);
});

test('micro-native compat: owned registry modules (including Clipboard) check per-member spec signatures', () => {
  const baseSpec = spec(CLIPBOARD_SPEC, 'Clipboard.native.ts');
  const schema = specsSchema([baseSpec]);
  // Without `owned`, Clipboard stays a runtime built-in; with `owned`, its members are signed.
  assert.deepEqual(memberSignatures(schema), {});
  const sigs = memberSignatures(schema, ['Clipboard']);
  assert.deepEqual(Object.keys(sigs), ['Clipboard.getString', 'Clipboard.setString']);

  const { errors, native } = checkUses([{ file: 'src/App.tsx', line: 1, module: 'Clipboard', member: 'getString' }], {
    schema,
    packageName: 'Demo',
    owned: ['Clipboard'],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(native, { 'Clipboard.getString': sigs['Clipboard.getString'] });

  const manifest = {
    hostProtocol: RUNTIME_PROVIDES.hostProtocol,
    batchDigest: BATCH_CONTRACT.digest,
    requires: bundleRequires({ native }),
  };
  // Additive change (adding `clear()`) keeps older bundles compatible.
  const addedSpec = spec(CLIPBOARD_SPEC.replace(/}\n$/, '  clear(): Promise<void>;\n}\n'), 'Clipboard.native.ts');
  const addedProvides = { native: memberSignatures(specsSchema([addedSpec]), ['Clipboard']) };
  assert.equal(check(manifest, RUNTIME_PROVIDES, addedProvides).ok, true);

  // Reshaping a called member refuses the update, naming it.
  const brokenSpec = spec(
    CLIPBOARD_SPEC.replace('getString(): Promise<string>', 'getString(): Promise<number>'),
    'Clipboard.native.ts',
  );
  const brokenProvides = { native: memberSignatures(specsSchema([brokenSpec]), ['Clipboard']) };
  const res = check(manifest, RUNTIME_PROVIDES, brokenProvides);
  assert.equal(res.ok, false);
  assert.match(res.reasons.join('\n'), /native\.Clipboard\.getString: signature changed/);
});

test('fingerprintCliArgs maps options to `bake release fingerprint` flags', () => {
  assert.deepEqual(
    fingerprintCliArgs('/app', {
      targets: ['ios'],
      extraSources: { ios: ['ios/Info.plist'], android: ['x'] },
      ignorePaths: ['a/**'],
      nativeVersion: 7,
    }),
    [
      'release',
      'fingerprint',
      '--root',
      '/app',
      '--target',
      'ios',
      '--json',
      '--extra-source',
      'ios/Info.plist',
      '--ignore-path',
      'a/**',
      '--native-version',
      '7',
    ],
  );
  assert.deepEqual(fingerprintCliArgs('/app', { targets: ['android'], extraSources: ['b.json'] }).slice(-2), [
    '--extra-source',
    'b.json',
  ]);
});

test('CLI: bake status reports dirty labels and otaFingerprint invokes bake release fingerprint', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const bin = join(here, '../dist/bake.js');
  if (!existsSync(bin)) return;

  const root = tmp();
  const KT = 'class EchoModule\n';
  put(root, {
    'native/echo/Echo.native.ts': SPEC,
    'native/echo/Echo.kt': 'class EchoModule // edited\n',
    'bake-modules.json': JSON.stringify({
      format: 1,
      modules: {
        echo: {
          registry: 'bakenative',
          module: 'Echo',
          version: '1.2.0',
          sha256: 'f'.repeat(64),
          files: { 'Echo.native.ts': sha256(SPEC), 'Echo.kt': sha256(KT) },
        },
      },
    }),
  });
  const statusJson = JSON.parse(
    execFileSync(process.execPath, [bin, 'module', 'status', '--root', root, '--json'], { encoding: 'utf8' }),
  );
  assert.equal(statusJson.modules.length, 1);
  assert.equal(statusJson.modules[0].dirty, true);
  assert.match(statusJson.modules[0].label, /^1\.2\.0\+dirty\.[0-9a-f]{8}$/);

  const fixture = join(here, '../../../tests/system-modules-app');
  if (!existsSync(join(fixture, 'node_modules/@bake-native/octane'))) return;
  const fp = await otaFingerprint(fixture, { target: 'android', nativeVersion: 1, bin });
  assert.equal(fp.engine, FINGERPRINT_ENGINE);
  assert.match(fp.hash, /^[0-9a-f]{64}$/);
  const clip = fp.sources.find((s) => s.type === 'contents' && s.id === 'module:Clipboard');
  assert.ok(clip);
  assert.ok(clip.reasons.includes('app-module'));
  assert.ok(fp.sources.some((s) => s.type === 'contents' && s.id === 'nativeVersion' && s.contents === '1'));
});
