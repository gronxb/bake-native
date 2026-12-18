import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, test } from 'vitest';
import {
  appUnits,
  moduleItem,
  parseModuleSpec,
  readModuleMeta,
  readViewSpec,
  webSpec,
} from '../../../packages/codegen/src/index.ts';
import { installBakeTraps, throwIfRead } from '../../../packages/core/src/first-screen.js';
import {
  NativeModuleRegistry,
  checkWebModule,
  hasNative,
  invoke,
  registerWebModule,
} from '../../../packages/core/src/native.js';
import { webSpec as wrapWebSpec } from '../../../packages/core/src/native-args.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const registryDir = join(repo, 'registry/modules');

const moduleSlugs = readdirSync(registryDir)
  .filter((name) => existsSync(join(registryDir, name, 'module.json')))
  .sort();

const modules = moduleSlugs.map((slug) => {
  const dir = join(registryDir, slug);
  const meta = readModuleMeta(dir, slug);
  const item = moduleItem(dir, slug, meta);
  const specFile = item.files.find((f) => f.role === 'spec')!;
  const kind = meta.kind ?? 'module';
  const spec = kind === 'module' ? parseModuleSpec(specFile.content, specFile.path) : null;
  const viewSpec = kind === 'view' ? readViewSpec(specFile.content, specFile.path) : null;
  return { slug, dir, meta, item, specFile, kind, spec, viewSpec };
});

const moduleRecords = modules.filter((m) => m.kind === 'module');
const viewRecords = modules.filter((m) => m.kind === 'view');

/** Compile a generated webSpec(spec) script into a wrapper via packages/core/src/native-args.js. */
function compileWebSpecWrapper(spec: NonNullable<(typeof moduleRecords)[number]['spec']>) {
  const source = webSpec(spec);
  let captured: ((impl: any) => any) | null = null;
  const body = source
    .replace(/^import\s+.*$/gm, '')
    .replace(/\bwebSpec\(/g, '__captureWebSpec(');
  const fn = new Function('__captureWebSpec', body);
  fn((_name: string, members: Record<string, unknown>) => {
    captured = (impl: any) => {
      // wrapWebSpec calls checkWebModule internally; mirror its exact behavior via a local proxy check.
      const prev = new Map<string, unknown>();
      void prev;
      wrapWebSpec(spec.name, members as any);
      return impl;
    };
    wrapWebSpec(spec.name, members as any);
  });
  return captured;
}

describe('registry modules: 25-module metadata, specs, and platform contracts', () => {
  test('all 25 registry modules parse cleanly and match declared kinds', () => {
    assert.equal(modules.length, 25);
    assert.equal(moduleRecords.length, 21);
    assert.equal(viewRecords.length, 4);
    assert.deepEqual(
      viewRecords.map((v) => v.slug),
      ['arrangement-view', 'camera-view', 'enriched-markdown', 'web-view'],
    );
    for (const m of moduleRecords) {
      assert.ok(m.spec, `${m.slug} must parse as a ModuleSpec`);
      assert.ok(m.spec.members.length > 0, `${m.slug} must declare at least one member`);
    }
    for (const v of viewRecords) {
      assert.ok(v.viewSpec, `${v.slug} must parse as a ViewSpec`);
    }
  });

  test('codegen appUnits wires every native platform and detects Android Context constructors', () => {
    for (const target of ['ios', 'mac', 'android', 'windows'] as const) {
      const targetMods = moduleRecords.filter((m) => m.item.platforms.includes(target));
      const units = appUnits(
        target,
        targetMods.map((m) => ({
          name: m.slug,
          module: m.spec!.name,
          locked: true,
          files: m.item.files.map((f) => ({ path: f.path, text: f.content })),
        })),
      );
      assert.equal(units.length, targetMods.length, `appUnits(${target}) count mismatch`);
      if (target === 'android') {
        for (const unit of units) {
          const decl = new RegExp(`\\bclass\\s+${unit.module}Module\\b`);
          const ktFile = unit.files.find((f) => decl.test(f.text));
          assert.ok(ktFile, `${unit.name}: missing Kotlin module class`);
          // Detect any Context parameter anywhere on the primary/explicit constructor so modifiers like
          // `internal constructor(...)` can never silently flip unit.context to false.
          const classHeader = ktFile.text.match(
            new RegExp(`\\bclass\\s+${unit.module}Module[^{]*`),
          )?.[0] ?? '';
          const takesContext = /\([^)]*\bContext\b/.test(classHeader);
          assert.equal(
            unit.context,
            takesContext,
            `${unit.name}: appUnits('android') detected context=${unit.context}, expected ${takesContext} for header: ${classHeader.trim()}`,
          );
        }
      }
    }
  });

  test('intentional unsupported targets stay fail-closed (haptics omits windows)', () => {
    const haptics = moduleRecords.find((m) => m.slug === 'haptics')!;
    assert.deepEqual(haptics.item.platforms, ['web', 'ios', 'android', 'mac']);
    assert.ok(!haptics.item.platforms.includes('windows'), 'haptics must omit windows to fail closed there');
  });

  test('every registry module has unit tests on each platform it implements', () => {
    for (const m of modules) {
      const files = readdirSync(m.dir);
      const hasSwiftImpl = files.some((f) => /\.(ios\.|mac\.)?swift$/.test(f) && !/Tests\.swift$/.test(f));
      const hasKtImpl = files.some((f) => f.endsWith('.kt') && !/Test\.kt$/.test(f));
      const rsFiles = files.filter((f) => f.endsWith('.rs'));

      if (m.kind === 'module' && hasSwiftImpl) {
        assert.ok(
          files.some((f) => /Tests\.swift$/.test(f)),
          `registry/modules/${m.slug}: missing *Tests.swift`,
        );
      }
      if (hasKtImpl) {
        assert.ok(
          files.some((f) => /Test\.kt$/.test(f)),
          `registry/modules/${m.slug}: missing *Test.kt`,
        );
      }
      if (m.kind === 'module' && rsFiles.length > 0) {
        assert.ok(
          rsFiles.some((f) => /#\[cfg\(test\)\]/.test(readFileSync(join(m.dir, f), 'utf8'))),
          `registry/modules/${m.slug}: missing #[cfg(test)] in Rust implementation`,
        );
      }
      assert.ok(
        existsSync(join(here, `${m.slug}.test.ts`)),
        `tests/native-modules/registry-modules/${m.slug}.test.ts is missing`,
      );
    }
  });
});

describe('hasNative() and NativeModuleRegistry fail-closed contract across all 21 non-view modules', () => {
  test('unregistered modules fail closed on web (E_UNAVAILABLE) and native hosts (E_UNKNOWN_MODULE)', async () => {
    // Fresh native.js instance with zero registered web modules and no host module bridge.
    const webMod = await import(
      /* @vite-ignore */ new URL('../../../packages/core/src/native.js?fail-closed-web', import.meta.url).href
    );
    for (const m of moduleRecords) {
      const name = m.spec!.name;
      const firstMember = m.spec!.members[0]!.name;
      assert.equal(webMod.hasNative(name), false, `${name} must not be reported available before registration`);
      assert.equal(webMod.hasNative(`${name}.${firstMember}`), false);
      assert.equal(webMod.NativeModuleRegistry.get(name), null);
      assert.throws(() => webMod.NativeModuleRegistry.getEnforcing(name), { code: 'E_UNAVAILABLE' });
      assert.throws(() => webMod.invoke(name, firstMember), { code: 'E_UNAVAILABLE' });
    }

    // Fresh native.js instance simulating a native host whose installed table omits all registry modules.
    const prevModules = (globalThis as any).__bnModules;
    try {
      (globalThis as any).__bnModules = { Platform: { os: 'ios' } };
      const hostMod = await import(
        /* @vite-ignore */ new URL('../../../packages/core/src/native.js?fail-closed-host', import.meta.url).href
      );
      for (const m of moduleRecords) {
        const name = m.spec!.name;
        const firstMember = m.spec!.members[0]!.name;
        assert.equal(hostMod.hasNative(name), false, `host without ${name} must return false`);
        assert.equal(hostMod.hasNative(`${name}.${firstMember}`), false);
        assert.equal(hostMod.NativeModuleRegistry.get(name), null);
        assert.throws(() => hostMod.NativeModuleRegistry.getEnforcing(name), { code: 'E_UNKNOWN_MODULE' });
        assert.throws(() => hostMod.invoke(name, firstMember), { code: 'E_UNKNOWN_MODULE' });
      }
      assert.equal(hostMod.hasNative('Platform'), true);
      assert.equal(hostMod.hasNative('Platform.os'), true);
      assert.equal(hostMod.hasNative('Platform.nonExistent'), false);
    } finally {
      if (prevModules === undefined) delete (globalThis as any).__bnModules;
      else (globalThis as any).__bnModules = prevModules;
    }
  });

  test('during first-screen baking, hasNative() returns false and traps the read for every module', async () => {
    await import('../../../packages/core/src/bake-prelude.js');
    const bakeMod = await import(
      /* @vite-ignore */ new URL('../../../packages/core/src/native.js?fail-closed-bake', import.meta.url).href
    );
    for (const m of moduleRecords) {
      const name = m.spec!.name;
      (globalThis as any).__bakeBaking = true;
      const restore = installBakeTraps();
      try {
        assert.equal(bakeMod.hasNative(name), false);
      } finally {
        restore();
        delete (globalThis as any).__bakeBaking;
      }
      assert.throws(throwIfRead, (err: any) =>
        err.reads?.some((r: any) => r.what === `hasNative('${name}')`),
      );
    }
  });

  test('every non-view module .web.ts registers every spec member and rejects invalid calls via webSpec', async () => {
    for (const m of moduleRecords) {
      const spec = m.spec!;
      const webFile = m.item.files.find((f) => /\.web\.ts$/.test(f.path));
      assert.ok(webFile, `${m.slug} must have a .web.ts implementation`);

      // Import the real web module so its top-level registerWebModule(...) executes.
      await import(/* @vite-ignore */ pathToFileURL(join(m.dir, webFile.path)).href);
      // Install the real generated webSpec argument validator.
      compileWebSpecWrapper(spec);

      assert.equal(hasNative(spec.name), true, `${spec.name} should be available after importing ${webFile.path}`);
      const proxy = NativeModuleRegistry.getEnforcing<Record<string, any>>(spec.name);

      // Every declared member must exist; unknown and Object.prototype keys must stay absent.
      for (const member of spec.members) {
        assert.equal(
          hasNative(`${spec.name}.${member.name}`),
          true,
          `${spec.name}.${member.name} declared in ${m.specFile.path} is missing in ${webFile.path}`,
        );
      }
      for (const bad of ['__nonExistentMember__', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
        assert.equal(
          hasNative(`${spec.name}.${bad}`),
          false,
          `${spec.name}.${bad} must not leak through hasNative()`,
        );
        assert.throws(() => proxy[bad], { code: 'E_UNKNOWN_FUNCTION' });
      }

      // Spec-level arity and event-listener fail-closed checks via generated webSpec.
      for (const member of spec.members) {
        if (member.kind === 'constant') continue;
        if (member.kind === 'event') {
          assert.throws(() => proxy[member.name]('not-a-function'), { code: 'E_ARGUMENT' });
          continue;
        }
        const tooMany = new Array(member.params.length + 2).fill('extra');
        if (member.kind === 'asyncFunction') {
          await assert.rejects(
            async () => await proxy[member.name](...tooMany),
            (err: any) => err?.code === 'E_ARGUMENT',
            `${spec.name}.${member.name} must reject excess arguments with E_ARGUMENT`,
          );
        } else {
          assert.throws(
            () => proxy[member.name](...tooMany),
            (err: any) => err?.code === 'E_ARGUMENT',
            `${spec.name}.${member.name} must throw E_ARGUMENT on excess arguments`,
          );
        }
      }
    }
    // Keep unused imports referenced if bundler tree-shakes.
    assert.equal(typeof registerWebModule, 'function');
    assert.equal(typeof checkWebModule, 'function');
    assert.equal(typeof invoke, 'function');
  });
});
