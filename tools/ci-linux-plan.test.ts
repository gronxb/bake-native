import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { COMPAT, compatIssues } from '../packages/cli/src/compat.ts';
import { detectPrChangedFiles, mergedPullHead, repoRoot, runGit } from './ci-github.ts';
import { FAST_ONLY, needsJob, needsScaffold, planLinux } from './ci-linux-plan.ts';

const repository = 'o/r';
const pr = (headBranch: string | undefined, headRepository: string | undefined = repository) => ({
  name: 'pull_request',
  repository,
  headRepository,
  headBranch,
});

test('a single pull request runs the fast checks, a train and the release pull request run everything', () => {
  for (const branch of [
    'fix/x',
    'train',
    'train/',
    'train/x',
    'train/7-b',
    'my/train/7',
    'changeset-release/v1',
    undefined,
  ])
    assert.deepEqual(planLinux(pr(branch)), { heavy: false, reason: FAST_ONLY }, branch);
  for (const branch of ['train/7', 'changeset-release/main']) {
    assert.equal(planLinux(pr(branch)).heavy, true, branch);
    for (const fork of ['x/r', '', undefined]) {
      assert.equal(planLinux({ ...pr(branch), headRepository: fork }).heavy, false, `${branch} of ${fork}`);
    }
  }
});

test('only a push may skip the heavy jobs, and only with the word of the train lookup', () => {
  const skip = { skip: true, reason: 'passed in train #7' };
  assert.deepEqual(planLinux({ name: 'push', repository }, skip), { heavy: false, reason: 'passed in train #7' });
  assert.equal(planLinux({ name: 'push', repository }, { skip: false, reason: 'red' }).heavy, true);
  assert.equal(planLinux({ name: 'push', repository }).heavy, true);
  for (const name of ['schedule', 'workflow_dispatch', '']) {
    assert.equal(planLinux({ name, repository }, skip).heavy, true, name);
  }
});

test('the scaffold check runs unless every file is known not to matter', () => {
  const one = pr('fix/x');
  for (const file of [
    'docs/content/docs/index.mdx',
    'README.md',
    'native/uikit/Sources/A.swift',
    'native/android/bakenative/A.kt',
    'examples/app/src/App.tsrx',
    'tests/e2e/scenarios/a.e2e.ts',
    '.changeset/a.md',
  ])
    assert.equal(needsScaffold(one, [file]), false, file);
  for (const file of [
    'packages/create-bake-app/templates/react/package.json',
    'packages/core/README.md',
    'packages/new/index.ts',
    'native/rust/crates/bake-css/src/lib.rs',
    'native/new/a.c',
    'registry/modules/share/types.ts',
    'tools/check-scaffold.ts',
    'tools/ci-linux-plan.ts',
    '.github/workflows/scaffold.yml',
    'pnpm-lock.yaml',
    'docs',
  ])
    assert.equal(needsScaffold(one, ['docs/a.md', file]), true, file);
  for (const files of [null, []]) assert.equal(needsScaffold(one, files), true);
  // A direct push to main skips scaffold only when every changed file is outside scaffold scope AND previous main was green.
  assert.equal(needsScaffold({ name: 'push', repository }, ['native/uikit/Sources/A.swift'], true), false);
  assert.equal(needsScaffold({ name: 'push', repository }, ['docs/a.md'], true), false);
  assert.equal(needsScaffold({ name: 'push', repository }, ['native/uikit/Sources/A.swift'], false), true);
  assert.equal(needsScaffold({ name: 'push', repository }, ['docs/a.md']), true);
  assert.equal(needsScaffold({ name: 'push', repository }, ['packages/core/src/a.js'], true), true);
  assert.equal(needsScaffold({ name: 'push', repository }, null, true), true);
  // The merge queue needs `Scaffold smoke` as `success` in a train, whatever changed; manual/daily runs always run.
  for (const event of [pr('train/7'), pr('changeset-release/main'), { name: 'workflow_dispatch', repository }]) {
    assert.equal(needsScaffold(event, ['docs/a.md'], true), true, event.name);
  }
});

test('the Windows job runs in a full run, unless every file is known not to matter', () => {
  const train = pr('train/7');
  const other = [
    'docs/content/docs/index.mdx',
    // Only tests of bake-core, bake-wasm and bake-css-lint read these two, and the job does not run them.
    'docs/public/studio/samples/manifest.json',
    'tests/fail-closed/css/clean.css',
    'native/uikit/Sources/A.swift',
    'native/android/bakenative/A.kt',
    'native/rust/crates/bake-host-android/src/lib.rs',
    'registry/modules/share/Share.kt',
    'packages/core/src/a.test.ts',
    'packages/router-core/src/router.ts',
    'tests/e2e/scenarios/a.e2e.ts',
    'examples/app/src/App.tsrx',
    '.github/workflows/macos.yml',
  ];
  assert.equal(needsJob('windows', train, true, other), false);
  for (const file of [
    'native/rust/crates/bake-text-windows/src/lib.rs',
    'native/rust/crates/bake-core/src/lib.rs',
    // bake-css-lint, which the job builds, lays out first screens with it.
    'native/rust/crates/bake-wasm/src/lib.rs',
    'native/rust/crates/bake-host-android/Cargo.toml',
    'native/rust/Cargo.lock',
    'native/hermes/HermesBridge/HermesBridge.cpp',
    'native/new/a.c',
    'registry/modules/share/share.rs',
    'registry/modules/share/Share.native.ts',
    'packages/core/src/signal/signal.js',
    'packages/new/index.ts',
    'tests/modal-dialog/react/src/App.tsx',
    'tests/native-programs/desktop-issues.test.ts',
    'tools/registry-module-tests.ts',
    '.github/workflows/parity.yml',
    'pnpm-lock.yaml',
    'new-file',
  ])
    assert.equal(needsJob('windows', train, true, [...other, file]), true, file);
  for (const files of [null, []]) assert.equal(needsJob('windows', train, true, files), true);
  for (const name of ['schedule', 'workflow_dispatch'])
    assert.equal(needsJob('windows', { name, repository }, true, other), true);
  assert.equal(needsJob('windows', { name: 'push', repository }, true, other), false);
  // A single pull request, or a commit of main whose train has passed.
  assert.equal(needsJob('windows', pr('fix/x'), false, ['native/rust/Cargo.lock']), false);
});

test('the Android modules job runs in a full run, unless every file is known not to matter', () => {
  const runs = (...files: string[]) => needsJob('android-modules', pr('train/7'), true, files);
  const other = [
    'docs/content/docs/index.mdx',
    'native/rust/crates/bake-host-gpui/src/lib.rs',
    'native/uikit/Sources/A.swift',
    'native/android/bakenative/src/test/kotlin/com/bakenative/ATest.kt',
    'registry/modules/share/share.rs',
    'packages/react/src/index.ts',
    'packages/codegen/src/a.test.ts',
    'examples/app/src/App.tsrx',
    'tests/e2e/scenarios/a.e2e.ts',
  ];
  assert.equal(runs(...other), false);
  const kinds: Record<string, string[]> = {
    'the modules': [
      'registry/modules/share/Share.kt',
      'registry/modules/share/Share.native.ts',
      'registry/modules/share/module.json',
      'registry/modules/audio/AudioTest.kt',
      'registry/modules/screen-utils/ScreenUtils.kt',
      'tests/registry-modules/native/share/Share.kt',
      'native/android/registry-modules/root-tests/ATest.kt',
    ],
    'the apps': [
      'native/android/bakenative-demo/src/test/kotlin/com/bakenative/demo/ATest.kt',
      'examples/android-brownfield/app/src/main/kotlin/A.kt',
      'examples/brownfield-modules.ts',
      'packages/create-bake-app/templates/base/android/app/src/debug/kotlin/gestures/A.kt',
    ],
    'the Android host': [
      'native/android/bakenative/src/main/kotlin/com/bakenative/BakeViews.kt',
      'native/android/bakenative/src/main/res/values/ids.xml',
      'native/android/bakenative/src/main/AndroidManifest.xml',
      'native/rust/crates/bake-host-android/src/lib.rs',
      'native/rust/crates/bake-text-android/src/lib.rs',
    ],
    'bake-core': ['native/rust/crates/bake-core/src/lib.rs', 'native/rust/crates/bake-core/Cargo.toml'],
    'other shared sources': [
      'native/rust/crates/bake-css/src/lib.rs',
      'native/rust/crates/bake-abi/src/lib.rs',
      'native/rust/crates/bake-jsi/src/lib.rs',
      'native/rust/vendor/taffy/src/lib.rs',
      'native/hermes/HermesBridge/HermesBridge.cpp',
      'packages/codegen/src/index.ts',
      'packages/compiler/src/index.ts',
      'packages/core/src/index.js',
      'packages/new/index.ts',
      'tools/registry-module-tests.ts',
      'tools/check-android-stages.ts',
      '.github/workflows/parity.yml',
      'new-file',
    ],
    Gradle: [
      'native/android/build.gradle.kts',
      'native/android/settings.gradle.kts',
      'native/android/gradle.properties',
      'native/android/gradle/wrapper/gradle-wrapper.properties',
      'native/android/bakenative/build.gradle.kts',
      'native/android/registry-modules/build.gradle.kts',
      'examples/android-brownfield/app/build.gradle.kts',
    ],
    'versions and lock files': ['native/android/gradle/libs.versions.toml', 'native/rust/Cargo.lock', 'pnpm-lock.yaml'],
  };
  for (const [kind, files] of Object.entries(kinds))
    for (const file of files) assert.equal(runs(...other, file), true, `${kind}: ${file}`);
});

test('the Android modules job runs for every file that its builds name', () => {
  const builds = [
    'examples/android-brownfield/app/build.gradle.kts',
    'examples/android-brownfield/settings.gradle.kts',
    'native/android/bakenative-demo/build.gradle.kts',
    'native/android/registry-modules/build.gradle.kts',
  ];
  const named = builds.flatMap((build) =>
    [...readFileSync(join(repoRoot, build), 'utf8').matchAll(/"((?:\.\.\/)+[\w./-]+)/g)]
      .map((m) => join(build, '..', m[1]!))
      // What a build writes.
      .filter((path) => existsSync(join(repoRoot, path)) && !/\/build(?:\/|$)/.test(path)),
  );
  assert.ok(named.length >= 3, named.join());
  for (const path of named) {
    const kotlin = runGit(['ls-files', '--', `${path}/*.kt`]).split('\n').filter((file) => file && !/\/src\/\w*[tT]est\w*\//.test(file));
    for (const file of kotlin) assert.ok(needsJob('android-modules', pr('train/7'), true, [file]), file);
  }
});

test('the Windows job runs for every file that its tests open', () => {
  const git = (...args: string[]) => runGit(args).split('\n').filter(Boolean);
  const tracked = git('ls-files');
  const text = (file: string) => readFileSync(join(repoRoot, file), 'utf8');
  const crates = ['bake-core', 'bake-css', 'bake-jsi', 'bake-svg', 'bake-text', 'bake-text-windows', 'bake-host-gpui'];
  const rust = tracked.filter((f) => f.endsWith('.rs') && crates.some((c) => f.startsWith(`native/rust/crates/${c}/`)));
  const opened = rust
    .flatMap((f) =>
      [...text(f).matchAll(/"(?:\.\.?\/)*((?:tests|registry|docs|packages)\/[\w@./-]+)"/g)].map((m) => m[1]!),
    )
    .concat([...text('tests/native-programs/desktop-issues.test.ts').matchAll(/root: '([^']+)'/g)].map((m) => `${m[1]}/src`))
    .filter((path) => existsSync(join(repoRoot, path)))
    // The desktop tests open one folder of parity5, its fonts.
    .map((path) => (path === 'tests/e2e/parity5' ? `${path}/fonts` : path));
  const files = opened.flatMap((path) =>
    tracked.filter((f) => f === path || f.startsWith(`${path.replace(/\/$/, '')}/`)),
  );
  assert.ok(files.length > 100, String(files.length));
  const missed = [...new Set([...rust, ...files])].filter(
    (f) => !f.endsWith('.md') && !needsJob('windows', pr('train/7'), true, [f]),
  );
  assert.deepEqual(missed, []);
});

test('the scaffold job is skipped only by the plan, not by a failed plan', () => {
  const text = readFileSync(join(repoRoot, '.github/workflows/scaffold.yml'), 'utf8').replaceAll('\r\n', '\n');
  const job = text.slice(text.indexOf('\n  scaffold:\n'));
  const condition = /^ {4}if: \$\{\{ (.+) \}\}$/m.exec(job)![1]!;
  const runs = (scaffold?: string) =>
    new Function('needs', 'cancelled', `return (${condition});`)({ plan: { outputs: { scaffold } } }, () => false);
  assert.equal(runs('false'), false);
  for (const value of ['true', '', undefined]) assert.equal(runs(value), true, String(value));
});

test('the changed files come from the merge commit, or are unknown', () => {
  const git = (args: string[]) => {
    if (args[0] === 'rev-parse') return 'parent2';
    assert.deepEqual(args, ['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']);
    return 'docs/a.mdx\r\npackages/core/a.js\n';
  };
  assert.deepEqual(detectPrChangedFiles(git), ['docs/a.mdx', 'packages/core/a.js']);
  assert.equal(
    detectPrChangedFiles(() => {
      throw new Error('no merge commit');
    }),
    null,
  );
});

test('the pull request of a commit is the last number of its title', () => {
  const calls: string[] = [];
  const git = (title: string) => (args: string[]) => {
    calls.push(args.join(' '));
    return args[0] === 'log' ? title : 'head\n';
  };
  assert.deepEqual(mergedPullHead(git('fix: train 1 (#706 one build) (#716)\n')), { number: 716, head: 'head' });
  assert.ok(calls.includes('fetch --quiet --no-tags origin refs/pull/716/head'));
  assert.equal(mergedPullHead(git('fix: by hand (#1) again')), null);
});

const workflows = readdirSync(join(repoRoot, '.github/workflows')).map((file) => ({
  file,
  text: readFileSync(join(repoRoot, '.github/workflows', file), 'utf8').replaceAll('\r\n', '\n'),
}));

test.each(['scaffold', 'support-list', 'fail-closed-and-oracles'])(
  '%s gives each main commit a result and only cancels older runs of the same pull request',
  (prefix) => {
    const { text } = workflows.find(({ file }) => file === `${prefix}.yml`)!;
    const group = /^  group: (.+)$/m.exec(text)![1]!;
    const cancel = /^  cancel-in-progress: \$\{\{(.+)\}\}$/m.exec(text)![1]!;
    const run = (event_name: string, ref: string, sha: string) => {
      const evaluate = (expression: string) =>
        new Function('github', `return (${expression});`)({ event_name, ref, sha });
      return [group.replaceAll(/\$\{\{(.+?)\}\}/g, (_, expression) => evaluate(expression)), evaluate(cancel)];
    };

    const main = 'refs/heads/main';
    const commits = ['a', 'b', 'c', 'b'].map((id) => id.repeat(40));
    assert.deepEqual(
      commits.map((sha) => run('push', main, sha)),
      commits.map((sha) => [`${prefix}-${sha}`, false]),
    );
    for (const sha of commits) {
      for (const ref of ['refs/pull/7/merge', 'refs/pull/8/merge'])
        assert.deepEqual(run('pull_request', ref, sha), [`${prefix}-${ref}`, true]);
      for (const ref of [main, 'refs/heads/fix'])
        assert.deepEqual(run('workflow_dispatch', ref, sha), [`${prefix}-${ref}`, false]);
    }
  },
);

test('the version pull request runs every job with a core one version ahead of the toolchain on npm', () => {
  assert.equal(planLinux(pr('changeset-release/main')).heavy, true);
  const next = { ...COMPAT, '@bake-native/core': '999.0.0' };
  const bytecode = COMPAT.hermes.bytecode;
  const published = { name: '@bake-native/toolchain-linux-x64', version: COMPAT['@bake-native/core'] };
  // bake build refuses the published hermesc inside its package, and takes the same file outside it.
  assert.match(
    compatIssues(next, { hermesc: { path: 'a', bytecode, package: published } }).join(),
    /released together/,
  );
  assert.deepEqual(compatIssues(next, { hermesc: { path: 'a', bytecode, package: null } }), []);
  // So every job of a pull request that installs the published toolchain copies hermesc out of it.
  const steps = workflows
    .filter(({ text }) => /^ {2}pull_request:/m.test(text))
    .flatMap(({ file, text }) => text.split(/\n(?= {6}- )/).map((step) => ({ file, step })))
    .filter(({ step }) => /npm .*install .*toolchain/.test(step));
  assert.deepEqual(steps.map(({ file }) => file).sort(), ['parity.yml', 'scaffold.yml']);
  for (const { file, step } of steps) {
    // In an assignment, so the job stops when the tool fails.
    assert.match(step, /^ *toolchain="\$\(node tools\/ci-toolchain\.ts\)"$/m, file);
    assert.match(step, /npm .*install .* "\$toolchain"$/m, file);
    assert.match(step, /cp "[^"]*hermesc" "\$stage\/hermesc"/, file);
    assert.deepEqual(step.match(/BAKE_HERMESC=\S+/g), ['BAKE_HERMESC=$stage/hermesc"'], file);
  }
});

test('no condition of a workflow has ": " in a plain YAML value, which GitHub refuses to read', () => {
  for (const { file, text } of workflows) {
    for (const [, value] of text.matchAll(/^ *(?:- )?(?:if|run|name|group): (?![|>"'])(.+)$/gm)) {
      assert.doesNotMatch(value!, /: /, file);
    }
  }
});
