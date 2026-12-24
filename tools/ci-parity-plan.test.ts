// Unit tests and workflow contract verification for `tools/ci-parity-plan.ts` and
// `.github/workflows/parity.yml`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';
import { bundledApps } from './example-apps.ts';
import { catalogShard, needsCatalogBundles } from './check-plan.ts';
import {
  allowedCacheRefs,
  classifyParityPath,
  computeHermesCacheKey,
  computeHermesPluginHash,
  decideParityJobs,
  detectPrChangedFiles,
  extractHermesPinnedSha,
  hasAccessibleHermesCache,
  lookupHermesCache,
} from './ci-parity-plan.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('JS/web/docs-only pull requests skip hermes, signal-engine-and-rust, and apple-host', () => {
  const skippedPaths = [
    'tests/e2e/parity5/web.ts',
    'docs/content/docs/guides/writing-apps.mdx',
    'docs/content/docs/index.mdx',
    'packages/cli/cli/migrate-primitives.ts',
    'packages/cli/src/build-web.ts',
    'packages/cli/src/web-favicon.ts',
    'packages/cli/src/migrate-defaults.ts',
    'packages/cli/src/migrate-primitives.ts',
    'packages/cli/src/terminal.ts',
    'packages/react/src/ui/elements.js',
    'packages/react/src/ui/swift-ui/index.js',
    'packages/core/README.md',
    'native/rust/README.md',
    'native/android/bakenative/Foo.kt',
    'native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt',
    'examples/shadcn/src/App.tsrx',
    'examples/app/src/App.tsrx',
    'tests/e2e/scenarios/router/basic.e2e.ts',
    '.changeset/example.md',
    'registry/modules/share/Share.kt',
    'tools/doc-page.ts',
    'tools/check-repo-rules.ts',
    'tools/build-android-aar/build.ts',
    'tools/release/publish.ts',
    'tools/ci-parity-plan.test.ts',
    'README.md',
  ];

  for (const path of skippedPaths) {
    const decision = decideParityJobs({
      eventName: 'pull_request',
      changedFiles: [path],
      hermesCacheHit: false,
    });
    assert.equal(decision.signalEngineAndRust, false, `${path} must skip signal-engine-and-rust`);
    assert.equal(decision.appleHost, false, `${path} must skip apple-host`);
    assert.equal(decision.needsHermes, false, `${path} must not need hermes`);
    assert.equal(decision.hermes, false, `${path} must skip hermes`);
  }

  // Combined JS/web/docs PR skips all three macOS jobs even on a cold cache.
  const combined = decideParityJobs({
    eventName: 'pull_request',
    changedFiles: [
      'tests/e2e/parity5/web.ts',
      'docs/content/docs/index.mdx',
      'packages/cli/src/build-web.ts',
      'packages/react/src/ui/elements.js',
    ],
    hermesCacheHit: false,
  });
  assert.deepEqual(
    {
      hermes: combined.hermes,
      signalEngineAndRust: combined.signalEngineAndRust,
      appleHost: combined.appleHost,
    },
    { hermes: false, signalEngineAndRust: false, appleHost: false },
  );
});

test('a one-line Rust core change runs signal-engine-and-rust and apple-host (and hermes only on cache miss)', () => {
  const cold = decideParityJobs({
    eventName: 'pull_request',
    changedFiles: ['native/rust/crates/bake-core/src/lib.rs'],
    hermesCacheHit: false,
  });
  assert.equal(cold.signalEngineAndRust, true);
  assert.equal(cold.appleHost, true);
  assert.equal(cold.needsHermes, true);
  assert.equal(cold.hermes, true);

  const warm = decideParityJobs({
    eventName: 'pull_request',
    changedFiles: ['native/rust/crates/bake-core/src/lib.rs'],
    hermesCacheHit: true,
  });
  assert.equal(warm.signalEngineAndRust, true);
  assert.equal(warm.appleHost, true);
  assert.equal(warm.needsHermes, true);
  assert.equal(warm.hermes, false);
});

test('a packages/core/** change runs signal-engine-and-rust and apple-host (and hermes on cache miss)', () => {
  for (const path of [
    'packages/core/src/web-socket.js',
    'packages/core/src/controls.css',
    'packages/core/compat.json',
  ]) {
    const cold = decideParityJobs({
      eventName: 'pull_request',
      changedFiles: [path],
      hermesCacheHit: false,
    });
    assert.equal(cold.signalEngineAndRust, true, path);
    assert.equal(cold.appleHost, true, path);
    assert.equal(cold.hermes, true, path);

    const warm = decideParityJobs({
      eventName: 'pull_request',
      changedFiles: [path],
      hermesCacheHit: true,
    });
    assert.equal(warm.signalEngineAndRust, true, path);
    assert.equal(warm.appleHost, true, path);
    assert.equal(warm.hermes, false, path);
  }
});

test('a parity workflow or shared toolchain change runs all macOS jobs', () => {
  for (const path of [
    '.github/workflows/parity.yml',
    '.github/actions/node-and-pnpm/action.yml',
    'tools/ci-parity-plan.ts',
    'tools/ci-main-plan.ts',
    'tools/check.ts',
    'tools/build-hermes/Plugins/BuildHermes/plugin.swift',
    'package.json',
    'pnpm-lock.yaml',
    '.cargo/config.toml',
    'vendor/hermes/CMakeLists.txt',
    'native/jsi/bake_jsi.cpp',
    'native/hermes/BakeNativeHermes/include/bakenative_native_modules.h',
    'tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf',
  ]) {
    const d = decideParityJobs({
      eventName: 'pull_request',
      changedFiles: [path],
      hermesCacheHit: false,
    });
    assert.equal(d.signalEngineAndRust, true, path);
    assert.equal(d.appleHost, true, path);
    assert.equal(d.hermes, true, path);
  }
});

test('job-scoped native changes only schedule the macOS job that tests them', () => {
  // Apple-only changes run apple-host without queuing signal-engine-and-rust.
  for (const path of [
    'native/uikit/Sources/BakeNativeRootView.swift',
    'native/uikit-tests/BakeUIKitTests.swift',
    'native/rust/apple/Sources/BakeTextCoreText/BakeTextCoreText.swift',
    'Package.swift',
    'tools/build-rust-apple.sh',
    'tools/apple-boot-sim.ts',
    'tools/apple-host-tests.ts',
    'packages/cli/src/xcframework.ts',
    'packages/cli/test/xcframework.test.ts',
  ]) {
    const d = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: true });
    assert.equal(d.appleHost, true, `${path} should run apple-host`);
    assert.equal(d.signalEngineAndRust, false, `${path} should skip signal-engine-and-rust`);
    assert.equal(d.hermes, false, `${path} should skip hermes on warm cache`);
  }

  // Signal-engine/Rust-only changes run signal-engine-and-rust without queuing apple-host.
  for (const path of [
    'native/rust/crates/bake-host-gpui/src/lib.rs',
    'native/rust/crates/bake-host-android/src/lib.rs',
    'native/rust/crates/bake-wasm/src/lib.rs',
    'native/native-public-api.txt',
    'tools/conformance/run-hermes.ts',
    'tests/conformance/xfail.json',
    'tests/fail-closed/css/unsupported.css',
    'packages/compiler/src/index.ts',
    'packages/codegen/src/index.ts',
    'packages/octane/src/renderer.js',
    'packages/react/src/primitives.css',
    'packages/react/src/native-reconciler.js',
    'packages/react/src/native-host.test.ts',
    'packages/react/src/renderer.node.js',
    'packages/react/src/renderer.js',
    'packages/cli/src/native-chunks.ts',
    'packages/cli/test/first-screen-bake.test.ts',
    'examples/codex-relay/src/App.tsx',
    'examples/react-shadcn-base/src/App.tsx',
    'examples/rn-migration/src/App.tsx',
    'docs/scripts/build-studio-wasm.ts',
  ]) {
    const d = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: true });
    assert.equal(d.signalEngineAndRust, true, `${path} should run signal-engine-and-rust`);
    assert.equal(d.appleHost, false, `${path} should skip apple-host`);
    assert.equal(d.hermes, false, `${path} should skip hermes on warm cache`);
  }
});

test('only a push that a merge train tested skips the macOS jobs', () => {
  const input = { changedFiles: null, hermesCacheHit: true, testedInTrain: 'passed in train #7' };
  const push = decideParityJobs({ eventName: 'push', ...input });
  assert.deepEqual([push.signalEngineAndRust, push.appleHost, push.hermes], [false, false, false]);
  for (const eventName of ['schedule', 'workflow_dispatch', 'pull_request']) {
    const other = decideParityJobs({ eventName, ...input });
    assert.deepEqual([other.signalEngineAndRust, other.appleHost], [true, true], eventName);
  }
});

test('push to main, schedule and workflow_dispatch run all macOS test jobs regardless of changed files', () => {
  for (const eventName of ['push', 'schedule', 'workflow_dispatch']) {
    const cold = decideParityJobs({
      eventName,
      changedFiles: ['docs/content/docs/index.mdx'],
      hermesCacheHit: false,
    });
    assert.equal(cold.signalEngineAndRust, true, `${eventName} cold: signal-engine-and-rust`);
    assert.equal(cold.appleHost, true, `${eventName} cold: apple-host`);
    assert.equal(cold.hermes, true, `${eventName} cold: hermes`);

    const warm = decideParityJobs({
      eventName,
      changedFiles: ['docs/content/docs/index.mdx'],
      hermesCacheHit: true,
    });
    assert.equal(warm.signalEngineAndRust, true, `${eventName} warm: signal-engine-and-rust`);
    assert.equal(warm.appleHost, true, `${eventName} warm: apple-host`);
    assert.equal(warm.hermes, false, `${eventName} warm: hermes skipped on cache hit`);
  }
});

test('fail-closed catch-alls: unknown native/** runs both macOS jobs; unknown packages/** and tools/** run signal-engine-and-rust', () => {
  // Unknown paths under native/** (not native/android/**) run BOTH signal-engine-and-rust and apple-host.
  for (const path of ['native/new-dir/foo.rs', 'native/new-crate/foo.rs', 'native/new-dir/foo.c']) {
    const cold = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: false });
    assert.equal(cold.signalEngineAndRust, true, `${path} must fail closed and run signal-engine-and-rust`);
    assert.equal(cold.appleHost, true, `${path} must fail closed and run apple-host`);
    assert.equal(cold.needsHermes, true, `${path} must need hermes`);
    assert.equal(cold.hermes, true, `${path} must run hermes on cache miss`);

    const warm = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: true });
    assert.equal(warm.signalEngineAndRust, true, `${path} warm: signal-engine-and-rust`);
    assert.equal(warm.appleHost, true, `${path} warm: apple-host`);
    assert.equal(warm.hermes, false, `${path} warm: skip hermes on cache hit`);
  }

  // Unknown paths under packages/** and tools/** run signal-engine-and-rust (and skip apple-host).
  for (const path of [
    'packages/cli/src/new-native-helper.ts',
    'packages/new-pkg/src/index.ts',
    'tools/new-check.ts',
    'tools/new-tool.ts',
  ]) {
    const cold = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: false });
    assert.equal(cold.signalEngineAndRust, true, `${path} must fail closed and run signal-engine-and-rust`);
    assert.equal(cold.appleHost, false, `${path} should skip apple-host`);
    assert.equal(cold.needsHermes, true, `${path} must need hermes`);
    assert.equal(cold.hermes, true, `${path} must run hermes on cache miss`);

    const warm = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: true });
    assert.equal(warm.signalEngineAndRust, true, `${path} warm: signal-engine-and-rust`);
    assert.equal(warm.appleHost, false, `${path} warm: apple-host`);
    assert.equal(warm.hermes, false, `${path} warm: skip hermes on cache hit`);
  }

  // Explicit safe-to-skip paths still skip both macOS jobs.
  for (const path of [
    'native/android/bakenative/Foo.kt',
    'packages/cli/cli/migrate-primitives.ts',
    'packages/cli/src/migrate-defaults.ts',
    'tests/e2e/parity5/web.ts',
    'docs/content/docs/index.mdx',
    'examples/shadcn/src/App.tsrx',
    '.changeset/new-change.md',
    'registry/modules/clipboard/Clipboard.kt',
  ]) {
    const d = decideParityJobs({ eventName: 'pull_request', changedFiles: [path], hermesCacheHit: false });
    assert.equal(d.signalEngineAndRust, false, `${path} must skip signal-engine-and-rust`);
    assert.equal(d.appleHost, false, `${path} must skip apple-host`);
    assert.equal(d.hermes, false, `${path} must skip hermes`);
  }
});

test('pull_request fails safe when changedFiles is null or empty', () => {
  for (const changedFiles of [null, []] as const) {
    const d = decideParityJobs({ eventName: 'pull_request', changedFiles, hermesCacheHit: false });
    assert.equal(d.signalEngineAndRust, true);
    assert.equal(d.appleHost, true);
    assert.equal(d.hermes, true);
  }
});

test('Windows backslash paths normalize identically', () => {
  assert.equal(classifyParityPath('native\\rust\\crates\\bake-core\\src\\lib.rs').signalEngineAndRust, true);
  assert.equal(classifyParityPath('native\\rust\\crates\\bake-core\\src\\lib.rs').appleHost, true);
  assert.equal(classifyParityPath('docs\\content\\docs\\index.mdx').signalEngineAndRust, false);
});

test('Hermes cache key matches the pinned plugin SHA and macOS ARM64 format', () => {
  const pluginSwift = readFileSync(join(repoRoot, 'tools/build-hermes/Plugins/BuildHermes/plugin.swift'), 'utf8');
  const sha = extractHermesPinnedSha(pluginSwift);
  assert.match(sha, /^[0-9a-f]{40}$/);
  const pluginHash = computeHermesPluginHash(repoRoot);
  assert.match(pluginHash, /^[0-9a-f]{64}$/);
  const key = computeHermesCacheKey(sha, pluginHash);
  assert.equal(key, `hermes-${sha}-${pluginHash}-macosx-iphoneos-iphonesimulator-static-macOS-ARM64`);
});

test('Hermes cache scope lookup only accepts caches in the current, base, or default branch', async () => {
  const key = 'hermes-abc-def-macosx-iphoneos-iphonesimulator-static-macOS-ARM64';
  const refs = allowedCacheRefs({ ref: 'refs/pull/42/merge', baseRef: 'main', defaultBranch: 'main' });

  assert.equal(hasAccessibleHermesCache([{ key, ref: 'refs/heads/main', size_in_bytes: 123 }], key, refs), true);
  assert.equal(hasAccessibleHermesCache([{ key, ref: 'refs/pull/42/merge', size_in_bytes: 123 }], key, refs), true);
  assert.equal(
    hasAccessibleHermesCache([{ key, ref: 'refs/pull/999/merge', size_in_bytes: 123 }], key, refs),
    false,
    'unrelated PR cache is not restorable',
  );
  assert.equal(
    hasAccessibleHermesCache([{ key: 'other', ref: 'refs/heads/main', size_in_bytes: 123 }], key, refs),
    false,
  );

  const hit = await lookupHermesCache(
    { repository: 'gronxb/bake-native', token: 'tok', key, ref: 'refs/pull/42/merge', baseRef: 'main' },
    async () =>
      new Response(JSON.stringify({ actions_caches: [{ key, ref: 'refs/heads/main', size_in_bytes: 13171751 }] }), {
        status: 200,
      }),
  );
  assert.equal(hit.hit, true);

  const apiError = await lookupHermesCache(
    { repository: 'gronxb/bake-native', token: 'tok', key, ref: 'refs/pull/42/merge', baseRef: 'main' },
    async () => new Response('forbidden', { status: 403 }),
  );
  assert.equal(apiError.hit, false, 'API error must fail safe to cache miss');
});

test('detectPrChangedFiles prefers merge-commit diff and falls back cleanly', () => {
  const mergeDiff = detectPrChangedFiles({ baseSha: 'aaa', headSha: 'bbb' }, (args) => {
    if (args[0] === 'rev-parse') return 'parent2sha';
    assert.deepEqual(args, ['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']);
    return 'docs/a.mdx\npackages/core/src/web-socket.js\n';
  });
  assert.deepEqual(mergeDiff, ['docs/a.mdx', 'packages/core/src/web-socket.js']);

  const nonMergeDiff = detectPrChangedFiles({ baseSha: 'aaa', headSha: 'bbb' }, (args) => {
    if (args[0] === 'rev-parse') throw new Error('not a merge commit');
    assert.deepEqual(args, ['diff', '--name-only', '--no-renames', 'aaa...bbb']);
    return 'native/rust/crates/bake-core/src/lib.rs\n';
  });
  assert.deepEqual(nonMergeDiff, ['native/rust/crates/bake-core/src/lib.rs']);

  const failed = detectPrChangedFiles({ baseSha: 'aaa', headSha: 'bbb' }, () => {
    throw new Error('git unavailable');
  });
  assert.equal(failed, null);
});

test('.github/workflows/parity.yml wires plan -> hermes -> macOS jobs and uses no unguarded Mac runners', () => {
  const yamlText = readFileSync(join(repoRoot, '.github/workflows/parity.yml'), 'utf8');
  assert.match(yamlText, /actions:\s*read/);
  assert.match(yamlText, /run:\s*node tools\/ci-parity-plan\.ts/);
  assert.match(yamlText, /if:\s*needs\.plan\.outputs\.hermes == 'true'/);
  assert.match(yamlText, /needs\.plan\.outputs\.signal_engine_and_rust == 'true'/);
  assert.match(yamlText, /needs\.plan\.outputs\.apple_host == 'true'/);
  assert.match(yamlText, /needs\.hermes\.result == 'success' \|\| needs\.hermes\.result == 'skipped'/);
  assert.match(yamlText, /key:\s*\$\{\{\s*needs\.plan\.outputs\.hermes_key\s*\}\}/);
  assert.doesNotMatch(yamlText, /needs\.hermes\.outputs\.key/);
});

test('the workflow shards bundle the catalog and every other app exactly once', () => {
  const workflow = readFileSync(join(repoRoot, '.github/workflows/parity.yml'), 'utf8');
  const shards = JSON.parse(workflow.match(/shard: (\[.*\])/)![1]!) as number[];
  assert.deepEqual(shards, [1, 2, 3, 4]);
  const examples = bundledApps();
  assert.deepEqual(examples.slice(0, catalogExamples(load().rows).length), catalogExamples(load().rows));
  assert.deepEqual(shards.flatMap((id) => catalogShard(examples, id)).sort(), examples.sort());
  assert.throws(() => catalogShard(examples, 0));
  assert.throws(() => catalogShard(examples, 5));
  assert.match(workflow, /if: needs\.plan\.outputs\.catalog_bundles == 'true'/);
  assert.ok(workflow.includes('node tools/check-catalog-bundles.ts ${{ matrix.shard }}'));
});

test('catalog bundles run on main, unknown diffs and input changes including apps under tests/', () => {
  const examples = catalogExamples(load().rows);
  assert.equal(needsCatalogBundles(null, examples), true);
  for (const path of [
    'pnpm-lock.yaml',
    'examples/brownfield-catalog.json',
    'registry/modules/x/types.ts',
    'packages/cli/src/check.ts',
    'packages/compiler/src/css/lower.ts',
    'packages/core/src/index.js',
    'packages/react/src/app.ts',
    'packages/octane/src/app.ts',
    'native/rust/crates/bake-css/src/lib.rs',
    'tools/check-catalog-bundles.ts',
    'tools/example-apps.ts',
    'benchmarks/apps/bake-native/coinlist-octane/src/App.tsrx',
    'benchmarks/apps/coins.py',
    'benchmarks/coin-data.ts',
    'examples/bench/signals/src/App.tsrx',
    ...examples.map((example) => example + '/app.tsx'),
  ]) {
    assert.equal(needsCatalogBundles([path], examples), true, path);
  }
  assert.equal(
    needsCatalogBundles(
      [
        'docs/index.mdx',
        'README.md',
        'tests/e2e/scenarios.test.ts',
        'tools/check-swift-api.ts',
        'native/android/App.kt',
      ],
      examples,
    ),
    false,
  );
});
