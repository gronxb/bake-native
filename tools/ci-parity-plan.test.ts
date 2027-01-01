// Unit tests for `tools/ci-parity-plan.ts` and the wiring of `.github/workflows/macos.yml`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';
import { catalogShard } from './check-plan.ts';
import { bundledApps } from './example-apps.ts';
import { repoRoot } from './ci-github.ts';
import { hermesInputsHash } from './ci-hermes-inputs.ts';
import { MACOS_JOBS, HERMES_JOB_NAME } from './ci-macos-green.ts';
import {
  allowedCacheRefs,
  classifyParityPath,
  computeHermesCacheKey,
  decideMacosJob,
  extractHermesPinnedSha,
  hasAccessibleHermesCache,
  jobBase,
  lookupHermesCache,
} from './ci-parity-plan.ts';

/** The macOS jobs that a push runs when `changedFiles` changed since both last passed. */
function jobsFor(...changedFiles: string[]): string[] {
  const base = { changedFiles, since: 'it passed on abc' };
  return (['signal-engine-and-rust', 'apple-host'] as const).filter((job) => decideMacosJob('push', job, base).run);
}
const BOTH = ['signal-engine-and-rust', 'apple-host'];

test.each(['packages/compiler/src/bundle-compat.ts', 'packages/codegen/src/specs/swift.ts'])(
  'a push changing only %s runs the Apple framework tests and the signal engine',
  (path) => {
    assert.deepEqual(jobsFor(path), BOTH);
  },
);

test('changes that no macOS job depends on run none of them', () => {
  const paths = [
    'tests/e2e/parity5/web.ts',
    'docs/content/docs/guides/writing-apps.mdx',
    'docs/content/docs/index.mdx',
    'packages/core/README.md',
    'native/rust/README.md',
    'native/android/bakenative/Foo.kt',
    'native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt',
    'examples/shadcn/src/App.tsrx',
    'examples/app/src/App.tsrx',
    'tests/e2e/scenarios/router/basic.e2e.ts',
    '.changeset/example.md',
    'registry/modules/share/Share.kt',
    'packages/react-router/src/index.js',
    'packages/react/src/keyboard.test.ts',
    // Named by the signal-js stage, which runs on Linux.
    'packages/react/src/native-host.test.ts',
    'packages/octane/src/renderer.test.ts',
    'packages/core/src/signal/signal.test.ts',
    'packages/cli/test/resumable.test.ts',
    'tests/e2e/react-shadcn-base/catalog.test.ts',
    'tools/doc-page.ts',
    'tools/check-repo-rules.ts',
    'tools/build-android-aar/build.ts',
    'tools/release/publish.ts',
    'tools/ci-parity-plan.test.ts',
    'README.md',
    '.changeset/new-change.md',
    'registry/modules/clipboard/Clipboard.kt',
    'tools/ci-gate.ts',
    'tools/ci-linux-plan.ts',
    'tools/ci-main-plan.ts',
  ];
  for (const path of paths) assert.deepEqual(jobsFor(path), [], path);
  assert.deepEqual(jobsFor(...paths), []);
  // One file among them is enough.
  assert.deepEqual(jobsFor(...paths, 'native/uikit/Sources/BakeText.swift'), ['apple-host']);
});

test('the shared core, its harness and the toolchain run both macOS jobs', () => {
  for (const path of [
    'packages/cli/src/xcframework.ts',
    'tests/fixtures/custom-view-type-ids.tsv',
    'tests/locale/cases.json',
    'native/rust/crates/bake-core/src/lib.rs',
    'packages/core/src/web-socket.js',
    'packages/core/src/signal/baked-headless.test.ts',
    'packages/core/src/controls.css',
    'packages/core/compat.json',
    '.github/workflows/macos.yml',
    '.github/actions/node-and-pnpm/action.yml',
    'tools/ci-parity-plan.ts',
    'tools/ci-hermes-inputs.ts',
    'tools/build-hermes/intl/PlatformIntlBake.cpp',
    'tools/ci-macos-green.ts',
    'tools/ci-github.ts',
    'tools/check.ts',
    'tools/check-cargo-dirs.ts',
    'tools/build-hermes/Plugins/BuildHermes/plugin.swift',
    'package.json',
    'pnpm-lock.yaml',
    '.cargo/config.toml',
    'vendor/hermes/CMakeLists.txt',
    'native/jsi/bake_jsi.cpp',
    'packages/codegen/src/specs/rust.ts',
    'packages/codegen/src/index.ts',
    'registry/modules/crypto/Crypto.swift',
    'native/hermes/BakeNativeHermes/include/bakenative_native_modules.h',
    'tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf',
  ])
    assert.deepEqual(jobsFor(path), BOTH, path);
});

test('job-scoped native changes run only the macOS job that tests them', () => {
  for (const path of [
    'native/uikit/Sources/BakeNativeRootView.swift',
    'native/uikit-tests/BakeUIKitTests.swift',
    'registry/modules/enriched-markdown/EnrichedMarkdown.swift',
    'registry/modules/share/Share.mac.swift',
    'registry/modules/share/ShareTests.swift',
    'registry/modules/share/Share.native.ts',
    'tools/registry-module-tests.ts',
    'native/rust/apple/Sources/BakeTextCoreText/BakeTextCoreText.swift',
    'Package.swift',
    'tools/build-rust-apple.sh',
    'tools/apple-boot-sim.ts',
    'tools/apple-host-tests.ts',
    'packages/cli/test/xcframework.test.ts',
  ])
    assert.deepEqual(jobsFor(path), ['apple-host'], path);
  for (const path of [
    'native/rust/crates/bake-host-gpui/src/lib.rs',
    'native/rust/crates/bake-host-android/src/lib.rs',
    'native/rust/crates/bake-wasm/src/lib.rs',
    'native/native-public-api.txt',
    'tools/conformance/run-hermes.ts',
    'tests/conformance/xfail.json',
    'tests/fail-closed/css/unsupported.css',
    'packages/compiler/src/index.ts',
    'packages/compiler/src/css/color.ts',
    'packages/octane/src/renderer.js',
    'packages/react/src/primitives.css',
    'packages/react/src/native-reconciler.js',
    'packages/react/src/renderer.node.js',
    'packages/react/src/renderer.js',
    'packages/cli/src/native-chunks.ts',
    'packages/cli/test/first-screen-bake.test.ts',
    'packages/cli/test/greenfield-mac.test.ts',
    'packages/cli/test/native-dev.test.ts',
    'tests/registry-modules/native/network/Network.swift',
    'tests/e2e/react-shadcn-base/gallery.headless.test.ts',
    'examples/codex-relay/src/App.tsx',
    'examples/react-shadcn-base/src/App.tsx',
    'examples/rn-migration/src/App.tsx',
    'docs/scripts/build-studio-wasm.ts',
    'docs/src/pages/index.tsx',
    'docs/public/studio/samples/product-detail.baked',
    'packages/cli/cli/migrate-primitives.ts',
    'packages/cli/src/build-web.ts',
    'packages/cli/src/terminal.ts',
    'packages/react/src/ui/elements.js',
    'packages/screens/src/BakeNativeScreen.native.ts',
    'examples/streaming-chat/server.ts',
    'tests/native-programs/streaming-chat.test.ts',
    'tests/fail-closed/fixtures.ts',
    'tests/native-programs/desktop-issues.test.ts',
    'tests/modal-dialog/react/src/App.tsx',
  ])
    assert.deepEqual(jobsFor(path), ['signal-engine-and-rust'], path);
});

test('unknown paths fail closed: packages/** and tools/** run signal-engine-and-rust, all others both jobs', () => {
  for (const path of [
    'new-folder/a.ts',
    'new.config.ts',
    'Makefile',
    'native/new-dir/foo.rs',
    'native/new-crate/foo.rs',
    'native/new-dir/foo.c',
  ])
    assert.deepEqual(jobsFor(path), BOTH, path);
  for (const path of ['packages/new-pkg/src/index.ts', 'tools/new-check.ts', 'tools/new-tool.ts'])
    assert.deepEqual(jobsFor(path), ['signal-engine-and-rust'], path);
});

test('the daily run and a run by hand run every job; a push without a green commit to compare with does too', () => {
  const nothing = { changedFiles: [], since: 'it passed on abc' };
  for (const job of ['signal-engine-and-rust', 'apple-host'] as const) {
    assert.deepEqual(decideMacosJob('push', job, nothing), {
      run: false,
      reason: 'no file it depends on changed since it passed on abc',
    });
    for (const event of ['schedule', 'workflow_dispatch', ''])
      assert.equal(decideMacosJob(event, job, nothing).run, true);
    assert.deepEqual(decideMacosJob('push', job, { run: 'it was red on abc' }), {
      run: true,
      reason: 'it was red on abc',
    });
  }
});

test('the files are the ones since the last green commit, and a red or missing result runs the job', () => {
  const result = { job: 'apple-host', at: '', source: 'run 5', commit: 'a'.repeat(40) } as const;
  const git = (args: string[]) => {
    assert.deepEqual(args, ['diff', '--name-only', '--no-renames', 'a'.repeat(40), 'HEAD']);
    return 'docs/a.md\nnative/uikit/Sources/A.swift\n';
  };
  assert.deepEqual(jobBase({ ...result, passed: true }, git), {
    changedFiles: ['docs/a.md', 'native/uikit/Sources/A.swift'],
    since: 'it passed on aaaaaaaaa (run 5)',
  });
  assert.deepEqual(jobBase({ ...result, passed: false }, git), { run: 'it was red on aaaaaaaaa (run 5)' });
  assert.deepEqual(jobBase({ unknown: 'no result' }, git), { run: 'no result' });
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
  const inputsHash = hermesInputsHash('apple');
  assert.match(inputsHash, /^[0-9a-f]{64}$/);
  const key = computeHermesCacheKey(sha, inputsHash);
  assert.equal(key, `hermes-${sha}-${inputsHash}-macosx-iphoneos-iphonesimulator-static-macOS-ARM64`);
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

const workflow = (file: string) =>
  readFileSync(join(repoRoot, '.github/workflows', file), 'utf8').replaceAll('\r\n', '\n');

test('macos.yml never runs for a pull request, and no workflow with pull requests uses a Mac', () => {
  const macos = workflow('macos.yml');
  const on = macos.slice(macos.indexOf('\non:\n'), macos.indexOf('\nconcurrency:\n'));
  assert.deepEqual([...on.matchAll(/^ {2}(\w+):/gm)].map(([, event]) => event).sort(), [
    'push',
    'schedule',
    'workflow_dispatch',
  ]);
  assert.match(on, /push:\n {4}branches: \[main\]\n/);
  for (const file of readdirSync(join(repoRoot, '.github/workflows'))) {
    if (/^ {2}pull_request:/m.test(workflow(file))) {
      assert.doesNotMatch(workflow(file), /runs-on: (?!ubuntu|windows|\$\{\{)|xcode-27/, file);
    }
  }
});

test('macos.yml groups pushes by commit and keeps daily and manual runs grouped by ref', () => {
  const macos = workflow('macos.yml');
  const group = /^  group: (.+)$/m.exec(macos)![1]!;
  assert.match(macos, /^  cancel-in-progress: false$/m);
  const of = (event_name: string, ref: string, sha: string) =>
    group.replaceAll(/\$\{\{(.+?)\}\}/g, (_, expression) =>
      new Function('github', `return (${expression});`)({ event_name, ref, sha }),
    );
  const commits = ['a'.repeat(40), 'b'.repeat(40)];
  assert.deepEqual(
    commits.map((sha) => of('push', 'refs/heads/main', sha)),
    commits.map((sha) => `macos-push-${sha}`),
  );
  for (const sha of commits) {
    assert.equal(of('schedule', 'refs/heads/main', sha), 'macos-schedule-refs/heads/main');
    for (const ref of ['refs/heads/main', 'refs/heads/fix/x']) {
      assert.equal(of('workflow_dispatch', ref, sha), `macos-workflow_dispatch-${ref}`);
    }
  }
});

test('macos.yml wires plan -> hermes -> the jobs, under the names that the merge queue reads', () => {
  const macos = workflow('macos.yml');
  const jobs = macos.slice(macos.indexOf('\njobs:\n') + 7).split(/\n(?= {2}[\w-]+:\n)/);
  const body = (id: string) => jobs.find((job) => job.trimStart().startsWith(id + ':\n'))!;
  assert.match(body('plan'), /run: node tools\/ci-parity-plan\.ts/);
  assert.ok(body('hermes').includes(`    name: ${HERMES_JOB_NAME}\n`));
  assert.match(body('hermes'), /^ {4}if: needs\.plan\.outputs\.hermes == 'true'$/m);
  for (const [id, name] of Object.entries(MACOS_JOBS)) {
    const job = body(id);
    assert.ok(job.includes(`    name: ${name}\n`), id);
    const condition = /^ {4}if: >-\n((?: {6}.+\n)+)/m.exec(job)![1]!;
    const starts = (plan: string, output: string, hermes: string) => {
      const needs = {
        plan: { result: plan, outputs: { [id.replaceAll('-', '_')]: output } },
        hermes: { result: hermes },
      };
      return new Function('needs', 'always', 'cancelled', `return (${condition.replaceAll('\n', ' ')});`)(
        needs,
        () => true,
        () => false,
      ) as boolean;
    };
    assert.equal(starts('success', 'true', 'success'), true);
    assert.equal(starts('success', 'true', 'skipped'), true);
    assert.equal(starts('success', 'false', 'skipped'), false);
    assert.equal(starts('success', 'true', 'failure'), false);
    assert.equal(starts('failure', '', 'skipped'), false);
  }
});

test('the workflow shards bundle the catalog and every other app exactly once', () => {
  const parity = workflow('parity.yml');
  const shards = JSON.parse(parity.match(/shard: (\[.*\])/)![1]!) as number[];
  assert.deepEqual(shards, [1, 2, 3, 4]);
  const examples = bundledApps();
  assert.deepEqual(examples.slice(0, catalogExamples(load().rows).length), catalogExamples(load().rows));
  assert.deepEqual(shards.flatMap((id) => catalogShard(examples, id)).sort(), examples.sort());
  assert.throws(() => catalogShard(examples, 0));
  assert.throws(() => catalogShard(examples, 5));
  assert.ok(parity.includes('node tools/check-catalog-bundles.ts ${{ matrix.shard }}'));
});
