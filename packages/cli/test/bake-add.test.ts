// bake add / diff / upgrade / remove, the registry index and items, the lock, the three-way merge and
// the build's fail-closed checks of the app's modules (docs/design/bake-add.md).
//   pnpm exec vitest run packages/cli/test/bake-add.test.ts
import assert from 'node:assert/strict';
import {
  addModules,
  appModuleSpecs,
  appModules,
  appViewModules,
  buildRegistry,
  classify,
  diffModules,
  diffStat,
  expandHeaders,
  filesFor,
  hasConflictMarkers,
  merge3,
  openRegistry,
  parseIndex,
  parseModuleSpec,
  parseRequest,
  platformsOf,
  readLock,
  registrationFiles,
  registryLocation,
  removeModule,
  satisfies,
  sha256,
  unifiedDiff,
  upgradeModules,
  verifyModules,
} from '@bake-native/codegen';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import { customViewTypeId } from '@bake-native/core';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const bake = join(here, '../dist/bake.js');

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bake-add-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir, files) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
}

const SPEC = `import type { NativeModule } from '@bake-native/core';
export interface Echo extends NativeModule {
  echo(text: string): Promise<string>;
}
`;
const KT = `package bakenative.app.echo

class EchoModule(context: android.content.Context) : com.bakenative.modules.BakeNativeModule() {
    // one
    // two
    // three
}
`;
const RS = `#[derive(Default)]
pub struct EchoModule;
`;

/** A registry with echo@1.0.0 (spec, kt, rs, web; no Swift) and an `extra` module echo depends on. */
function registry(t, { echo = {}, version = '1.0.0' } = {}) {
  const dir = tmp(t);
  put(dir, {
    'modules/echo/module.json': JSON.stringify({ name: 'echo', version, description: 'Echo', dependencies: ['extra'] }),
    'modules/echo/Echo.native.ts': SPEC,
    'modules/echo/Echo.kt': KT,
    'modules/echo/echo.rs': RS,
    'modules/echo/Echo.web.ts': `registerWebModule('Echo', {});\n`,
    'modules/echo/README.md': '# Echo\n',
    'modules/extra/module.json': JSON.stringify({ name: 'extra', version: '1.0.0', description: 'Extra' }),
    'modules/extra/Extra.native.ts': 'export interface Extra {}\n',
    'modules/extra/Extra.web.ts': '\n',
    ...echo,
  });
  buildRegistry(dir);
  return dir;
}

/** Publishes `files` (paths under modules/echo) as echo@`version` in the registry `dir`. */
function publish(dir, version, files) {
  put(dir, {
    'modules/echo/module.json': JSON.stringify({ name: 'echo', version, description: 'Echo', dependencies: ['extra'] }),
    ...Object.fromEntries(Object.entries(files).map(([p, s]) => [`modules/echo/${p}`, s])),
  });
  buildRegistry(dir);
}

function app(t, targets = ['web', 'android', 'windows']) {
  const dir = tmp(t);
  return { root: dir, targets };
}

const quiet = { log: () => {} };

// ---------------------------------------------------------------- file roles, versions, requests

test('platforms come from file names', () => {
  assert.deepEqual(classify('Clipboard.native.ts').role, 'spec');
  assert.deepEqual(classify('Clipboard.ios.swift'), { role: 'impl', platforms: ['ios'] });
  assert.deepEqual(classify('Clipboard.mac.swift'), { role: 'impl', platforms: ['mac'] });
  assert.deepEqual(classify('Clipboard.swift'), { role: 'impl', platforms: ['ios', 'mac'] });
  assert.deepEqual(classify('Clipboard.kt'), { role: 'impl', platforms: ['android'] });
  assert.deepEqual(classify('clipboard.rs'), { role: 'impl', platforms: ['windows'] });
  assert.deepEqual(classify('Clipboard.web.ts'), { role: 'impl', platforms: ['web'] });
  assert.deepEqual(classify('ClipboardModuleTest.kt'), { role: 'test', platforms: ['android'] });
  assert.deepEqual(classify('ClipboardTests.swift'), { role: 'test', platforms: ['ios', 'mac'] });
  assert.equal(classify('README.md').role, 'doc');
  const files = ['A.native.ts', 'A.kt', 'ATest.kt', 'a.rs', 'README.md'].map((path) => ({ path, ...classify(path) }));
  // A test is not an implementation.
  assert.deepEqual(platformsOf(files), ['android', 'windows']);
  assert.deepEqual(
    filesFor(files, ['web']).map((f) => f.path),
    ['A.native.ts', 'README.md'],
  );
  assert.deepEqual(
    filesFor(files, ['android']).map((f) => f.path),
    ['A.native.ts', 'A.kt', 'ATest.kt', 'README.md'],
  );
});

test('a prerelease can add a module requiring an earlier stable BakeNative version', async (t) => {
  const reg = registry(t, {
    echo: {
      'modules/extra/module.json': JSON.stringify({
        name: 'extra',
        version: '1.0.0',
        description: 'Extra',
        bake: '>=0.0.1',
      }),
    },
  });
  const ctx = { ...app(t, ['web']), registry: join(reg, 'r'), bakeVersion: '0.1.0-rc.1', ...quiet };
  await addModules(['extra'], ctx);
  assert.equal(readLock(ctx.root).modules.extra.version, '1.0.0');
});

test('version ranges and module requests', () => {
  assert.ok(satisfies('0.1.0', '>=0.0.1'));
  assert.ok(!satisfies('0.0.1', '>=0.1.0'));
  assert.ok(!satisfies('0.1.0-rc.1', '>=0.1.0'));
  assert.ok(!satisfies('0.1.0-rc.1', '^0.1.0'));
  assert.ok(!satisfies('0.1.0-rc.1', '0.1.0'));
  assert.ok(satisfies('1.4.0', '^1.2.0'));
  assert.ok(!satisfies('2.0.0', '^1.2.0'));
  assert.ok(!satisfies('0.3.0', '^0.2.0'));
  assert.ok(satisfies('1.0.0', '*'));
  assert.throws(() => satisfies('1.0.0', '~1.0.0'), /unsupported version range/);
  assert.deepEqual(parseRequest('clipboard'), { registry: null, name: 'clipboard', version: null });
  assert.deepEqual(parseRequest('acme/camera@1.2.0'), { registry: 'acme', name: 'camera', version: '1.2.0' });
  assert.throws(() => parseRequest('Clipboard'), /not a module/);
  assert.throws(() => parseRequest('clip@latest'), /not a module/);
});

// ---------------------------------------------------------------- the registry

test('the registry build writes an index and one item per version, and never rewrites a published one', (t) => {
  const dir = registry(t);
  const index = parseIndex(JSON.parse(readFileSync(join(dir, 'r/index.json'), 'utf8')));
  const echo = index.modules.echo.versions['1.0.0'];
  assert.equal(index.modules.echo.latest, '1.0.0');
  assert.deepEqual(echo.platforms, ['web', 'android', 'windows']);
  assert.deepEqual(echo.dependencies, ['extra']);
  assert.equal(echo.module, 'Echo');
  assert.equal(echo.files.find((f) => f.path === 'Echo.kt').sha256, sha256(KT));
  assert.ok(!('content' in echo.files[0]), 'the index has no file text');
  assert.equal(echo.sha256, sha256(readFileSync(join(dir, 'r/echo/1.0.0.json'), 'utf8')));
  // Changing a published version is refused; a new version keeps the old item.
  writeFileSync(join(dir, 'modules/echo/Echo.kt'), KT + '// edit\n');
  assert.throws(() => buildRegistry(dir), /version 1\.0\.0 is already published.*bump "version"/);
  publish(dir, '1.1.0', {});
  const next = JSON.parse(readFileSync(join(dir, 'r/index.json'), 'utf8'));
  assert.deepEqual(Object.keys(next.modules.echo.versions), ['1.0.0', '1.1.0']);
  assert.equal(next.modules.echo.latest, '1.1.0');
  assert.deepEqual(buildRegistry(dir, { check: true }).stale, []);
});

test('the registry build refuses bad metadata, a missing spec and an unknown dependency', (t) => {
  const dir = tmp(t);
  put(dir, {
    'modules/a/module.json': JSON.stringify({ name: 'b', version: '1.0.0', description: 'x' }),
    'modules/a/A.native.ts': '',
  });
  assert.throws(() => buildRegistry(dir), /"name" must be "a"/);
  put(dir, { 'modules/a/module.json': JSON.stringify({ name: 'a', version: '1.0', description: 'x' }) });
  assert.throws(() => buildRegistry(dir), /major\.minor\.patch/);
  put(dir, {
    'modules/a/module.json': JSON.stringify({ name: 'a', version: '1.0.0', description: 'x', platforms: ['ios'] }),
  });
  assert.throws(() => buildRegistry(dir), /unknown key platforms/);
  put(dir, {
    'modules/a/module.json': JSON.stringify({ name: 'a', version: '1.0.0', description: 'x', dependencies: ['zz'] }),
  });
  assert.throws(() => buildRegistry(dir), /depends on zz/);
  rmSync(join(dir, 'modules/a/A.native.ts'));
  put(dir, { 'modules/a/module.json': JSON.stringify({ name: 'a', version: '1.0.0', description: 'x' }) });
  assert.throws(() => buildRegistry(dir), /exactly one <Name>\.native\.ts/);
});

test('index parsing fails closed', () => {
  assert.throws(() => parseIndex(null), /not a registry index/);
  assert.throws(() => parseIndex({ format: 3, modules: {} }), /registry format 3/);
  assert.throws(() => parseIndex({ format: 1, modules: { a: { latest: '2.0.0', versions: {} } } }), /"latest"/);
  const entry = { sha256: 'a'.repeat(64), files: [{ path: '../evil.kt', sha256: 'b'.repeat(64) }] };
  assert.throws(
    () => parseIndex({ format: 1, modules: { a: { latest: '1.0.0', versions: { '1.0.0': entry } } } }),
    /not a plain relative path/,
  );
  entry.files[0].path = 'A.kt';
  assert.ok(parseIndex({ format: 1, modules: { a: { latest: '1.0.0', versions: { '1.0.0': entry } } } }));
});

test('an item that does not match the index hash is refused', async (t) => {
  const dir = registry(t);
  const file = join(dir, 'r/echo/1.0.0.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"Echo"', '"Echo2"'));
  const reg = await openRegistry(join(dir, 'r'));
  await assert.rejects(reg.item('echo'), /does not match its index hash/);
});

test("the official registry is the checkout's registry/, BAKE_REGISTRY or the published registry; aliases come from the config", () => {
  const saved = process.env.BAKE_REGISTRY;
  delete process.env.BAKE_REGISTRY;
  try {
    assert.equal(registryLocation('bakenative', { repo }), join(repo, 'registry/r'));
    assert.equal(registryLocation('bakenative', { repo: tmpdir() }), 'https://bake-native.com/r/bake');
    assert.equal(registryLocation('https://octapusjs.dev/r', { repo: tmpdir() }), 'https://octapusjs.dev/r'); // bake-legacy-name
    process.env.BAKE_REGISTRY = 'https://example.com/r';
    assert.equal(registryLocation(null, { repo }), 'https://example.com/r');
    assert.equal(registryLocation('acme', { registries: { acme: 'https://acme.dev/r' } }), 'https://acme.dev/r');
    assert.throws(() => registryLocation('acme', {}), /no registry "acme".*registries/);
  } finally {
    if (saved === undefined) delete process.env.BAKE_REGISTRY;
    else process.env.BAKE_REGISTRY = saved;
  }
});

test('private registry headers: ${NAME} comes from the environment, never the config or the lock', async (t) => {
  assert.deepEqual(expandHeaders({ Authorization: 'Bearer ${T}' }, { T: 'abc' }), { Authorization: 'Bearer abc' });
  assert.throws(
    () => expandHeaders({ Authorization: 'Bearer ${NOPE_TOKEN}' }, {}),
    /needs the environment variable NOPE_TOKEN/,
  );
  // A served registry that wants the header.
  const reg = registry(t);
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer s3cret') {
      res.statusCode = 401;
      return res.end();
    }
    const file = join(reg, 'r', req.url.replace(/^\//, ''));
    if (!existsSync(file)) {
      res.statusCode = 404;
      return res.end();
    }
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  onTestFinished(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const a = app(t, ['android']);
  await assert.rejects(
    addModules(['acme/echo'], { ...a, registries: { acme: url }, ...quiet }),
    /HTTP 401 \(a private registry/,
  );
  process.env.HV_TEST_TOKEN = 's3cret';
  onTestFinished(() => {
    delete process.env.HV_TEST_TOKEN;
  });
  const headers = { Authorization: 'Bearer ${HV_TEST_TOKEN}' };
  const r = await addModules(['acme/echo'], { ...a, registries: { acme: { url, headers } }, ...quiet });
  assert.deepEqual(
    r.added.map((m) => m.name),
    ['echo', 'extra'],
  );
  const lock = readFileSync(join(a.root, 'bake-modules.json'), 'utf8');
  assert.equal(JSON.parse(lock).modules.echo.registry, 'acme');
  assert.doesNotMatch(lock, /s3cret|HV_TEST_TOKEN/);
  // diff reopens it through the alias in the lock.
  const d = await diffModules('echo', { ...a, registries: { acme: { url, headers } }, ...quiet });
  assert.equal(d.modules[0].version, '1.0.0');
});

test('the repository registry is built from registry/modules (bake registry build --check)', () => {
  assert.deepEqual(buildRegistry(join(repo, 'registry'), { check: true }).stale, []);
  const index = JSON.parse(readFileSync(join(repo, 'registry/r/index.json'), 'utf8'));
  for (const name of ['clipboard', 'linking', 'share', 'haptics']) assert.ok(index.modules[name], name);
  assert.deepEqual(index.modules.clipboard.versions[index.modules.clipboard.latest].platforms, [
    'web',
    'ios',
    'android',
    'mac',
    'windows',
  ]);
});

// ---------------------------------------------------------------- add

test("add copies the spec and the targets' implementations, its dependencies, and writes the lock", async (t) => {
  const reg = registry(t);
  const a = app(t, ['web', 'android']);
  const out = [];
  const r = await addModules(['echo'], { ...a, registry: join(reg, 'r'), log: (l) => out.push(l) });
  assert.deepEqual(
    r.added.map((m) => m.name),
    ['echo', 'extra'],
  );
  assert.ok(existsSync(join(a.root, 'native/echo/Echo.kt')));
  assert.ok(existsSync(join(a.root, 'native/echo/Echo.native.ts')));
  assert.ok(existsSync(join(a.root, 'native/echo/README.md')));
  assert.ok(!existsSync(join(a.root, 'native/echo/echo.rs')), 'no windows target: no Rust file');
  const lock = readLock(a.root);
  assert.equal(lock.modules.echo.version, '1.0.0');
  assert.equal(lock.modules.echo.module, 'Echo');
  assert.deepEqual(Object.keys(lock.modules.echo.files).sort(), [
    'Echo.kt',
    'Echo.native.ts',
    'Echo.web.ts',
    'README.md',
  ]);
  assert.equal(lock.modules.echo.files['Echo.kt'], sha256(KT));
  assert.ok(
    out.some((l) => /A native\/echo\/Echo\.kt {2}\(\+7 -0\)/.test(l)),
    out.join('\n'),
  );
  // Again: nothing changes.
  const again = await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  assert.ok(again.added[0].files.every((f) => f.op === '='));
});

test('add warns about a target the module does not implement', async (t) => {
  const reg = registry(t);
  const a = app(t, ['ios', 'android']);
  const r = await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  assert.match(r.warnings.join('\n'), /echo@1\.0\.0 has no ios implementation/);
});

test('add never overwrites an edited or foreign file, and restores with --overwrite', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  put(a.root, { 'native/echo/Echo.kt': 'mine\n' });
  await assert.rejects(
    addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet }),
    /Echo\.kt differs from echo@1\.0\.0 and would be overwritten.*--overwrite/,
  );
  assert.equal(readFileSync(join(a.root, 'native/echo/Echo.kt'), 'utf8'), 'mine\n');
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), overwrite: true, ...quiet });
  assert.equal(readFileSync(join(a.root, 'native/echo/Echo.kt'), 'utf8'), KT);
  // A locked file the app edited is kept when the module is added again (a new target).
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), KT + '// mine\n');
  const r = await addModules(['echo'], { ...a, targets: ['android', 'windows'], registry: join(reg, 'r'), ...quiet });
  assert.deepEqual(r.added[0].files.find((f) => f.path === 'Echo.kt').op, 'kept');
  assert.ok(existsSync(join(a.root, 'native/echo/echo.rs')));
  assert.ok('echo.rs' in readLock(a.root).modules.echo.files);
});

test('add refuses another version of an added module (bake upgrade merges) and a bake version it does not support', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  publish(reg, '1.1.0', {});
  await assert.rejects(
    addModules(['echo@1.1.0'], { ...a, registry: join(reg, 'r'), ...quiet }),
    /echo@1\.0\.0 is already in native\/echo: bake module upgrade echo/,
  );
  put(reg, {
    'modules/extra/module.json': JSON.stringify({
      name: 'extra',
      version: '2.0.0',
      description: 'Extra',
      bake: '>=9.0.0',
    }),
  });
  buildRegistry(reg);
  const b = app(t, ['android']);
  await assert.rejects(
    addModules(['extra'], { ...b, registry: join(reg, 'r'), bakeVersion: '0.0.1', ...quiet }),
    /extra@2\.0\.0 needs bake >=9\.0\.0/,
  );
});

// audio and screen-utils 1.1.3 call host code that BakeNative 0.13.0 adds. Without this check an older app
// would only see a Kotlin or Swift compile error.
for (const name of ['audio', 'screen-utils']) {
  test(`${name}@1.1.3 names the BakeNative version it needs, and leaves an older app as it was`, async (t) => {
    const a = { ...app(t, ['ios', 'android']), registry: join(repo, 'registry/r'), ...quiet };
    const old = { ...a, bakeVersion: '0.12.0' };
    const needs = new RegExp(`${name}@1\\.1\\.3 needs bake >=0\\.13\\.0; this is @bake-native/core 0\\.12\\.0`);
    await assert.rejects(addModules([`${name}@1.1.3`], old), (error: Error) => {
      assert.match(error.message, needs);
      assert.match(error.message, new RegExp(`add an older version: bake add ${name}@<version>`));
      return true;
    });
    assert.ok(!existsSync(join(a.root, 'native')));
    assert.ok(!existsSync(join(a.root, 'bake-modules.json')));

    // The older version that the message offers works, and an upgrade is refused before it writes.
    await addModules([`${name}@1.1.2`], old);
    const before = readFileSync(join(a.root, 'bake-modules.json'), 'utf8');
    await assert.rejects(upgradeModules(name, { ...old, to: '1.1.3' }), needs);
    assert.equal(readFileSync(join(a.root, 'bake-modules.json'), 'utf8'), before);
    assert.deepEqual(verifyModules(a.root).errors, []);

    await upgradeModules(name, { ...a, bakeVersion: '0.13.0', to: '1.1.3' });
    assert.equal(readLock(a.root).modules[name].version, '1.1.3');
  });
}

test('bake add fails with the version a module needs when BakeNative is older', (t) => {
  const reg = registry(t);
  put(reg, {
    'modules/extra/module.json': JSON.stringify({
      name: 'extra',
      version: '2.0.0',
      description: 'Extra',
      bake: '>=999.0.0',
    }),
  });
  buildRegistry(reg);
  const a = app(t);
  const r = spawnSync(process.execPath, [bake, 'add', 'extra', '--root', a.root, '--registry', join(reg, 'r')], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /extra@2\.0\.0 needs bake >=999\.0\.0; this is @bake-native\/core \d/);
  assert.ok(!existsSync(join(a.root, 'native')));
});

test('add --dry-run writes nothing', async (t) => {
  const reg = registry(t);
  const a = app(t);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), dryRun: true, ...quiet });
  assert.ok(!existsSync(join(a.root, 'native')));
  assert.ok(!existsSync(join(a.root, 'bake-modules.json')));
});

// ---------------------------------------------------------------- diff and upgrade

test("diff shows local edits against the locked version and the registry's changes", async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), KT.replace('// two', '// TWO'));
  put(a.root, { 'native/echo/Helper.kt': 'x\n' });
  publish(reg, '1.1.0', { 'Echo.native.ts': SPEC.replace(/}\n$/, '  ping(): void;\n}\n') });
  const out = [];
  const r = await diffModules('echo', { ...a, registry: join(reg, 'r'), log: (l) => out.push(l) });
  const echo = r.modules[0];
  assert.equal(echo.latest, '1.1.0');
  assert.deepEqual(
    echo.local.map((c) => [c.op, c.path, c.stat]),
    [['M', 'Echo.kt', '+1 -1']],
  );
  assert.deepEqual(
    echo.upstream.map((c) => [c.op, c.path]),
    [['M', 'Echo.native.ts']],
  );
  assert.deepEqual(echo.own, ['Helper.kt']);
  // The app edited its copy: the header names the version it came from, marked dirty.
  assert.match(echo.label, /^1\.0\.0\+dirty\.[0-9a-f]{8}$/);
  const text = out.join('\n');
  assert.match(text, /echo {2}1\.0\.0\+dirty\.[0-9a-f]{8} → 1\.1\.0/);
  assert.match(text, /-    \/\/ two\n\+    \/\/ TWO/);
  assert.match(text, /\+  ping\(\): void;/);
});

test('upgrade merges a registry change into an edited file without conflicts and moves the lock', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), KT.replace('// one', '// ONE (mine)'));
  publish(reg, '1.1.0', {
    'Echo.kt': KT.replace('// three', '// three (registry)'),
    'Echo.native.ts': SPEC + '// v1.1\n',
  });
  const dry = await upgradeModules('echo', { ...a, registry: join(reg, 'r'), dryRun: true, ...quiet });
  assert.equal(dry.modules[0].to, '1.1.0');
  assert.equal(readLock(a.root).modules.echo.version, '1.0.0', '--dry-run writes nothing');
  assert.ok(!readFileSync(join(a.root, 'native/echo/Echo.kt'), 'utf8').includes('(registry)'));
  const r = await upgradeModules('echo', { ...a, registry: join(reg, 'r'), ...quiet });
  assert.equal(r.conflicts, 0);
  const kt = readFileSync(join(a.root, 'native/echo/Echo.kt'), 'utf8');
  assert.match(kt, /ONE \(mine\)/);
  assert.match(kt, /three \(registry\)/);
  assert.equal(
    readFileSync(join(a.root, 'native/echo/Echo.native.ts'), 'utf8'),
    SPEC + '// v1.1\n',
    "an unedited file takes the registry's",
  );
  const lock = readLock(a.root);
  assert.equal(lock.modules.echo.version, '1.1.0');
  assert.equal(
    lock.modules.echo.files['Echo.kt'],
    sha256(KT.replace('// three', '// three (registry)')),
    "the lock holds the registry's hash (the base of the next upgrade)",
  );
  assert.deepEqual(verifyModules(a.root).errors, []);
});

test('upgrade leaves conflict markers and fails when both sides changed the same lines; the build refuses them', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), KT.replace('// two', '// two (mine)'));
  publish(reg, '1.1.0', { 'Echo.kt': KT.replace('// two', '// two (registry)') });
  const r = await upgradeModules('echo', { ...a, registry: join(reg, 'r'), ...quiet });
  assert.equal(r.conflicts, 1);
  const kt = readFileSync(join(a.root, 'native/echo/Echo.kt'), 'utf8');
  assert.match(
    kt,
    /<<<<<<< local \(native\/echo\)\n {4}\/\/ two \(mine\)\n\|\|\|\|\|\|\| echo@1\.0\.0\n {4}\/\/ two\n=======\n {4}\/\/ two \(registry\)\n>>>>>>> echo@1\.1\.0/,
  );
  assert.match(verifyModules(a.root).errors.join('\n'), /native\/echo\/Echo\.kt has merge conflict markers/);
});

test('upgrade through the CLI exits 1 on a conflict, and says up to date otherwise', (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  writeFileSync(join(a.root, 'bake.config.mjs'), "export default { targets: ['android'] };\n");
  const run = (...args) =>
    spawnSync(process.execPath, [bake, ...args, '--root', a.root, '--registry', join(reg, 'r')], { encoding: 'utf8' });
  assert.equal(run('add', 'echo').status, 0);
  const same = run('module', 'upgrade');
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /echo@1\.0\.0 {2}up to date/);
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), KT.replace('// two', '// two (mine)'));
  publish(reg, '1.1.0', { 'Echo.kt': KT.replace('// two', '// two (registry)') });
  const conflict = run('module', 'upgrade', 'echo');
  assert.equal(conflict.status, 1, conflict.stdout + conflict.stderr);
  assert.match(conflict.stdout, /✗ echo {2}1\.0\.0 → 1\.1\.0 {2}\(1 conflict\)/);
  assert.match(conflict.stdout, /left conflict markers/);
});

test('an upgrade says what the versions it passes ask of the app, oldest first', async (t) => {
  const reg = registry(t);
  const upgradeNotes = { '2.0.0': 'files are elsewhere', '1.1.0': 'ask twice', '1.0.0': 'the first' };
  const meta = (version, notes) =>
    put(reg, {
      'modules/echo/module.json': JSON.stringify({ name: 'echo', version, description: 'Echo', upgradeNotes: notes }),
    });
  const a = { ...app(t, ['web']), registry: join(reg, 'r') };
  await addModules(['echo'], { ...a, ...quiet });
  meta('2.0.0', upgradeNotes);
  buildRegistry(reg);
  const run = async (options) => {
    const lines = [];
    await upgradeModules('echo', { ...a, ...options, log: (line) => lines.push(line) });
    return lines.filter((line) => line.includes('note  '));
  };
  const notes = ['    note  echo@1.1.0: ask twice', '    note  echo@2.0.0: files are elsewhere'];
  assert.deepEqual(await run({ dryRun: true }), notes);
  assert.deepEqual(await run({}), notes);
  assert.deepEqual(await run({}), [], 'up to date');

  for (const bad of [{ '3.0.0': 'later' }, { x: 'no version' }, { '1.0.0': '' }]) {
    meta('2.0.1', bad);
    assert.throws(() => buildRegistry(reg), /"upgradeNotes" has a text for each version up to 2\.0\.1/);
  }
});

test('upgrade deletes a file the registry dropped only when the app did not edit it', async (t) => {
  const reg = registry(t);
  const a = app(t, ['web', 'android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/README.md'), '# mine\n');
  rmSync(join(reg, 'modules/echo/Echo.web.ts'));
  rmSync(join(reg, 'modules/echo/README.md'));
  publish(reg, '2.0.0', {});
  const r = await upgradeModules('echo', { ...a, registry: join(reg, 'r'), ...quiet });
  const files = Object.fromEntries(r.modules[0].files.map((f) => [f.path, f.op]));
  assert.equal(files['Echo.web.ts'], 'D');
  assert.equal(files['README.md'], 'kept');
  assert.ok(!existsSync(join(a.root, 'native/echo/Echo.web.ts')));
  assert.equal(readFileSync(join(a.root, 'native/echo/README.md'), 'utf8'), '# mine\n');
  assert.ok(!('README.md' in readLock(a.root).modules.echo.files), "the kept file is the app's own now");
});

test('a legacy lock merges against the immutable release, retaining local edits and target selection', async (t) => {
  const ctx = { ...app(t, ['web']), repo, bakeVersion: '0.0.1', to: '2.0.0' };
  await addModules(['clipboard@1.0.0'], ctx);
  const original = readLock(ctx.root);
  original.modules.clipboard.registry = 'octapus'; // bake-legacy-name
  const legacy = JSON.stringify(original);
  const oldFile = join(ctx.root, 'oct-modules.json'); // bake-legacy-name
  const file = join(ctx.root, 'bake-modules.json');
  rmSync(file);
  writeFileSync(oldFile, legacy);
  const impl = join(ctx.root, 'native/clipboard/Clipboard.web.ts');
  writeFileSync(impl, readFileSync(impl, 'utf8') + '\n// app clipboard policy\n');
  await diffModules('clipboard', ctx);
  await upgradeModules('clipboard', { ...ctx, dryRun: true });
  assert.equal(readFileSync(oldFile, 'utf8'), legacy);
  assert.equal(existsSync(file), false);
  writeFileSync(file, legacy);
  await assert.rejects(upgradeModules('clipboard', ctx), /Both bake-modules\.json and oct-modules\.json exist/); // bake-legacy-name
  rmSync(file);
  const { conflicts } = await upgradeModules('clipboard', ctx);
  assert.equal(conflicts, 0);
  assert.equal(existsSync(oldFile), false);
  const updated = readLock(ctx.root).modules.clipboard;
  assert.equal(updated.version, '2.0.0');
  assert.equal(updated.registry, 'bakenative');
  assert.deepEqual(Object.keys(updated.files), Object.keys(original.modules.clipboard.files));
  const merged = readFileSync(impl, 'utf8');
  assert.match(merged, /from '@bake-native\/core'/);
  assert.match(merged, /app clipboard policy/);
  assert.deepEqual(verifyModules(ctx.root).errors, []);
});

test('a multi-module operation can resume after a registry lookup fails', async (t) => {
  const reg = registry(t);
  const ctx = { ...app(t), registry: join(reg, 'r') };
  await assert.rejects(addModules(['echo', 'missing'], ctx), /no module "missing"/);
  assert.equal(readLock(ctx.root).modules.echo.version, '1.0.0');
  await addModules(['extra'], ctx);
  publish(reg, '1.1.0', { 'Echo.kt': KT.replace('// one', '// upstream') });
  const extra = readLock(ctx.root).modules.extra;
  const file = join(reg, 'r/extra', extra.version + '.json');
  const release = readFileSync(file, 'utf8');
  rmSync(file);
  await assert.rejects(upgradeModules(undefined, ctx), /cannot read extra/);
  assert.equal(readLock(ctx.root).modules.echo.version, '1.1.0');
  writeFileSync(file, release);
  const retry = await upgradeModules(undefined, ctx);
  assert.ok(retry.modules.every((m) => m.from === m.to));
});

test('a published version that changed in place is refused by diff and upgrade', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  // Republish 1.0.0 with other content (forcing past the build's own refusal).
  rmSync(join(reg, 'r/echo/1.0.0.json'));
  writeFileSync(join(reg, 'modules/echo/Echo.kt'), KT + '// swapped\n');
  buildRegistry(reg);
  await assert.rejects(
    diffModules('echo', { ...a, registry: join(reg, 'r'), ...quiet }),
    /is not the one bake-modules\.json recorded.*changed in place/,
  );
  await assert.rejects(upgradeModules('echo', { ...a, registry: join(reg, 'r'), ...quiet }), /changed in place/);
});

test('remove deletes an unedited module and its lock entry, and refuses edits without --force', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/Echo.kt'), 'mine\n');
  assert.throws(() => removeModule('echo', { root: a.root, ...quiet }), /edited files \(Echo\.kt\).*--force/);
  removeModule('echo', { root: a.root, force: true, ...quiet });
  assert.ok(!existsSync(join(a.root, 'native/echo')));
  assert.ok(!readLock(a.root).modules.echo);
});

// ---------------------------------------------------------------- the lock and fail-closed

test('the build fails closed on a deleted module, a deleted locked file and a broken lock', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  assert.deepEqual(verifyModules(a.root), { errors: [], warnings: [] });
  rmSync(join(a.root, 'native/echo/Echo.kt'));
  assert.match(
    verifyModules(a.root).errors.join('\n'),
    /native\/echo: Echo\.kt was deleted, but bake-modules\.json lists it.*bake add echo --overwrite/,
  );
  rmSync(join(a.root, 'native/echo'), { recursive: true });
  assert.match(
    verifyModules(a.root).errors.join('\n'),
    /native\/echo was deleted, but bake-modules\.json still lists echo@1\.0\.0/,
  );
  writeFileSync(join(a.root, 'bake-modules.json'), '{');
  assert.match(verifyModules(a.root).errors.join('\n'), /bake-modules\.json: not JSON/);
  writeFileSync(
    join(a.root, 'bake-modules.json'),
    JSON.stringify({
      format: 1,
      modules: { echo: { version: '1.0.0', registry: 'bakenative', files: { '../x': 'a'.repeat(64) } } },
    }),
  );
  assert.match(verifyModules(a.root).errors.join('\n'), /not a plain relative path/);
});

test('the build warns about an edited spec and refuses a renamed one', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  writeFileSync(join(a.root, 'native/echo/Echo.native.ts'), SPEC.replace('}', '  extra(): void;\n}'));
  const v = verifyModules(a.root);
  assert.deepEqual(v.errors, []);
  assert.match(
    v.warnings.join('\n'),
    /native\/echo\/Echo\.native\.ts differs from echo@1\.0\.0: the generated glue follows your spec/,
  );
  // CRLF line ends are the same file.
  writeFileSync(join(a.root, 'native/echo/Echo.native.ts'), SPEC.replace(/\n/g, '\r\n'));
  assert.deepEqual(verifyModules(a.root).warnings, []);
  rmSync(join(a.root, 'native/echo/Echo.native.ts'));
  writeFileSync(join(a.root, 'native/echo/Echo2.native.ts'), SPEC);
  assert.match(verifyModules(a.root).errors.join('\n'), /the spec is Echo2\.native\.ts, but echo@1\.0\.0 is Echo/);
});

test('app modules: what a bundle calls, and their registration on each host', async (t) => {
  const reg = registry(t);
  const a = app(t, ['android', 'windows']);
  await addModules(['echo'], { ...a, registry: join(reg, 'r'), ...quiet });
  put(a.root, { 'native/views/Map.view.json': '{}', 'native/own/Own.native.ts': SPEC.replace(/Echo/g, 'Own') });
  const mods = appModules(a.root);
  assert.deepEqual(
    mods.map((m) => [m.name, m.module]),
    [
      ['echo', 'Echo'],
      ['extra', 'Extra'],
      ['own', 'Own'],
    ],
  );
  // A locked (registry) module: copied and created by the generated code, with its contract.
  const echo = [
    {
      name: 'echo',
      module: 'Echo',
      locked: true,
      files: [
        { path: 'Echo.kt', text: KT },
        { path: 'echo.rs', text: RS },
        { path: 'Echo.native.ts', text: SPEC },
      ],
    },
  ];
  const specs = new Map([['Echo', parseModuleSpec(SPEC, 'Echo.native.ts')]]);
  const android = registrationFiles('android', [], { app: echo, specs });
  const kt = android.find((f) => f.path.endsWith('BakeNativeAppModules.kt')).text;
  assert.match(kt, /listOf\("Echo"\)/);
  assert.match(kt, /bakenative\.app\.echo\.EchoModule\(context\)/);
  assert.deepEqual(
    android.filter((f) => f.path.startsWith('src/main/kotlin/app/')).map((f) => f.path),
    ['src/main/kotlin/app/echo/Echo.kt'],
  );
  assert.ok(android.some((f) => f.path.endsWith('com/bakenative/generated/EchoSpec.kt')));
  const windows = registrationFiles('windows', [], { app: echo, bakenative: '../bakenative', specs });
  const lib = windows.find((f) => f.path === 'lib.rs').text;
  assert.match(lib, /#\[path = "app\/echo\/echo\.rs"\]\nmod app_echo;/);
  assert.match(lib, /pub mod echo_spec;/);
  assert.match(lib, /echo_spec::echo_module\(app_echo::EchoModule::default\(\)\)/);
  assert.match(
    windows.find((f) => f.path === 'Cargo.toml').text,
    /bake-runtime = \{ path = "\.\.\/bakenative\/native\/rust\/crates\/bake-runtime" \}/,
  );
  // A first-party name the app owns is not linked from BakeNative (Clipboard has no Android unit).
  const own = registrationFiles('android', ['Clipboard'], {
    app: [
      {
        name: 'clipboard',
        module: 'Clipboard',
        locked: true,
        files: [{ path: 'Clipboard.kt', text: 'package p\nclass ClipboardModule(c: Context)\n' }],
      },
    ],
  });
  assert.match(own.find((f) => f.path.endsWith('BakeNativeAppModules.kt')).text, /p\.ClipboardModule\(context\)/);
  assert.throws(
    () =>
      registrationFiles('android', [], {
        app: [{ name: 'x', module: 'X', locked: true, files: [{ path: 'X.rs', text: '' }] }],
      }),
    /X has no android implementation/,
  );
  // An app module that is not locked is a typed parameter of root(...); one without an
  // implementation here is the host project's (only its contract is generated).
  const ownSpecs = new Map([['Own', parseModuleSpec(SPEC.replace(/Echo/g, 'Own'), 'Own.native.ts')]]);
  const param = registrationFiles('android', [], { appModules: { required: ['Own'], optional: [] }, specs: ownSpecs });
  assert.match(
    param.find((f) => f.path.endsWith('BakeNativeBundleModules.kt')).text,
    /fun root\(own: OwnSpec\): List<BakeNativeModule> = listOfNotNull\(own\)/,
  );
});

// ---------------------------------------------------------------- merge

test('merge3: one-sided, identical and conflicting changes', () => {
  const base = 'a\nb\nc\nd\ne\n';
  assert.deepEqual(merge3(base, base, 'a\nB\nc\nd\ne\n'), { text: 'a\nB\nc\nd\ne\n', conflicts: 0 });
  assert.deepEqual(merge3(base, 'a\nb\nc\nD\ne\n', base), { text: 'a\nb\nc\nD\ne\n', conflicts: 0 });
  assert.deepEqual(merge3(base, 'A\nb\nc\nd\ne\n', 'a\nb\nc\nd\nE\n'), { text: 'A\nb\nc\nd\nE\n', conflicts: 0 });
  assert.deepEqual(merge3(base, 'a\nX\nc\nd\ne\n', 'a\nX\nc\nd\ne\n'), { text: 'a\nX\nc\nd\ne\n', conflicts: 0 });
  assert.deepEqual(merge3(base, 'a\nb\nc\nd\ne\nf\n', 'z\na\nb\nc\nd\ne\n'), {
    text: 'z\na\nb\nc\nd\ne\nf\n',
    conflicts: 0,
  });
  const c = merge3(base, 'a\nmine\nc\nd\ne\n', 'a\ntheirs\nc\nd\ne\n', { ours: 'L', base: 'B', theirs: 'R' });
  assert.equal(c.conflicts, 1);
  assert.equal(c.text, 'a\n<<<<<<< L\nmine\n||||||| B\nb\n=======\ntheirs\n>>>>>>> R\nc\nd\ne\n');
  assert.ok(hasConflictMarkers(c.text));
  assert.ok(!hasConflictMarkers('a <<<<<<< b\n'));
  // CRLF is the same text.
  assert.deepEqual(merge3(base.replace(/\n/g, '\r\n'), base, 'a\nB\nc\nd\ne\n').conflicts, 0);
});

test('unifiedDiff and diffStat', () => {
  assert.equal(unifiedDiff('a\n', 'a\n'), '');
  const d = unifiedDiff('1\n2\n3\n4\n5\n6\n7\n8\n9\n', '1\n2\n3\n4\nfive\n6\n7\n8\n9\n', { from: 'a/x', to: 'b/x' });
  assert.equal(d, '--- a/x\n+++ b/x\n@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+five\n 6\n 7\n 8\n');
  assert.equal(unifiedDiff(null, 'x\n', { to: 'b/x' }), '--- /dev/null\n+++ b/x\n@@ -0,0 +1,1 @@\n+x\n');
  assert.deepEqual(diffStat('a\nb\n', 'a\nc\nd\n'), { added: 2, removed: 1 });
});

test('the registration drops copies of app modules the bundles no longer use', async (t) => {
  const { writeRegistration } = await import('@bake-native/codegen');
  const out = tmp(t);
  const echo = [{ name: 'echo', module: 'Echo', locked: true, files: [{ path: 'echo.rs', text: RS }] }];
  writeRegistration(out, registrationFiles('windows', [], { app: echo, bakenative: '../bakenative' }));
  assert.ok(existsSync(join(out, 'app/echo/echo.rs')));
  const r = writeRegistration(out, registrationFiles('windows', [], { bakenative: '../bakenative' }));
  assert.ok(r.written.includes('app/echo/echo.rs'));
  assert.ok(!existsSync(join(out, 'app')), 'no stale source left to compile');
  assert.doesNotMatch(readFileSync(join(out, 'lib.rs'), 'utf8'), /app_echo/);
});

// ---------------------------------------------------------------- registry custom views (kind: 'view' + rich TS/TSX)

const VIEW_SPEC = `import type { NativeView } from '@bake-native/core';

export interface LinkPressEvent {
  url: string;
}

/**
 * Rich view sample.
 * @role document
 * @size css
 */
export interface SampleRich extends NativeView {
  content?: string;
  onLinkPress(event: LinkPressEvent): void;
}
`;

test('classify recognizes TS/TSX/TSRX client code and .web.tsx for registry custom views', () => {
  assert.deepEqual(classify('EnrichedMarkdown.tsx'), {
    role: 'client',
    platforms: ['web', 'ios', 'android', 'mac', 'windows'],
  });
  assert.deepEqual(classify('EnrichedMarkdown.tsrx'), {
    role: 'client',
    platforms: ['web', 'ios', 'android', 'mac', 'windows'],
  });
  assert.deepEqual(classify('markdown-types.ts', 'view'), {
    role: 'client',
    platforms: ['web', 'ios', 'android', 'mac', 'windows'],
  });
  assert.deepEqual(classify('EnrichedMarkdown.web.tsx'), { role: 'impl', platforms: ['web'] });
  assert.deepEqual(classify('EnrichedMarkdown.test.tsx'), { role: 'test', platforms: ['web'] });
});

test('customViewTypeId produces deterministic uint16-safe FNV-1a IDs', () => {
  const em = customViewTypeId('EnrichedMarkdown');
  const cam = customViewTypeId('CameraView');
  const wv = customViewTypeId('WebView');
  assert.ok(em >= 1000 && em < 61000);
  assert.ok(cam >= 1000 && cam < 61000);
  assert.ok(wv >= 1000 && wv < 61000);
  assert.equal(em, customViewTypeId('EnrichedMarkdown'));
  assert.notEqual(em, cam);
  assert.notEqual(em, wv);
});

test('closed-loop registry view: build -> add -> appViewModules -> diff/upgrade 3-way merge on TSX -> native-link', async (t) => {
  const regDir = tmp(t);
  const tsxV1 = `// header\nexport const SampleRich = () => null;\n// footer\n`;
  const tsxV2 = `// header\nexport const SampleRich = () => null;\n// footer v2\n`;
  put(regDir, {
    'modules/sample-rich/module.json': JSON.stringify({
      name: 'sample-rich',
      kind: 'view',
      version: '1.0.0',
      description: 'Sample rich custom view',
    }),
    'modules/sample-rich/SampleRich.native.ts': VIEW_SPEC,
    'modules/sample-rich/SampleRich.tsx': tsxV1,
    'modules/sample-rich/types.ts': 'export interface SampleStyle { color?: string }\n',
    'modules/sample-rich/SampleRich.web.tsx': 'export const SampleRichWeb = () => null;\n',
    'modules/sample-rich/SampleRich.ios.swift': 'import UIKit\npublic final class SampleRichView: UIView {}\n',
    'modules/sample-rich/SampleRich.kt':
      'package bakenative.app.samplerich\nimport android.content.Context\nimport android.view.View\nclass SampleRichView(context: Context) : View(context)\n',
  });
  buildRegistry(regDir);

  // Add to an app targeting web, ios, android.
  const appCtx = app(t, ['web', 'ios', 'android']);
  const logs: string[] = [];
  const res = await addModules(['sample-rich'], {
    ...appCtx,
    registry: join(regDir, 'r'),
    log: (line) => logs.push(line),
  });
  assert.equal(res.added[0]!.kind, 'view');
  assert.equal(readLock(appCtx.root).modules['sample-rich']!.kind, 'view');
  assert.ok(existsSync(join(appCtx.root, 'native/sample-rich/SampleRich.tsx')));
  assert.ok(existsSync(join(appCtx.root, 'native/sample-rich/types.ts')));
  assert.ok(existsSync(join(appCtx.root, 'native/sample-rich/SampleRich.web.tsx')));
  assert.ok(logs.some((l) => l.includes("import { SampleRich } from '../native/sample-rich'")));

  // appModules / appViewModules classify it as 'view', and appModuleSpecs skips it cleanly.
  assert.equal(appViewModules(appCtx.root).length, 1);
  assert.equal(appViewModules(appCtx.root)[0]!.module, 'SampleRich');
  assert.equal(appModuleSpecs(appCtx.root).size, 0);
  assert.deepEqual(verifyModules(appCtx.root).errors, []);

  // App customizes the header line of SampleRich.tsx; registry bumps to 1.1.0 changing the footer line.
  writeFileSync(
    join(appCtx.root, 'native/sample-rich/SampleRich.tsx'),
    `// local header edit\nexport const SampleRich = () => null;\n// footer\n`,
  );
  put(regDir, {
    'modules/sample-rich/module.json': JSON.stringify({
      name: 'sample-rich',
      kind: 'view',
      version: '1.1.0',
      description: 'Sample rich custom view',
    }),
    'modules/sample-rich/SampleRich.tsx': tsxV2,
  });
  buildRegistry(regDir);
  const up = await upgradeModules('sample-rich', { ...appCtx, registry: join(regDir, 'r'), ...quiet });
  assert.equal(up.conflicts, 0);
  assert.equal(
    readFileSync(join(appCtx.root, 'native/sample-rich/SampleRich.tsx'), 'utf8'),
    `// local header edit\nexport const SampleRich = () => null;\n// footer v2\n`,
  );

  // native-link registers custom views on both iOS and Android.
  const viewSource = {
    name: 'sample-rich',
    module: 'SampleRich',
    locked: true,
    files: [
      { path: 'SampleRich.ios.swift', text: 'import UIKit\npublic final class SampleRichView: UIView {}\n' },
      {
        path: 'SampleRich.kt',
        text: 'package bakenative.app.samplerich\nimport android.content.Context\nimport android.view.View\nclass SampleRichView(context: Context) : View(context)\n',
      },
    ],
  };
  const iosFiles = registrationFiles('ios', [], { bakenative: '../bakenative', customViews: [viewSource] });
  const iosReg = iosFiles.find((f) => f.path.endsWith('BakeNativeAppModules.swift'))!.text;
  assert.match(iosReg, /BakeNativeCustomViewRegistry\.shared\.register\(name: "SampleRich"\)/);
  assert.ok(
    iosFiles.some((f) => f.path === 'Sources/BakeNativeAppModules/CustomViews/sample-rich/SampleRich.ios.swift'),
  );

  const androidFiles = registrationFiles('android', [], { customViews: [viewSource] });
  const androidReg = androidFiles.find((f) => f.path.endsWith('BakeNativeAppModules.kt'))!.text;
  assert.match(
    androidReg,
    /com\.bakenative\.BakeNativeCustomViewRegistry\.register\("SampleRich"\) \{ ctx -> bakenative\.app\.samplerich\.SampleRichView\(ctx\) \}/,
  );
  assert.ok(androidFiles.some((f) => f.path === 'src/main/kotlin/app-custom-views/sample-rich/SampleRich.kt'));
});

test('buildRegistry fails closed when a kind: view spec does not extend NativeView', (t) => {
  const dir = tmp(t);
  put(dir, {
    'modules/bad-view/module.json': JSON.stringify({
      name: 'bad-view',
      kind: 'view',
      version: '1.0.0',
      description: 'Bad view',
    }),
    'modules/bad-view/BadView.native.ts': SPEC.replace(/Echo/g, 'BadView'),
  });
  assert.throws(() => buildRegistry(dir), /extends nothing|NativeView/);
});
