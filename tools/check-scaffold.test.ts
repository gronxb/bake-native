import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import {
  parseScaffoldArgs,
  rewriteScaffoldPackageJson,
  runScaffoldCases,
  scaffoldMatrix,
  verifyScaffoldFiles,
} from './check-scaffold.ts';

test('scaffoldMatrix covers blank, router, and shadcn for both react and octane', () => {
  const ids = scaffoldMatrix().map((c) => c.id);
  assert.deepEqual(ids, [
    'react-blank',
    'react-router',
    'react-shadcn',
    'octane-blank',
    'octane-router',
    'octane-shadcn',
  ]);
});

test('parseScaffoldArgs handles --only and --keep flags', () => {
  assert.deepEqual(parseScaffoldArgs([]), { only: null, keep: false });
  assert.deepEqual(parseScaffoldArgs(['--only', 'react-router,react-blank', '--keep']), {
    only: ['react-router', 'react-blank'],
    keep: true,
  });
  assert.deepEqual(parseScaffoldArgs(['--only=octane-shadcn']), {
    only: ['octane-shadcn'],
    keep: false,
  });
  assert.throws(() => parseScaffoldArgs(['--bogus']), /Unknown option/);
});

test('rewriteScaffoldPackageJson rewrites workspace packages and adds transitive overrides', () => {
  const pkg = {
    name: 'sample',
    dependencies: {
      '@bake-native/core': '0.7.1',
      '@bake-native/react': '0.7.1',
      '@bake-native/react-router': '0.2.4',
      react: '^19.1.0',
    },
    devDependencies: {
      'bake-native': '0.7.1',
      typescript: '^5.8.0',
    },
  };
  const tarballs = {
    '@bake-native/core': '/tmp/core.tgz',
    '@bake-native/react': '/tmp/react.tgz',
    '@bake-native/react-router': '/tmp/react-router.tgz',
    '@bake-native/router-core': '/tmp/router-core.tgz',
    'bake-native': '/tmp/cli.tgz',
    'create-bake-app': '/tmp/create.tgz',
  };
  const out = rewriteScaffoldPackageJson(pkg, tarballs);
  assert.equal(out.dependencies['@bake-native/core'], 'file:/tmp/core.tgz');
  assert.equal(out.dependencies['@bake-native/react-router'], 'file:/tmp/react-router.tgz');
  assert.equal(out.dependencies.react, '^19.1.0');
  assert.equal(out.devDependencies['bake-native'], 'file:/tmp/cli.tgz');
  assert.equal(out.devDependencies.typescript, '^5.8.0');
  assert.equal(out.overrides['@bake-native/router-core'], 'file:/tmp/router-core.tgz');
  assert.equal(out.overrides['create-bake-app'], undefined);
});

test('verifyScaffoldFiles flags missing navbar hide, leaked placeholders, and missing edge-to-edge', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-scaffold-unit-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'ios/App'), { recursive: true });
  mkdirSync(join(dir, 'android/app/src/main/kotlin'), { recursive: true });

  writeFileSync(join(dir, 'package.json'), '{"name":"ok"}');
  writeFileSync(join(dir, 'bake.config.ts'), 'export default { name: "__LEAKED_TOKEN__" };');
  writeFileSync(join(dir, 'ios/App/App.swift'), 'func f() { registerBakeViews() }');
  writeFileSync(join(dir, 'android/app/src/main/kotlin/MainActivity.kt'), 'fun f() { registerBakeViews() }');

  const routerCase = scaffoldMatrix().find((c) => c.id === 'react-router')!;
  const problems = verifyScaffoldFiles(dir, routerCase);
  assert.ok(problems.some((p) => p.includes('__LEAKED_TOKEN__')));
  assert.ok(problems.some((p) => p.includes('isNavigationBarHidden')));
  assert.ok(problems.some((p) => p.includes('rootView.ignoresSafeArea = true')));
  assert.ok(problems.some((p) => p.includes('MainActivity.kt expected ignoresSafeArea = true')));

  // Fix every issue and confirm clean pass
  writeFileSync(join(dir, 'bake.config.ts'), 'export default { name: "ok" };');
  writeFileSync(
    join(dir, 'ios/App/App.swift'),
    'rootView.ignoresSafeArea = true\nregisterBakeViews()\nnav.isNavigationBarHidden = true\n',
  );
  writeFileSync(
    join(dir, 'android/app/src/main/kotlin/MainActivity.kt'),
    'ignoresSafeArea = true\nregisterBakeViews()\n',
  );
  assert.deepEqual(verifyScaffoldFiles(dir, routerCase), []);
});

test('scaffold pairs overlap with isolated HMR state and drain a failed pair before cleanup', async () => {
  const workRoot = mkdtempSync(join(tmpdir(), 'scaffold-pairs-'));
  onTestFinished(() => rmSync(workRoot, { recursive: true, force: true }));
  const worker = join(workRoot, 'case.mjs');
  writeFileSync(worker, `
    import { existsSync, readFileSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { setTimeout as delay } from 'node:timers/promises';
    const { entry, workRoot } = JSON.parse(process.argv[3]);
    const mark = (name) => join(workRoot, name);
    process.env.NODE_ENV = entry.id;
    const state = join(process.env.TMPDIR, 'hmr');
    writeFileSync(state, process.env.NODE_ENV);
    writeFileSync(mark(entry.id), String(process.pid));
    const peer = entry.id === 'react-blank' ? 'react-router' : 'react-blank';
    for (let i = 0; i < 100 && !existsSync(mark(peer)); i++) await delay(10);
    if (!existsSync(mark(peer))) throw Error('missing concurrent peer');
    if (readFileSync(state, 'utf8') !== entry.id) throw Error('shared HMR state');
    if (entry.id === 'react-blank') throw Error('standalone bake dev HMR failed');
    await delay(80);
    writeFileSync(mark('finished'), readFileSync(state));
  `);
  const env = process.env.NODE_ENV;
  await assert.rejects(
    runScaffoldCases(scaffoldMatrix(), { workRoot, createBin: '', tarballs: {} }, worker),
    /react-blank.*standalone bake dev HMR/s,
  );
  assert.equal(process.env.NODE_ENV, env);
  assert.equal(readFileSync(join(workRoot, 'finished'), 'utf8'), 'react-router');
  assert.ok(!existsSync(join(workRoot, 'react-shadcn')));
  for (const id of ['react-blank', 'react-router']) {
    const pid = Number(readFileSync(join(workRoot, id), 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  }
});
