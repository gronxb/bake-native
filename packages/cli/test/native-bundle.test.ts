import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { parseAst } from 'vite';
import { nativeSpecModules } from '../src/build-bundle.ts';
import { callsOf, linkNativeImports, nativeApiBindings, nativeBundleUses } from '../src/native-bundle.ts';

test('passing invoke as a value conservatively links installed modules without mistaking a shadow for the API', () => {
  const uses = (body: string) => {
    const helper = 'function invoke(module, method) { return native[module][method](); }';
    return nativeBundleUses(
      parseAst(helper + body),
      (offset) => ({ file: offset < helper.length ? 'core' : 'app' }),
      ({ file }) => (file === 'core' ? 'invoke' : undefined),
      ['AppInfo'],
    ).map((use) => use.module);
  };
  assert.deepEqual(uses("invoke('Greeting', 'hello');"), ['Greeting']);
  assert.deepEqual(uses("const fn = invoke; fn('AppInfo', 'read');"), [null, 'AppInfo']);
  assert.deepEqual(uses("invoke.bind(null, 'AppInfo', 'read')();"), [null, 'AppInfo']);
  assert.deepEqual(uses('function f(invoke) { return invoke; }'), []);
});

test('registry handles track their own members even with shadowing or a later declaration', () => {
  const helper = 'const R = { get(name) {}, getEnforcing(name) {} };';
  const program = parseAst(
    helper +
      `
    function send() { greeting.hello(); }
    const greeting = R.getEnforcing("Greeter");
    function optional() { const greeting = R.get("Analytics"); greeting?.track(); }
    function other(greeting, R) { greeting.unrelated(); R.getEnforcing("Other"); }
    R.get("Camera")?.capture();
    R.getEnforcing("Required");
  `,
  );
  const uses = nativeBundleUses(
    program,
    (offset) => ({ file: offset < helper.length ? 'core' : 'app' }),
    ({ file }) => (file === 'core' ? 'NativeModuleRegistry' : undefined),
    ['Share'],
  );
  assert.deepEqual(
    uses.map((u) => [u.module, u.member, u.optional]),
    [
      ['Greeter', 'hello', false],
      ['Analytics', 'track', true],
      ['Camera', 'capture', true],
      ['Required', null, false],
    ],
  );
});

test('CJS multi-hop re-exports propagate NativeModuleRegistry and spec bindings across chunks without member: null', () => {
  const wrap = (body: string) => `(function (require, module, exports) {\n${body}\n})`;
  const mkChunk = (file: string, body: string, sourceFile: string, isCore = false) => {
    const code = wrap(body);
    const program = parseAst(code);
    const where = (offset: number) => ({
      file: sourceFile,
      line: code.slice(0, offset).split('\n').length - 1,
      column: 1,
    });
    const apiAt = () => (isCore ? 'NativeModuleRegistry' : undefined);
    const bindings = nativeApiBindings(program, where, apiAt);
    return { file, program, where, apiAt, bindings };
  };
  // 3 hops: native.js -> core/index.js -> Haptics.native.js -> App.js (mirrors bake dev preserveModules: true)
  const coreNative = mkChunk(
    'core/native.js',
    'const NativeModuleRegistry = { get() {}, getEnforcing() {} };\nexports.NativeModuleRegistry = NativeModuleRegistry;',
    'packages/core/src/native.js',
    true,
  );
  const coreIndex = mkChunk(
    'core/index.js',
    "const native = require('./native.js');\nObject.defineProperty(exports, 'NativeModuleRegistry', { enumerable: true, get: function () { return native.NativeModuleRegistry; } });",
    'packages/core/src/index.js',
  );
  const hapticsSpec = mkChunk(
    'native/haptics/Haptics.native.js',
    "const core = require('../../core/index.js');\nconst Haptics = core.NativeModuleRegistry.getEnforcing('Haptics');\nexports.Haptics = Haptics;",
    'native/haptics/Haptics.native.ts',
  );
  const app = mkChunk(
    'src/App.js',
    "const h = require('../native/haptics/Haptics.native.js');\nexport function tap() { h.Haptics.impact('light'); }".replace(
      'export ',
      '',
    ),
    'src/App.tsx',
  );
  const chunks = [coreNative, coreIndex, hapticsSpec, app];
  linkNativeImports(chunks);
  const uses = chunks.flatMap((c) => nativeBundleUses(c.program, c.where, c.apiAt, ['Haptics'], c.bindings));
  assert.deepEqual(
    uses.map((u) => [u.file, u.line, u.module, u.member, u.optional]),
    [['src/App.tsx', 2, 'Haptics', 'impact', false]],
  );
});

test('CJS require variable named `native` does not collide with global fallback `native` proxy', () => {
  const wrap = (body: string) => `(function (require, module, exports) {\n${body}\n})`;
  const mkChunk = (file: string, body: string, sourceFile: string, isCore = false) => {
    const code = wrap(body);
    const program = parseAst(code);
    const where = (offset: number) => ({
      file: sourceFile,
      line: code.slice(0, offset).split('\n').length - 1,
      column: 1,
    });
    const apiAt = () => (isCore ? 'NativeModuleRegistry' : undefined);
    const bindings = nativeApiBindings(program, where, apiAt);
    return { file, program, where, apiAt, bindings };
  };
  const coreNative = mkChunk(
    'core/native.js',
    'const NativeModuleRegistry = { get() {}, getEnforcing() {} };\nexports.NativeModuleRegistry = NativeModuleRegistry;',
    'packages/core/src/native.js',
    true,
  );
  const coreIndex = mkChunk(
    'core/index.js',
    "const mod = require('./native.js');\nexports.NativeModuleRegistry = mod.NativeModuleRegistry;",
    'packages/core/src/index.js',
  );
  const app = mkChunk(
    'src/App.js',
    "const native = require('../core/index.js');\nfunction tap() { native.NativeModuleRegistry.get('Haptics')?.impact('light'); }",
    'src/App.tsx',
  );
  const chunks = [coreNative, coreIndex, app];
  linkNativeImports(chunks);
  const uses = chunks.flatMap((c) => nativeBundleUses(c.program, c.where, c.apiAt, ['Haptics'], c.bindings));
  assert.deepEqual(
    uses.map((u) => [u.file, u.line, u.module, u.member, u.optional]),
    [['src/App.tsx', 2, 'Haptics', 'impact', true]],
  );
});

test('nativeSpecModules keeps real getEnforcing with pure/side-effect-free metadata in builds and lazy proxy in web dev', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-spec-plugin-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const specFile = join(root, 'Haptics.native.ts');
  writeFileSync(
    specFile,
    [
      "import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';",
      'export interface Haptics extends NativeModule { selection(): void; }',
      "export const Haptics = NativeModuleRegistry.getEnforcing<Haptics>('Haptics');",
      '',
    ].join('\n'),
  );
  // Production build: load returns null (compile real TS), post-TS transform injects /* @__PURE__ */ and moduleSideEffects: false.
  const prod = nativeSpecModules(root, { dev: false });
  assert.equal(prod.load.handler(specFile), null);
  const transformed = prod.transform.handler(
    "import { NativeModuleRegistry } from '@bake-native/core';\nexport const Haptics = NativeModuleRegistry.getEnforcing('Haptics');\n",
    specFile,
  );
  assert.equal(transformed?.moduleSideEffects, false);
  assert.match(transformed?.code ?? '', /\/\* @__PURE__ \*\/ NativeModuleRegistry\.getEnforcing\('Haptics'\)/);
  // If /* @__PURE__ */ already survived TS stripping, preserve upstream source maps by returning no code rewrite.
  const alreadyPure = prod.transform.handler(
    "import { NativeModuleRegistry } from '@bake-native/core';\nexport const Haptics = /* @__PURE__ */ NativeModuleRegistry.getEnforcing('Haptics');\n",
    specFile,
  );
  assert.deepEqual(alreadyPure, { moduleSideEffects: false });
  // Multi-line formatted NativeModuleRegistry.getEnforcing calls are also marked pure.
  const multiline = prod.transform.handler(
    "import { NativeModuleRegistry } from '@bake-native/core';\nexport const Haptics = NativeModuleRegistry\n  .getEnforcing('Haptics');\n",
    specFile,
  );
  assert.equal(multiline?.moduleSideEffects, false);
  assert.match(multiline?.code ?? '', /\/\* @__PURE__ \*\/ NativeModuleRegistry\s*\.\s*getEnforcing\('Haptics'\)/);
  // Web dev server: load returns a lazy registry proxy via package specifier (avoids dual Vite module instances).
  const devPlugin = nativeSpecModules(root, { dev: true });
  const devLoaded = devPlugin.load.handler(specFile);
  assert.equal(devLoaded?.moduleSideEffects, false);
  assert.match(devLoaded?.code ?? '', /from "@bake-native\/core"/);
  assert.match(devLoaded?.code ?? '', /NativeModuleRegistry\.getEnforcing\("Haptics"\)/);
  assert.equal(devPlugin.transform.handler('export const Haptics = null;', specFile), null);
});

test("a call through core's own object names its method, also when it is taken out of the object", () => {
  const core = 'const Linking = { openURL() {} }; function hasNative(path) {}\n';
  const calls = (body: string) =>
    callsOf(
      parseAst(core + body),
      (offset) => ({ file: offset < core.length ? `core:${offset < 20 ? 'Linking' : 'hasNative'}` : 'app' }),
      ({ file }) => ({ 'core:Linking': 'object:Linking', 'core:hasNative': 'hasNative' })[file as string],
      [],
    )
      .filter((use) => use.object)
      .map((use) => [use.member, use.guarded === true]);
  assert.deepEqual(calls("Linking.openURL('a'); const { canOpenURL, openURL: open } = Linking;"), [
    ['openURL', false],
    ['canOpenURL', false],
    ['openURL', false],
  ]);
  assert.deepEqual(calls('const { openURL, ...rest } = Linking; keep(Linking); Linking[name]();'), [
    ['openURL', false],
    [null, false],
    [null, false],
    [null, false],
  ]);
  // A question about another member, or about the module alone, proves nothing.
  assert.deepEqual(
    calls(
      "if (hasNative('Linking.a')) Linking.a(); if (hasNative('Linking.a')) Linking.b(); if (hasNative('Linking')) Linking.c();" +
        "function f() { if (!hasNative('Linking.d')) return; Linking.d(); } hasNative('Linking.e') ? 0 : Linking.e();",
    ),
    [
      ['a', true],
      ['b', false],
      ['c', false],
      ['d', true],
      ['e', false],
    ],
  );
  assert.deepEqual(calls('function f(Linking) { Linking.openURL(); }'), []);
});
