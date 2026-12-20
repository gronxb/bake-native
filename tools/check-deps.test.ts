// node --test tools/check-deps.test.ts
// The package dependency rules (tools/check-deps.ts): fixtures that break each rule are caught,
// with the reason and the fix, and the repository's own packages pass.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { checkManifest, checkTestingPackage, workspaceDirs, checkDirs } from './check-deps.ts';

const script = fileURLToPath(new URL('./check-deps.ts', import.meta.url));
const ok = {
  name: '@bake-native/octane',
  peerDependencies: { octane: 'catalog:octane' },
  devDependencies: { vite: '8.3.8', '@e2e-dev/core': '0.24.0' },
};
const rules = (pkg) => checkManifest(pkg).map((i) => i.rule);

test('a package that follows the rules passes', () => {
  assert.deepEqual(checkManifest(ok), []);
  assert.deepEqual(
    checkManifest({
      name: '@bake-native/testing',
      dependencies: { '@e2e-dev/core': '^0.24.0' },
      peerDependencies: { '@bake-native/core': '0.0.1' },
    }),
    [],
  );
  assert.deepEqual(
    checkManifest({ name: 'app', private: true, dependencies: { vite: '8', e2e: '1', octane: '0.27.1' } }),
    [],
  );
});

test('test tools are not dependencies or peers outside @bake-native/testing', () => {
  assert.deepEqual(rules({ ...ok, peerDependencies: { ...ok.peerDependencies, '@e2e-dev/core': '>=0.24.0' } }), [
    'test-tool',
  ]);
  assert.deepEqual(rules({ ...ok, dependencies: { playwright: '1' } }), ['test-tool']);
  assert.deepEqual(rules({ name: 'other', optionalDependencies: { vitest: '3' } }), ['test-tool']);
  const [issue] = checkManifest({ ...ok, dependencies: { e2e: '0.24.0' } });
  assert.match(issue.message, /@bake-native\/testing/);
});

test('only @bake-native/bundler-vite may ship Vite as a dependency', () => {
  assert.deepEqual(rules({ ...ok, peerDependencies: { ...ok.peerDependencies, vite: '^8.3.8' } }), ['bundler']);
  assert.deepEqual(rules({ ...ok, dependencies: { rollup: '4', '@vitejs/plugin-react': '5' } }), [
    'bundler',
    'bundler',
  ]);
  assert.deepEqual(rules({ name: '@bake-native/testing', dependencies: { esbuild: '0.28' } }), ['bundler']);
  assert.match(checkManifest({ ...ok, dependencies: { vite: '8' } })[0].message, /Only @bake-native\/bundler-vite ships Vite/);
  assert.deepEqual(rules({ name: '@bake-native/bundler-vite', dependencies: { vite: 'catalog:devtools' } }), []);
  assert.deepEqual(rules({ name: '@bake-native/bundler-vite', peerDependencies: { vite: '8' } }), [
    'bundler',
    'bundled-deps',
  ]);
});

test('octane is a required peer', () => {
  assert.deepEqual(rules({ name: '@bake-native/octane' }), ['octane-peer']);
  assert.deepEqual(rules({ ...ok, peerDependenciesMeta: { octane: { optional: true } } }), ['octane-peer']);
  assert.deepEqual(rules({ ...ok, dependencies: { octane: '0.27.1' } }), ['octane-peer']);
  assert.deepEqual(rules({ name: 'other', dependencies: { octane: '0.27.1' } }), ['octane-peer']);
});

test('shared features stay usable without a renderer and each binding requires just its own framework', () => {
  const shared = { name: '@bake-native/screens', exports: { '.': './index.js', './spec': './spec.ts' } };
  assert.deepEqual(rules(shared), []);
  for (const renderer of ['react', 'octane']) {
    assert.deepEqual(rules({ ...shared, exports: { [`./${renderer}`]: './index.js' } }), ['renderer-subpath']);
    assert.deepEqual(rules({ ...shared, peerDependencies: { [renderer]: '*' } }), ['framework-neutral']);
    assert.deepEqual(rules({ ...shared, dependencies: { [`@bake-native/${renderer}-router`]: '*' } }), [
      'framework-neutral',
    ]);
  }
  const binding = {
    name: '@bake-native/react-router',
    peerDependencies: { react: '^19', '@bake-native/react': '*', '@bake-native/screens': '*' },
  };
  assert.deepEqual(rules(binding), []);
  assert.deepEqual(rules({ ...binding, peerDependenciesMeta: { react: { optional: true } } }), ['react-peer']);
  assert.deepEqual(rules({ ...binding, optionalDependencies: { '@bake-native/octane': '*' } }), ['framework-neutral']);

  // Renderer-bound testing packages (`@bake-native/testing-<renderer>`) follow the same rule.
  assert.deepEqual(
    rules({
      name: '@bake-native/testing-react',
      peerDependencies: { '@bake-native/core': '*', '@bake-native/react': '*', react: '^19' },
    }),
    [],
  );
  assert.deepEqual(
    rules({
      name: '@bake-native/testing-octane',
      peerDependencies: { '@bake-native/core': '*', '@bake-native/octane': '*', octane: 'catalog:octane' },
    }),
    [],
  );
  assert.deepEqual(
    rules({
      name: '@bake-native/testing-octane',
      peerDependencies: { '@bake-native/react': '*', octane: 'catalog:octane' },
    }),
    ['framework-neutral'],
  );

  // Never expose a "test" subpath on any published package.
  for (const subpath of ['./test', './testing', './test-utils', './internal/test']) {
    assert.deepEqual(
      rules({ name: '@bake-native/react', peerDependencies: { react: '^19' }, exports: { '.': './index.js', [subpath]: './test.js' } }),
      ['test-subpath'],
      subpath,
    );
  }
});

test('screens works without a router and router bindings share the app’s screens instance', () => {
  const screens = '@bake-native/screens';
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(rules({ name: screens, [field]: { '@bake-native/router-core': '*' } }), ['screens-router']);
  }
  for (const renderer of ['react', 'octane']) {
    const name = `@bake-native/${renderer}-router`;
    const peers = { [renderer]: renderer === 'octane' ? 'catalog:octane' : '^19' };
    const binding = { name, peerDependencies: { ...peers, [screens]: '*' } };
    assert.deepEqual(rules(binding), []);
    assert.deepEqual(rules({ name, peerDependencies: peers }), ['screens-peer']);
    assert.deepEqual(rules({ ...binding, peerDependenciesMeta: { [screens]: { optional: true } } }), ['screens-peer']);
    assert.deepEqual(rules({ ...binding, dependencies: { [screens]: '*' } }), ['screens-peer']);
  }
});

test('installing core never selects a renderer or its runtime', () => {
  const core = { name: '@bake-native/core' };
  assert.deepEqual(rules({ ...core, devDependencies: { octane: 'catalog:octane', react: '19' } }), []);
  for (const dep of [
    'react',
    'react-dom',
    'react-reconciler',
    'octane',
    '@octanejs/app-core',
    '@bake-native/octane',
    '@bake-native/react',
  ]) {
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      assert.ok(
        rules({ ...core, [field]: { ...core[field], [dep]: '*' } }).includes('framework-neutral'),
        `${field}.${dep}`,
      );
    }
  }
});

test('cli bundles CLI-only code and core has zero runtime dependencies', () => {
  const core = { name: '@bake-native/core' };
  assert.deepEqual(rules(core), []);
  const [extraCore] = checkManifest({ ...core, dependencies: { '@tsrx/oxc': '0.24.0' } });
  assert.equal(extraCore.rule, 'bundled-deps');
  const [coreBin] = checkManifest({ ...core, bin: { bake: './dist/bake.js' } });
  assert.equal(coreBin.rule, 'core-no-bin');
  const [coreSubpath] = checkManifest({ ...core, exports: { '.': './index.js', './rn-apis': './rn-apis.js' } });
  assert.equal(coreSubpath.rule, 'core-exports');
  assert.match(coreSubpath.message, /\.\/rn-apis/);
  assert.deepEqual(
    rules({
      ...core,
      exports: {
        '.': './index.js',
        './host': './host.js',
        './host-runtime': './host-runtime.js',
        './ui.css': './ui/ui.css',
        './native-globals': { types: './native-globals.d.ts' },
        './tsconfig.native.json': './tsconfig.native.json',
        './package.json': './package.json',
      },
    }),
    [],
  );
  const cli = {
    name: 'bake-native',
    dependencies: {
      '@bake-native/bundler-vite': 'workspace:*',
      '@bake-native/codegen': 'workspace:*',
      '@bake-native/compiler': 'workspace:*',
      '@bake-native/core': 'workspace:*',
      '@bake-native/debugger-frontend': 'workspace:*',
    },
  };
  assert.deepEqual(rules({ ...cli, peerDependencies: { vite: '8' } }), ['bundler']);
  assert.deepEqual(rules({ ...cli, dependencies: { ...cli.dependencies, vite: 'catalog:devtools' } }), [
    'bundler',
    'bundled-deps',
  ]);
  assert.deepEqual(rules(cli), []);
  const [extra] = checkManifest({ ...cli, dependencies: { ...cli.dependencies, picocolors: '1' } });
  assert.equal(extra.rule, 'bundled-deps');
  assert.match(extra.message, /devDependencies/);
  const missing = checkManifest({ name: 'bake-native', dependencies: { '@bake-native/core': 'workspace:*' } });
  assert.ok(missing.every((m) => m.rule === 'bundled-deps'));
  assert.ok(missing.some((m) => m.message.includes('@bake-native/bundler-vite')));
  assert.ok(missing.some((m) => m.message.includes('@bake-native/codegen')));
  assert.ok(missing.some((m) => m.message.includes('@bake-native/compiler')));
  assert.ok(missing.some((m) => m.message.includes('@bake-native/debugger-frontend')));
  assert.deepEqual(
    rules({
      name: '@bake-native/compiler',
      dependencies: {
        '@bake-native/core': 'workspace:*',
        '@tsrx/oxc': '0.24.0',
        'magic-string': '0.30.21',
        'postcss-selector-parser': '7.2.1',
      },
    }),
    [],
  );
  const missingCompiler = checkManifest({
    name: '@bake-native/compiler',
    dependencies: { '@bake-native/core': 'workspace:*' },
  });
  assert.ok(missingCompiler.every((m) => m.rule === 'bundled-deps'));
  assert.ok(missingCompiler.some((m) => m.message.includes('@tsrx/oxc')));
  assert.ok(missingCompiler.some((m) => m.message.includes('magic-string')));
  // @bake-native/bundler-vite ships only Vite as its runtime dependency.
  assert.deepEqual(rules({ name: '@bake-native/bundler-vite', dependencies: { vite: 'catalog:devtools' } }), []);
  assert.deepEqual(rules({ name: '@bake-native/bundler-vite' }), ['bundled-deps']);
  assert.deepEqual(
    rules({ name: '@bake-native/bundler-vite', dependencies: { vite: 'catalog:devtools', tar: '1' } }),
    ['bundled-deps'],
  );
  // @bake-native/debugger-frontend and @bake-native/plugin-rozenite keep zero runtime dependencies.
  assert.deepEqual(rules({ name: '@bake-native/debugger-frontend' }), []);
  assert.deepEqual(rules({ name: '@bake-native/debugger-frontend', dependencies: { tar: '1' } }), ['bundled-deps']);
  assert.deepEqual(rules({ name: '@bake-native/plugin-rozenite' }), []);
  assert.deepEqual(rules({ name: '@bake-native/plugin-rozenite', dependencies: { tar: '1' } }), ['bundled-deps']);
  assert.deepEqual(
    rules({
      name: '@bake-native/codegen',
      dependencies: { '@bake-native/compiler': 'workspace:*', '@bake-native/core': 'workspace:*' },
    }),
    [],
  );
  assert.deepEqual(rules({ name: '@bake-native/codegen' }), ['bundled-deps', 'bundled-deps']);
  assert.deepEqual(
    rules({
      name: '@bake-native/codegen',
      dependencies: { '@bake-native/compiler': 'workspace:*', '@bake-native/core': 'workspace:*', tar: '1' },
    }),
    ['bundled-deps'],
  );
  // Adapters are not limited: React needs its reconciler at run time.
  assert.deepEqual(
    rules({
      name: '@bake-native/react',
      dependencies: { 'react-reconciler': '0.34.0' },
      peerDependencies: { react: '^19' },
    }),
    [],
  );
});

test('@bake-native/testing is private', () => {
  assert.deepEqual(checkTestingPackage({ name: '@bake-native/testing', private: true }), []);
  assert.equal(checkTestingPackage({ name: '@bake-native/testing' })[0].rule, 'testing-private');
  assert.deepEqual(checkTestingPackage({ name: 'other' }), []);
});

test('adapters share the app framework and Octane follows the tested catalog version', () => {
  const adapter = { name: '@bake-native/react', peerDependencies: { react: '^19.2' } };
  assert.deepEqual(rules(adapter), []);
  assert.deepEqual(rules({ ...adapter, peerDependencies: {} }), ['react-peer']);
  assert.deepEqual(rules({ ...adapter, peerDependenciesMeta: { react: { optional: true } } }), ['react-peer']);
  assert.deepEqual(rules({ ...adapter, dependencies: { react: '19' } }), ['react-peer']);
  assert.deepEqual(rules({ ...ok, peerDependencies: { octane: '*' } }), ['octane-version']);
});

test('the CLI fails on a violating fixture package and names the reason', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-check-deps-'));
  const bad = join(dir, 'bad');
  mkdirSync(bad);
  writeFileSync(
    join(bad, 'package.json'),
    JSON.stringify({
      name: '@bake-native/octane',
      peerDependencies: { '@e2e-dev/core': '>=0.24.0', octane: 'catalog:octane', vite: '^8.3.8' },
      peerDependenciesMeta: { octane: { optional: true } },
    }),
  );
  const r = spawnSync(process.execPath, [script, bad], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\[test-tool\].*@e2e-dev\/core/);
  assert.match(r.stderr, /\[bundler\].*vite/);
  assert.match(r.stderr, /\[octane-peer\].*optional/);
  assert.match(r.stderr, /3 package dependency rule violation/);
});

test('the repository packages follow the rules', () => {
  const dirs = workspaceDirs();
  for (const pkg of [
    '@bake-native/bundler-vite',
    '@bake-native/compiler',
    '@bake-native/codegen',
    '@bake-native/core',
    'bake-native',
    '@bake-native/octane',
    '@bake-native/react',
    '@bake-native/testing',
    '@bake-native/screens',
    '@bake-native/router-core',
    '@bake-native/react-router',
    '@bake-native/octane-router',
  ]) {
    assert.ok(
      dirs.some((dir) => JSON.parse(readFileSync(join(dir, 'package.json')) as any).name === pkg),
      pkg,
    );
  }
  assert.deepEqual(checkDirs(dirs), []);
  execFileSync(process.execPath, [script], { stdio: 'pipe' });
});
