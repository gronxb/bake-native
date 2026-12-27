import { parseAst } from 'vite';
import { nativeBundleUses } from '../src/native-bundle.ts';
// Bundle compatibility, the build / CI side (compat.ts), against tests/compat/cases.json.
//   pnpm exec vitest run packages/cli/test/bundle-compat.test.ts
import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BATCH_CONTRACT,
  RUNTIME_PROVIDES,
  bundleRequires,
  check,
  checkUses,
  cssProperties,
  defaultRuntimeRange,
  fnv1a64,
  memberLine,
  memberSignatures,
  releaseCheck,
  satisfies,
} from '@bake-native/compiler';
import { BATCH_DIGEST, createBatchWriter } from '@bake-native/core/host';
import { bakedHbcHash, bundleFilesCheck, hbcIdentity } from '../src/bundle-files.ts';
import { COMPAT, packageManifest } from '../dist/internal.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');

// The fixture: Norrow's NorrowShare module (examples/norrow/native-modules.json).
const SHARE = {
  version: 1,
  modules: [
    {
      name: 'NorrowShare',
      members: [
        { kind: 'constant', name: 'available', parameters: [], returns: 'boolean' },
        {
          kind: 'asyncFunction',
          name: 'share',
          parameters: [
            { name: 'text', optional: false, type: 'string' },
            { name: 'url', optional: true, type: 'string' },
          ],
          returns: 'boolean',
        },
      ],
    },
  ],
};
// Member signatures (also asserted by the Swift tests, native/apple-tests/AppPackageTests.swift).
const FIXTURE = {
  line: 'NorrowShare.share:asyncFunction(string,string?)->boolean',
  share: 'd6ac2802a0846f1f',
  available: 'dcb4ce32defa1c74',
};

test('member signatures (shared with the Swift tests)', () => {
  assert.equal(fnv1a64(''), 'cbf29ce484222325');
  assert.equal(memberLine('NorrowShare', SHARE.modules[0].members[1]), FIXTURE.line);
  assert.deepEqual(memberSignatures(SHARE), {
    'NorrowShare.available': FIXTURE.available,
    'NorrowShare.share': FIXTURE.share,
  });
  const withBuiltin = {
    modules: [
      ...SHARE.modules,
      { name: 'Haptics', members: [{ kind: 'function', name: 'selection', parameters: [], returns: 'void' }] },
    ],
  };
  assert.deepEqual(memberSignatures(withBuiltin), memberSignatures(SHARE));
  const renamed = structuredClone(SHARE);
  renamed.modules[0].members[1].parameters[0].name = 'message';
  assert.deepEqual(memberSignatures(renamed), memberSignatures(SHARE), 'parameter names are not part of a signature');
  const retyped = structuredClone(SHARE);
  retyped.modules[0].members[1].parameters[1].optional = false;
  assert.notEqual(memberSignatures(retyped)['NorrowShare.share'], FIXTURE.share);
});

// No native host states a version of its own: the Rust tools and the Apple runtime take it from
// compat.json when they are built, and tools/release checks what they report.
test('the runtime version is one version (packages, version table, runtime, packaged app)', () => {
  const version = (path: string) => JSON.parse(readFileSync(join(repo, path), 'utf8')).version;
  const cli = version('packages/cli/package.json');
  assert.deepEqual(
    {
      core: version('packages/core/package.json'),
      table: COMPAT.runtime.version,
      runtime: RUNTIME_PROVIDES.runtime,
      packaged: packageManifest(config(SHARE), ABI).runtime.built,
    },
    { core: cli, table: cli, runtime: cli, packaged: cli },
  );
});

test("the batch contract is this writer's, and the runtime provides exactly it", () => {
  assert.equal(BATCH_CONTRACT.digest, BATCH_DIGEST);
  assert.equal(RUNTIME_PROVIDES.batch.digest, BATCH_DIGEST);
  assert.equal(RUNTIME_PROVIDES.batch.stream, BATCH_CONTRACT.stream);
  assert.deepEqual(RUNTIME_PROVIDES.batch.seed, BATCH_CONTRACT.seed);
  assert.deepEqual(RUNTIME_PROVIDES.batch.ops, BATCH_CONTRACT.ops);
  for (const [name, op] of Object.entries(BATCH_CONTRACT.ops)) {
    assert.match(op.shape, /^[0-9a-f]{16}$/, name);
    assert.ok(op.tag >= 1 && op.tag < 128, name);
  }
});

test('BakeBuffer writes the BBUF header and current digest', () => {
  const batch = { renderer: 'native', version: 1, commands: [] };
  const bytes = Buffer.from(createBatchWriter().encode(batch));
  assert.equal(bytes.toString('ascii', 0, 4), 'BBUF');
  assert.equal(bytes.readBigUInt64LE(4), BigInt(BATCH_DIGEST));
});

test('a bundle with the OCB2 stream is refused before decoding', () => {
  const requires = bundleRequires({});
  requires.batch.stream = 'ed450a04d5a6a5dd';
  const manifest = { hostProtocol: RUNTIME_PROVIDES.hostProtocol, batchDigest: '0xd4c77b3d54621b67', requires };
  const result = check(manifest, RUNTIME_PROVIDES, null);
  assert.equal(result.ok, false);
  assert.match(result.reasons.join('\n'), /renderer batch stream encoding/);
});

test('runtime ranges', () => {
  assert.equal(defaultRuntimeRange('0.3.7'), '>=0.3.7 <0.4.0');
  assert.equal(defaultRuntimeRange('2.1.0'), '>=2.1.0 <3.0.0');
  assert.ok(satisfies('0.3.9', '>=0.3.7 <0.4.0'));
  assert.ok(!satisfies('0.4.0', '>=0.3.7 <0.4.0'));
  assert.ok(!satisfies('0.3.6', '>=0.3.7 <0.4.0'));
  assert.throws(() => satisfies('1.0.0', '~1.0'), /cannot read/);
});

function nativeUses(code, file) {
  const where = (offset) => ({ file, line: code.slice(0, offset).split('\n').length });
  return nativeBundleUses(parseAst(code), where, () => undefined, []).filter((u) => !u.probe);
}

test('build check: uses of the package modules, built-ins and capabilities', () => {
  const src = [
    "if (hasNative('NorrowShare')) native.NorrowShare.share(name, url);",
    'native.Haptics.impact("light");',
    'native.NorrowShare.open(x);',
    'native.Auth.token();',
    'native.Wallet.pay();',
    'const fake = notnative.NorrowShare.nope;',
  ].join('\n');
  const uses = nativeUses(src, 'src/App.tsrx');
  const { errors, native } = checkUses(uses, { schema: SHARE, requires: ['Auth'], packageName: 'Norrow' });
  assert.deepEqual(native, { 'NorrowShare.share': FIXTURE.share });
  assert.deepEqual(
    errors.map((e) => e.line),
    [3, 5],
  );
  assert.match(
    errors[0].message,
    /native\.NorrowShare\.open is not in Norrow's native modules \(NorrowShare has: available, share\)/,
  );
  assert.match(errors[1].message, /native\.Wallet is neither/);
});

test('build check: a module that the code checks for first needs no declaration', () => {
  const src = [
    "if ('StatusBar' in native) native.StatusBar.setHidden(true);",
    'native.StatusBar.setHidden(true);',
  ].join('\n');
  const { errors } = checkUses(nativeUses(src, 'a.tsrx'), { schema: SHARE, packageName: 'App' });
  assert.deepEqual(
    errors.map((e) => e.line),
    [2],
  );
});

test('build check: a dynamic access requires the whole module (or every package module)', () => {
  const TWO = {
    modules: [
      ...SHARE.modules,
      { name: 'Pay', members: [{ kind: 'function', name: 'pay', parameters: [], returns: 'void' }] },
    ],
  };
  const all = memberSignatures(TWO);
  const sig = (src) => checkUses(nativeUses(src, 'a.tsrx'), { schema: TWO, packageName: 'App' }).native;
  assert.deepEqual(sig('native.NorrowShare[method]()'), {
    'NorrowShare.available': all['NorrowShare.available'],
    'NorrowShare.share': all['NorrowShare.share'],
  });
  assert.deepEqual(sig('native.NorrowShare?.[method]()'), {
    'NorrowShare.available': all['NorrowShare.available'],
    'NorrowShare.share': all['NorrowShare.share'],
  });
  assert.deepEqual(sig('const s = native.NorrowShare;'), {
    'NorrowShare.available': all['NorrowShare.available'],
    'NorrowShare.share': all['NorrowShare.share'],
  });
  assert.deepEqual(sig('native[name].go()'), all);
  assert.deepEqual(sig('native.Pay.pay()'), { 'Pay.pay': all['Pay.pay'] });
});

test('build check: direct spec imports track member calls, enforced semantics, and dynamic access at call sites', () => {
  const TWO = {
    modules: [
      ...SHARE.modules,
      { name: 'Pay', members: [{ kind: 'function', name: 'pay', parameters: [], returns: 'void' }] },
    ],
  };
  const all = memberSignatures(TWO);
  const specUses = (appLines) => {
    const lines = [
      'const native = new Proxy({}, {});',
      'const NativeModuleRegistry = { get() {}, getEnforcing() {} };',
      'function hasNative(p) { return Boolean(p); }',
      "const NorrowShare = NativeModuleRegistry.getEnforcing('NorrowShare');",
      'const Pay = native.Pay;',
      ...appLines,
    ];
    const code = lines.join('\n');
    const where = (offset) => {
      const line = code.slice(0, offset).split('\n').length;
      if (line <= 3) return { file: 'packages/core/src/native.js', line };
      if (line === 4) return { file: 'native/norrow-share/NorrowShare.native.ts', line: 1 };
      if (line === 5) return { file: 'native/pay/Pay.native.ts', line: 1 };
      return { file: 'src/App.tsx', line: line - 5 };
    };
    const apiAt = ({ file, line }) =>
      file === 'packages/core/src/native.js'
        ? line === 1
          ? 'native'
          : line === 2
            ? 'NativeModuleRegistry'
            : 'hasNative'
        : undefined;
    return nativeBundleUses(parseAst(code), where, apiAt, ['NorrowShare', 'Pay']).filter((u) => !u.probe);
  };
  // Unused spec bindings produce no uses.
  assert.deepEqual(specUses([]), []);
  // Enforced spec imports stay required even under hasNative; NativeModuleRegistry.get marks optional.
  const calls = specUses([
    'NorrowShare.share("hi");',
    "if (hasNative('Pay')) Pay.pay();",
    "NativeModuleRegistry.get('Pay')?.pay();",
  ]);
  assert.deepEqual(
    calls.map((u) => [u.file, u.line, u.module, u.member, u.optional]),
    [
      ['src/App.tsx', 1, 'NorrowShare', 'share', false],
      ['src/App.tsx', 2, 'Pay', 'pay', true],
      ['src/App.tsx', 3, 'Pay', 'pay', true],
    ],
  );
  assert.deepEqual(checkUses(calls, { schema: TWO, packageName: 'App' }).native, {
    'NorrowShare.share': all['NorrowShare.share'],
    'Pay.pay': all['Pay.pay'],
  });
  // Dynamic access on a spec-imported binding requires the whole module.
  const dyn = specUses(['NorrowShare[method]();']);
  assert.deepEqual(checkUses(dyn, { schema: TWO, packageName: 'App' }).native, {
    'NorrowShare.available': all['NorrowShare.available'],
    'NorrowShare.share': all['NorrowShare.share'],
  });
});

test('CSS properties a bundle declares', () => {
  const css = `/* color: comment */ .a{color:red;PADDING-left:1px} @media (min-width: 10px) { .b:hover { margin: 0 } }
    .c { --brand: blue; background: url("x;y:z") } .d{gap:1px}`;
  assert.deepEqual([...cssProperties(css)].sort(), ['background', 'color', 'gap', 'margin', 'padding-left']);
});

test('requires: only what the runtime of this toolchain provides, and it runs there', () => {
  const req = bundleRequires({ events: ['click', 'click', 'mouseenter'], style: ['color', 'not-a-property', 'gap'] });
  assert.deepEqual(req.events, ['click']);
  assert.deepEqual(req.style, ['color', 'gap']);
  assert.equal(req.batch.seed.count, BATCH_CONTRACT.seed.length);
  assert.equal(req.package, undefined);
  const manifest = { hostProtocol: RUNTIME_PROVIDES.hostProtocol, batchDigest: BATCH_DIGEST, requires: req };
  assert.deepEqual(check(manifest, RUNTIME_PROVIDES, null), { ok: true, reasons: [] });
});

/** RFC 7386 JSON merge patch. */
function merge(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return structuredClone(patch);
  const out = target !== null && typeof target === 'object' && !Array.isArray(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = merge(out[k], v);
  }
  return out;
}

test('shared cases (tests/compat/cases.json, also run by the Rust core)', () => {
  const all = JSON.parse(readFileSync(join(repo, 'tests/compat/cases.json'), 'utf8'));
  assert.ok(all.cases.length >= 20);
  for (const c of all.cases) {
    const bundle = c.bundle ? merge(all.bundle, c.bundle) : all.bundle;
    const runtime = c.runtime ? merge(all.runtime, c.runtime) : all.runtime;
    const pkg = c.package ? merge(all.package, c.package) : all.package;
    const r = check(bundle, runtime, pkg);
    assert.equal(r.ok, c.ok, `${c.name}: ${r.reasons.join('; ')}`);
    assert.deepEqual(r.reasons, c.reasons ?? [], c.name);
  }
});

// ---------------------------------------------------------------- bake release check

const config = (schema, extra = {}) => ({
  name: 'Norrow',
  id: 'com.bakenative.example.norrow',
  version: '1.0.0',
  modulesDirs: [],
  schemaPath: '',
  schema,
  requires: [],
  runtime: '>=0.0.1 <0.1.0',
  runtimeDeclared: false,
  nativeBuild: 0,
  ...extra,
});
const ABI = { hostProtocol: RUNTIME_PROVIDES.hostProtocol, batchDigest: BATCH_DIGEST, hermesBytecode: 96 };
/** What `bake build` writes for Norrow's bundle that calls native.NorrowShare.share. */
const bundleOf = (schema, extra = {}) => ({
  ...ABI,
  requires: bundleRequires({
    events: ['click'],
    style: ['color'],
    packageId: 'com.bakenative.example.norrow',
    native: checkUses(nativeUses('native.NorrowShare.share(t)', 'a'), { schema, packageName: 'Norrow' }).native,
    ...extra,
  }),
});

test('release check: additions and internal changes keep the old bundle', () => {
  const bundle = bundleOf(SHARE);
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(SHARE), ABI)), { ok: true, reasons: [] });
  const added = structuredClone(SHARE);
  added.modules[0].members.push({ kind: 'function', name: 'canOpen', parameters: [], returns: 'boolean' });
  added.modules.push({ name: 'Pay', members: [{ kind: 'function', name: 'pay', parameters: [], returns: 'void' }] });
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(added), ABI)), { ok: true, reasons: [] });
  const unused = structuredClone(SHARE);
  unused.modules[0].members.shift(); // `available`: the bundle never reads it
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(unused, { version: '1.0.1' }), ABI)), {
    ok: true,
    reasons: [],
  });
  // A newer runtime that adds a batch op, an event and a style property (renumbering ops too).
  const pkg = packageManifest(config(SHARE), ABI);
  const runtime = structuredClone(pkg.provides.runtime);
  runtime.batch.digest = '0x0123456789abcdef';
  runtime.batch.ops = {
    teleport: { tag: 1, shape: '0000000000000000' },
    ...Object.fromEntries(Object.entries(runtime.batch.ops).map(([n, o]) => [n, { ...o, tag: o.tag + 1 }])),
  };
  runtime.events.push('doubletap');
  runtime.style.push('-bake-future');
  assert.deepEqual(releaseCheck(bundle, { ...pkg, provides: { ...pkg.provides, runtime } }), { ok: true, reasons: [] });
});

test('release check: removing or reshaping what the bundle uses refuses it, naming each item', () => {
  const bundle = bundleOf(SHARE);
  const changed = structuredClone(SHARE);
  changed.modules[0].members[1].parameters[1] = { name: 'url', optional: false, type: 'string' };
  const sig = memberSignatures(changed)['NorrowShare.share'];
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(changed), ABI)).reasons, [
    `native.NorrowShare.share: signature changed (bundle ${FIXTURE.share}, package ${sig})`,
  ]);
  const removed = structuredClone(SHARE);
  removed.modules[0].members.pop();
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(removed), ABI)).reasons, [
    'native.NorrowShare.share: the package no longer provides it',
  ]);
  const pkg = packageManifest(config(SHARE), ABI);
  const runtime = structuredClone(pkg.provides.runtime);
  delete runtime.batch.ops['mount-template'];
  runtime.events = runtime.events.filter((e) => e !== 'click');
  assert.deepEqual(releaseCheck(bundle, { ...pkg, provides: { ...pkg.provides, runtime } }).reasons, [
    'renderer batch op `mount-template`: this runtime no longer reads it',
    'event `click`: this runtime no longer dispatches it',
  ]);
  assert.deepEqual(
    releaseCheck(bundle, packageManifest(config(SHARE, { id: 'com.bakenative.example.showcase' }), ABI)).reasons,
    ['package: the bundle is for com.bakenative.example.norrow, this package is com.bakenative.example.showcase'],
  );
  assert.deepEqual(releaseCheck(bundle, packageManifest(config(SHARE), { ...ABI, hermesBytecode: 97 })).reasons, [
    'app.hbc is Hermes bytecode v96, this runtime runs v97',
  ]);
  assert.deepEqual(
    releaseCheck(bundleOf(SHARE, { nativeBuild: 3 }), packageManifest(config(SHARE, { nativeBuild: 2 }), ABI)).reasons,
    ['nativeBuild: the bundle needs 3 or later, the package is 2'],
  );
  assert.match(releaseCheck(bundle, { name: 'Norrow', id: 'x', fingerprint: 'oct1:0' }).reasons[0], /no `provides`/);
});

/** A stored (uncompressed) zip from { name: string }: enough for an AAR / APK's assets. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const VIDEO = '5d2c7a0e9b1f4c33';
/** The bundle `bake build` writes when it uses native.Share (the first-party module) and <Video>. */
const moduleBundle = () => bundleOf(SHARE, { modules: ['Share'], views: { Video: VIDEO } });

test('release check: first-party modules and native views the package compiles in (provides.modules / views)', () => {
  const bundle = moduleBundle();
  // Every host has the built-in modules, so every package provides all of them.
  const pkg = packageManifest(config(SHARE), bundle);
  assert.deepEqual(pkg.provides.modules, ['Clipboard', 'Linking', 'Share']);
  assert.deepEqual(pkg.provides.views, { Video: VIDEO });
  assert.deepEqual(releaseCheck(bundle, pkg), { ok: true, reasons: [] });
  // A view that is in the binary and that the packaged bundle does not render: an update can render it.
  const linked = packageManifest(config(SHARE), ABI, undefined, { linkedViews: { Video: VIDEO } });
  assert.deepEqual(linked.provides.views, { Video: VIDEO });
  assert.deepEqual(releaseCheck(bundle, linked), { ok: true, reasons: [] });
  // A shipped package without them, as an older bake made it: the module and the view are missing.
  const bare = packageManifest(config(SHARE), ABI);
  bare.provides.modules = [];
  assert.deepEqual(releaseCheck(bundle, bare).reasons, [
    "module `Share`: the package does not include it (repackage the app with this bundle's bake)",
    "view `Video`: the package does not include it (rebuild the app's host with this bundle's bake)",
  ]);
  // A package manifest without `modules` predates them and has them all; views still checked.
  const { modules: _, ...legacy } = bare.provides;
  assert.deepEqual(releaseCheck(bundle, { ...bare, provides: legacy }).reasons, [
    "view `Video`: the package does not include it (rebuild the app's host with this bundle's bake)",
  ]);
});

test('bake release check CLI on Android: --against an AAR or APK reads assets/bakenative/<id>/BakeNativePackage.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-release-android-'));
  const bundle = moduleBundle();
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(bundle));
  const asset = 'assets/bakenative/com.bakenative.example.norrow/BakeNativePackage.json';
  writeFileSync(
    join(dir, 'with.aar'),
    zip({ 'AndroidManifest.xml': '<manifest/>', [asset]: JSON.stringify(packageManifest(config(SHARE), bundle)) }),
  );
  writeFileSync(
    join(dir, 'without.apk'),
    zip({ 'AndroidManifest.xml': '<manifest/>', [asset]: JSON.stringify(packageManifest(config(SHARE), ABI)) }),
  );
  writeFileSync(join(dir, 'empty.aar'), zip({ 'AndroidManifest.xml': '<manifest/>' }));
  const bake = join(here, '../dist/bake.js');
  const run = (against) => {
    try {
      return {
        status: 0,
        stdout: execFileSync('node', [bake, 'release', 'check', dir, '--against', join(dir, against), '--json'], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      };
    } catch (e) {
      return { status: e.status, stdout: e.stdout, stderr: e.stderr };
    }
  };
  const ok = run('with.aar');
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), {
    ok: true,
    reasons: [],
    package: 'com.bakenative.example.norrow',
    packageVersion: '1.0.0',
  });
  const missing = run('without.apk');
  assert.equal(missing.status, 1);
  assert.deepEqual(JSON.parse(missing.stdout).reasons, [
    "view `Video`: the package does not include it (rebuild the app's host with this bundle's bake)",
  ]);
  const none = run('empty.aar');
  assert.notEqual(none.status, 0);
  assert.match(none.stderr + none.stdout, /no assets\/bakenative\/<id>\/BakeNativePackage\.json/);
});

test('bake release check CLI: exit 0 when it fits, 1 with the reasons when not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-release-'));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(bundleOf(SHARE)));
  writeFileSync(join(dir, 'BakeNativePackage.json'), JSON.stringify(packageManifest(config(SHARE), ABI)));
  const changed = structuredClone(SHARE);
  changed.modules[0].members[1].returns = 'string';
  writeFileSync(join(dir, 'changed.json'), JSON.stringify(packageManifest(config(changed), ABI)));
  const bake = join(here, '../dist/bake.js');
  const ok = JSON.parse(
    execFileSync('node', [bake, 'release', 'check', dir, '--against', join(dir, 'BakeNativePackage.json'), '--json'], {
      encoding: 'utf8',
    }),
  );
  assert.deepEqual(ok, { ok: true, reasons: [], package: 'com.bakenative.example.norrow', packageVersion: '1.0.0' });
  let failed;
  try {
    execFileSync('node', [bake, 'release', 'check', dir, '--against', join(dir, 'changed.json')], { encoding: 'utf8' });
  } catch (e) {
    failed = e;
  }
  assert.equal(failed?.status, 1);
  assert.match(failed.stdout, /native\.NorrowShare\.share: signature changed/);
});

// The module registry's boot check (docs/design/native-module-registry.md).
import { missingNativeModules, missingNativeModulesMessage } from '@bake-native/compiler';

test('required modules in the manifest are sorted and omitted when empty', () => {
  assert.deepEqual(bundleRequires({ nativeModules: ['OrderScreen', 'Haptics'] }).nativeModules, [
    'Haptics',
    'OrderScreen',
  ]);
  assert.equal(bundleRequires({}).nativeModules, undefined);
});

test('runtime globals in the manifest: listed when the bundle names one, provided by this runtime', () => {
  assert.deepEqual(bundleRequires({ globals: ['crypto', 'crypto'] }).globals, ['crypto']);
  assert.equal(bundleRequires({}).globals, undefined);
  assert.ok(RUNTIME_PROVIDES.globals.includes('crypto'));
});

test('permissions in the manifest: sorted, omitted when empty, and checked against package provides', () => {
  assert.deepEqual(bundleRequires({ permissions: ['photos', 'camera', 'camera'] }).permissions, ['camera', 'photos']);
  assert.equal(bundleRequires({ permissions: [] }).permissions, undefined);
  assert.equal(bundleRequires({}).permissions, undefined);

  const bundle = bundleOf(SHARE, { permissions: ['camera', 'microphone'] });
  const basePkg = packageManifest(config(SHARE), ABI);
  const withPerms = { ...basePkg, provides: { ...basePkg.provides, permissions: ['camera', 'microphone', 'photos'] } };
  assert.deepEqual(releaseCheck(bundle, withPerms), { ok: true, reasons: [] });

  const partial = { ...basePkg, provides: { ...basePkg.provides, permissions: ['camera'] } };
  assert.deepEqual(releaseCheck(bundle, partial), {
    ok: false,
    reasons: [
      'permission `microphone`: the package does not declare it in bake.config.ts (repackage the app with this permission)',
    ],
  });

  // Older package without `provides.permissions` fails closed when the bundle requires permissions.
  assert.deepEqual(releaseCheck(bundle, basePkg), {
    ok: false,
    reasons: [
      'permission `camera`: the package does not declare it in bake.config.ts (repackage the app with this permission)',
      'permission `microphone`: the package does not declare it in bake.config.ts (repackage the app with this permission)',
    ],
  });
});

test('boot check rule: tests/compat/native-modules.json', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('../../../tests/compat/native-modules.json', import.meta.url), 'utf8'),
  );
  for (const c of fixture.cases) {
    const missing = missingNativeModules(c.required, c.registered);
    assert.deepEqual(missing, c.missing, c.name);
    if (c.message !== undefined) assert.equal(missingNativeModulesMessage(missing, c.registered), c.message, c.name);
  }
});

// ---------------------------------------------------------------- one build's files (release check)

/** Hermes-like bytecode: magic, fileLength at 32, `footer` as the last 20 bytes. */
function fakeHbc(seed) {
  const b = Buffer.alloc(36 + 64 + 20, seed);
  b.writeBigUInt64LE(0x1f1903c103bc1fc6n, 0);
  b.writeUInt32LE(b.length, 32);
  return b;
}
/** A v4 snapshot header carrying `hbcHash` at 16. */
function fakeFrame(hbcHash) {
  const b = Buffer.alloc(96);
  b.writeUInt32LE(0x4d52464f, 0);
  b.writeUInt16LE(4, 4);
  b.writeBigUInt64LE(hbcHash, 16);
  return b;
}

test('release check: app.hbc, app.baked and app.css ship as one build', () => {
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const dir = mkdtempSync(join(tmpdir(), 'bake-bundle-files-'));
  const a = fakeHbc(1),
    b = fakeHbc(2);
  const frameA = fakeFrame(hbcIdentity(writeTo(dir, 'a.hbc', a)));
  const css = Buffer.from('.a{color:red}');
  writeTo(dir, 'app.hbc', a);
  writeTo(dir, 'app.baked', frameA);
  writeTo(dir, 'app.css', css);
  const manifest = {
    files: { 'app.js': 'x', 'app.hbc': sha(a), 'app.baked': sha(frameA), 'app.css': sha(css) },
    frame: { file: 'app.baked' },
  };
  assert.deepEqual(bundleFilesCheck(dir, manifest), [], 'one build (app.js is not shipped)');
  // An update that replaced app.hbc only: another build's bytecode under build A's frame.
  writeTo(dir, 'app.hbc', b);
  const mixed = bundleFilesCheck(dir, manifest);
  assert.match(mixed[0], /^app\.hbc: not the file this manifest\.json was built with/);
  assert.match(mixed[1], /^app\.baked was baked from another app\.hbc/);
  // B's manifest with A's frame left over: the pairing still catches it.
  assert.deepEqual(bundleFilesCheck(dir, { ...manifest, files: { ...manifest.files, 'app.hbc': sha(b) } }), [
    'app.baked was baked from another app.hbc: the device would not show it (ship the app.hbc and app.baked of one build)',
  ]);
  rmSync(join(dir, 'app.css'));
  writeTo(dir, 'app.hbc', a);
  assert.match(bundleFilesCheck(dir, manifest)[0], /^app\.css: listed in manifest\.json but missing/);
  assert.equal(bakedHbcHash(Buffer.from('not a frame')), null);
});

test('release check validates the frame each locale will actually open', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-locale-pairing-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const hbc = writeTo(dir, 'app.hbc', fakeHbc(1));
  const other = writeTo(dir, 'other.hbc', fakeHbc(2));
  const en = fakeFrame(hbcIdentity(hbc));
  writeTo(dir, 'app.baked', en);
  const manifest = {
    hostProtocol: RUNTIME_PROVIDES.hostProtocol,
    locales: ['en', 'ko'],
    frame: { file: 'app.baked' },
    frames: { en: { file: 'app.baked' }, ko: { file: 'app.ko.baked' } },
    files: {},
  };
  function stageKoreanFrame(bytes) {
    writeTo(dir, 'app.ko.baked', bytes);
    manifest.files['app.ko.baked'] = createHash('sha256').update(bytes).digest('hex');
    return bundleFilesCheck(dir, manifest);
  }
  assert.deepEqual(stageKoreanFrame(en), []);
  assert.match(stageKoreanFrame(fakeFrame(hbcIdentity(other)))[0], /^app\.ko\.baked was baked from another app\.hbc/);
  assert.match(stageKoreanFrame(Buffer.from('invalid'))[0], /app\.ko\.baked has an invalid baked frame header/);
  manifest.frames.ko.file = manifest.frames.en.file;
  assert.match(bundleFilesCheck(dir, manifest)[0], /frames\["ko"\].*app\.ko\.baked/);
});

function writeTo(dir, name, bytes) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
}
