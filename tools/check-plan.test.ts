// Stage selection of `pnpm check` (tools/check-plan.ts) on made-up diffs.
//   node --test tools/check-plan.test.ts
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'vitest';
import { STAGES, classify, plan, withoutCached } from './check-plan.ts';
import { CI_JOBS, isJsTest, testFilters, type StageSteps } from './ci-tests.ts';

const all = STAGES.map((s) => s.id);
const ran = (paths, o?: any) => plan(paths, o).run;

test('docs only: build the CLI for the docs demo', () => {
  assert.deepEqual(ran(['docs/content/docs/index.mdx', 'docs/src/app.tsx', 'README.md']), [
    'js-build',
    'rules',
    'names',
    'typecheck',
    'docs',
  ]);
});

test('the type check runs for each file that it reads, wherever it is, and for the lockfile', () => {
  for (const path of [
    'packages/core/src/index.d.ts',
    'packages/core/src/style.js',
    'docs/src/app.tsx',
    'benchmarks/run.ts',
    'tests/e2e/android/fixtures.ts',
    'native/rust/crates/bake-text/corpus/generate.ts',
    'packages/cli/tsconfig.json',
    'packages/core/tsconfig.native.json',
    'packages/core/package.json',
    'pnpm-lock.yaml',
  ]) {
    assert.ok(ran([path], { quick: true, cargo: false }).includes('typecheck'), path);
  }
  for (const path of [
    'docs/content/docs/index.mdx',
    'native/uikit/Sources/A.swift',
    'native/rust/crates/bake-css/src/lib.rs',
    'packages/core/src/controls.css',
  ]) {
    assert.ok(!ran([path]).includes('typecheck'), path);
  }
  const { why } = plan(['README.md']).skip.find((s) => s.id === 'typecheck')!;
  assert.match(why, /^no changed file is one that it reads/);
});

test('of the JSON files, the type check runs for those that the compiler reads and for no other', () => {
  const repo = join(import.meta.dirname, '..');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
  const packages = git('ls-files', '*package.json').filter((path) =>
    Boolean(JSON.parse(readFileSync(join(repo, path), 'utf8')).scripts?.typecheck),
  );
  assert.ok(packages.includes('docs/package.json'));
  const tsc = join(repo, 'node_modules/typescript/bin/tsc');
  const read = new Set(
    packages.flatMap((path) =>
      execFileSync(process.execPath, [tsc, '--noEmit', '--listFilesOnly'], {
        cwd: join(repo, dirname(path)),
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      })
        .split(/\r?\n/)
        .map((file) => relative(repo, file).replaceAll('\\', '/')),
    ),
  );
  assert.ok(read.has('registry/r/index.json'));
  // A change of these starts the check for another reason: the compiler's settings, and how a package is found.
  const other = /(?:^|\/)(?:tsconfig[^/]*|package)\.json$/;
  const files = git('ls-files', '*.json').filter((path) => !other.test(path));
  const { files: starts } = STAGES.find((s) => s.id === 'typecheck')!;
  assert.deepEqual(
    files.filter((path) => starts!.test(path)),
    files.filter((path) => read.has(path)),
  );
  for (const path of [
    'registry/r/index.json',
    'packages/core/src/native-support.json',
    'docs/src/data/benchmarks.json',
  ])
    assert.ok(ran([path], { quick: true, cargo: false }).includes('typecheck'), path);
  for (const path of ['examples/brownfield-catalog.json', 'registry/r/app-info/1.0.0.json', 'tools/ci-test-exceptions.json'])
    assert.ok(!ran([path]).includes('typecheck'), path);
});

test('one wrong type fails the type check, in the root project and in a package', () => {
  const repo = join(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'bake-types-'));
  try {
    const out = join(dir, 'steps.json');
    execFileSync(process.execPath, ['tools/check.ts', '--full', '--print-steps', out], { cwd: repo, stdio: 'pipe' });
    const steps = (JSON.parse(readFileSync(out, 'utf8')) as StageSteps).typecheck!;
    assert.equal(steps.length, 2);
    // The same commands in a small workspace: every `tsconfig.json` has one file.
    const write = (path: string, text: string) => writeFileSync(join(dir, path), text);
    mkdirSync(join(dir, 'app'));
    write('package.json', '{ "private": true }');
    write('pnpm-workspace.yaml', 'packages: [app]');
    const tsc = join(repo, 'node_modules/typescript/bin/tsc');
    write('app/package.json', JSON.stringify({ name: 'app', scripts: { typecheck: `node "${tsc}" --noEmit` } }));
    for (const place of ['', 'app/']) write(`${place}tsconfig.json`, '{ "files": ["a.ts"] }');
    const run = (root: string, app: string) => {
      write('a.ts', root);
      write('app/a.ts', app);
      return steps.map(({ cmd, args }) => {
        const shell = process.platform === 'win32' && cmd === 'pnpm';
        return spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', shell }).status === 0;
      });
    };
    const right = 'export const a: string = "";';
    const wrong = 'export const a: string = 1;';
    assert.deepEqual(run(right, right), [true, true]);
    assert.deepEqual(run(wrong, right), [false, true]);
    assert.deepEqual(run(right, wrong), [true, false]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('whatever area a change touches, the repository rules, changesets, tracker ids and legacy names are checked', () => {
  for (const path of [
    'docs/content/docs/index.mdx',
    'registry/modules/share/Share.kt',
    'native/rust/crates/bake-core/src/lib.rs',
    'native/uikit/Sources/BakeNativeRootView.swift',
    'native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt',
    'native/rust/crates/bake-host-gpui/src/lib.rs',
    'benchmarks/results/README.md',
    'packages/testing/src/adb.ts',
    'packages/core/src/build.ts',
  ]) {
    assert.ok(ran([path]).includes('names'), path);
    assert.ok(ran([path]).includes('rules'), path);
  }
});

test('the rules stage needs nothing and starts first, so another stage failing cannot cancel it', () => {
  const rules = STAGES.find((s) => s.id === 'rules');
  assert.equal(rules.needs, undefined);
  assert.ok(!rules.slow && !rules.prereq && !rules.cargo);
  assert.deepEqual(all.slice(0, 2), ['js-build', 'rules']);
  assert.ok(plan(['docs/content/docs/index.mdx'], { quick: true }).run.includes('rules'));
});

test('host coupling reports on native and JS changes even in quick checks, with no build prerequisites', () => {
  const stage = STAGES.find((s) => s.id === 'host-coupling');
  assert.ok(stage.reportOnly && !stage.needs && !stage.cargo);
  for (const path of [
    'native/rust/crates/bake-css/src/lib.rs',
    'native/uikit/Sources/App.swift',
    'packages/core/src/style.js',
  ]) {
    assert.ok(ran([path], { quick: true }).includes('host-coupling'), path);
  }
});

test('JS only: no Rust tests and no Apple host tests; JS and signal-engine checks stay', () => {
  const p = plan(['packages/core/src/build.ts', 'examples/app/src/App.tsrx', 'tests/fail-closed/apps/x/src/App.tsrx']);
  assert.ok(!p.run.includes('rust'));
  assert.ok(!p.run.includes('apple-host'));
  assert.ok(!p.run.includes('apple-text'));
  for (const id of [
    'deps',
    'brownfield',
    'swift-api',
    'kotlin-api',
    'signal-engine',
    'signal-js',
    'react',
    'licenses',
    'web-virtual',
  ]) {
    assert.ok(p.run.includes(id), id);
  }
  assert.ok(p.run.includes('js-build'));
  assert.ok(!p.run.includes('docs'));
  assert.match(p.skip.find((s) => s.id === 'rust').why, /the change is js/);
});

test('Android host and JNI changes select JVM tests. Windows-only changes skip them', () => {
  const p = plan(['native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt']);
  assert.deepEqual(p.run, [
    'js-build',
    'rules',
    'host-coupling',
    'brownfield',
    'names',
    'kotlin-api',
    'android-host',
    'android-modules',
    'android-api',
  ]);
  assert.ok(ran(['native/android/bakenative/src/test/kotlin/com/bakenative/BakeUnitTest.kt']).includes('android-host'));
  assert.ok(!ran(['native/rust/crates/bake-text-windows/src/lib.rs']).includes('android-host'));
  const q = plan(['native/rust/crates/bake-host-android/src/lib.rs']);
  assert.deepEqual(q.run, ['js-build', 'rules', 'host-coupling', 'names', 'android-host', 'android-modules', 'rust', 'licenses']);
});

test('third-party notices: shipped crates, packages and the notices tool run the license check', () => {
  for (const path of [
    'native/rust/Cargo.lock',
    'native/rust/vendor/taffy/Cargo.toml',
    'native/rust/crates/bake-host-gpui/Cargo.toml',
    'packages/cli/tsdown.config.ts',
    'packages/react/package.json',
    'tools/release/third-party.ts',
    'tools/release/licenses/GPL-3.0-or-later.txt',
    'packages/cli/licenses/Apache-2.0.txt',
    'packages/cli/src/notices.ts',
    'tools/build-xcframework/build.ts',
    'tools/build-android-aar/build.ts',
    'native/android/bakenative/build.gradle.kts',
  ]) {
    assert.ok(ran([path]).includes('licenses'), path);
  }
  // The Android host's Kotlin sources ship in no npm package: no license check.
  for (const path of [
    'native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt',
    'docs/content/docs/index.mdx',
  ]) {
    assert.ok(!ran([path]).includes('licenses'), path);
  }
});

test('Android / Windows e2e tests: the e2e helpers and kotlin-api, no Apple stage', () => {
  for (const f of [
    'tests/e2e/flicker/android.e2e.ts',
    'tests/e2e/parity5/windows.e2e.ts',
    'tests/e2e/parity5/android-host.ts',
    'tests/e2e/a11y/android-tree.ts',
    'tests/e2e/android/fixtures.ts',
    'tests/e2e/android-app/net.e2e.ts',
    'tests/e2e/pipeline.android-legs.config.ts',
    'tests/e2e/pipeline.android-legs-pc.config.ts',
    'tests/e2e/pipeline.windows.config.ts',
    'tests/e2e/android-runtime-aar/consumer.e2e.ts',
    'tests/e2e/pipeline.android-aar.config.ts',
  ]) {
    assert.deepEqual(classify(f).areas, ['otherhost', 'e2e'], f);
  }
  // The one E2E config and the pipelines of other hosts run the wider JS set.
  for (const f of ['tests/e2e/e2e.config.ts', 'tests/e2e/pipeline.parity5-ios.config.ts']) {
    assert.deepEqual(classify(f).areas, ['js'], f);
  }
  assert.deepEqual(ran(['tests/e2e/parity5/android.e2e.ts']), [
    'js-build',
    'rules',
    'host-coupling',
    'brownfield',
    'names',
    'typecheck',
    'kotlin-api',
    'e2e-helpers',
  ]);
  assert.deepEqual(classify('tests/e2e/parity5/compare.ts').areas, ['js']);
  assert.deepEqual(classify('tests/e2e/parity5/ios.e2e.ts').areas, ['js']);
  assert.deepEqual(classify('packages/testing/src/adb.ts').areas, ['js', 'e2e']);
  assert.ok(ran(['packages/testing/src/adb.ts']).includes('e2e-helpers'));
  assert.ok(ran(['tests/e2e/flicker/pixels.ts']).includes('e2e-helpers'));
  assert.ok(ran(['tools/verify-app.ts']).includes('e2e-helpers'));
});

test('Android public API inventory and checker changes run the kotlin-api stage', () => {
  for (const file of [
    'native/android/kotlin-public-api.txt',
    'tools/check-kotlin-api.ts',
    'tools/kotlin-api/Inventory.java',
  ]) {
    assert.ok(ran([file]).includes('kotlin-api'), file);
  }
});

test('the app themes run the Android host tests', () => {
  for (const app of ['examples/android-brownfield', 'packages/create-bake-app/templates/base/android']) {
    for (const folder of ['values', 'values-night', 'values-v29', 'values-night-v29']) {
      const file = `${app}/app/src/main/res/${folder}/themes.xml`;
      assert.ok(ran([file]).includes('android-host'), file);
    }
  }
});

test('the Android unit tests of the apps and modules run for each of them', () => {
  for (const file of [
    'examples/android-brownfield/app/src/main/kotlin/com/bakenative/examples/brownfield/MainActivity.kt',
    'examples/android-brownfield/app/src/test/kotlin/com/bakenative/examples/brownfield/SystemBarPaddingTest.kt',
    'native/android/bakenative-demo/src/test/kotlin/com/bakenative/demo/RegistrySourcesTest.kt',
    'registry/modules/haptics/HapticsTest.kt',
  ])
    assert.ok(ran([file]).includes('android-modules'), file);
});

test('Kotlin, Android resources, the app template and the API list run the android-api stage', () => {
  for (const file of [
    'native/android/bakenative/src/main/kotlin/com/bakenative/BakeViews.kt',
    'registry/modules/haptics/Haptics.kt',
    'examples/android-brownfield/app/src/main/res/values/themes.xml',
    'packages/create-bake-app/templates/base/android/app/src/main/res/values/themes.xml',
    'tools/android-api/list.json',
    'tools/check-android-api.ts',
    'tools/check-android-dex.ts',
    'tools/android-api/consumer/build.gradle.kts',
    'native/android/bakenative/consumer-rules.pro',
  ]) {
    assert.ok(ran([file]).includes('android-api'), file);
  }
  for (const file of ['packages/react/src/index.ts', 'tests/e2e/android/app.e2e.ts']) {
    assert.ok(!ran([file]).includes('android-api'), file);
  }
});

test('Rust core: native-tools, signal-engine, signal-js, rust, apple-host, apple-text, licenses, web-virtual', () => {
  for (const crate of ['bake-core', 'bake-jsi', 'bake-host-gpui']) {
    assert.deepEqual(
      ran([`native/rust/crates/${crate}/src/lib.rs`]),
      all.filter(
        (s) =>
          ![
            'deps',
            'brownfield',
            'swift-api',
            'kotlin-api',
            'android-modules',
            'android-api',
            'docs',
            'e2e-helpers',
            'react',
            'typecheck',
          ].includes(s),
      ),
    );
  }
});

test('the release CSS linter is built once for the stages that build apps; without cargo they run without it', () => {
  const js = ['packages/core/src/build.ts'];
  assert.ok(ran(js).includes('native-tools'));
  assert.ok(ran(js).indexOf('native-tools') < ran(js).indexOf('deps'));
  // A test of `signal-js` builds a web app in its time limit: it must not compile the linter first.
  const core = ran(['native/rust/crates/bake-core/src/lib.rs']);
  assert.ok(core.includes('native-tools') && core.indexOf('native-tools') < core.indexOf('signal-js'));
  const p = plan(js, { cargo: false });
  assert.ok(p.run.includes('deps'), 'deps runs without cargo');
  assert.ok(!p.run.includes('native-tools'));
  assert.ok(!ran(['docs/content/docs/index.mdx']).includes('native-tools'), 'only for the stages that need it');
});

test('the stages that build apps or compare CSS name the native tools themselves', () => {
  // A plan for the Rust core has them in any case, because of other stages.
  for (const id of ['signal-js', 'web-virtual'])
    assert.ok(STAGES.find((s) => s.id === id)?.needs?.includes('native-tools'), id);
});

test('adapter changes run the React host and component tests without Cargo', () => {
  for (const path of ['packages/react/src/native-reconciler.js', 'packages/react/src/ui/swift-ui/index.js']) {
    assert.ok(ran([path], { cargo: false }).includes('react'), path);
  }
});

test('Apple host: swift-api, brownfield, apple-host, apple-text, not the Rust tests', () => {
  const p = plan(['native/uikit/Sources/BakeNativeRootView.swift']);
  assert.ok(p.run.includes('apple-host'));
  assert.ok(p.run.includes('apple-text'));
  assert.ok(p.run.includes('swift-api'));
  assert.ok(p.run.includes('brownfield'));
  assert.ok(ran(['native/swift-public-api.txt']).includes('swift-api'));
  assert.ok(!p.run.includes('rust') && !p.run.includes('kotlin-api'));
  assert.deepEqual(classify('native/uikit-tests/BakeNativeRootViewTests.swift').areas, ['apple']);
});

test('the Core Text backend (native/rust/apple): its own tests, which no other stage runs', () => {
  for (const f of [
    'native/rust/apple/Sources/BakeTextCoreText/BakeTextCoreText.swift',
    'native/rust/apple/Tests/BakeTextAppleTests/CacheTests.swift',
    'native/rust/apple/test.sh',
  ]) {
    assert.ok(ran([f]).includes('apple-text'), f);
  }
  assert.ok(ran(['native/rust/crates/bake-text/src/cache.rs']).includes('apple-text'));
});

test('JS files the Rust or Swift tests read count for those too', () => {
  assert.ok(ran(['packages/core/src/controls.css']).includes('rust'));
  assert.ok(ran(['packages/cli/templates/native_module.rs']).includes('rust'));
  assert.ok(ran(['packages/codegen/src/link/greenfield-windows-runtime.ts']).includes('rust'));
  assert.ok(ran(['packages/codegen/src/specs/rust.ts']).includes('rust'));
  assert.ok(ran(['packages/codegen/src/views/rust.ts']).includes('rust'));
  assert.ok(ran(['tests/fail-closed/markup-cases.json']).includes('rust'));
  assert.ok(ran(['tests/locale/cases.json']).includes('rust'));
  const addresses = ran(['tests/conformance/file-address/cases.json']);
  for (const stage of ['rust', 'android-host', 'apple-host']) assert.ok(addresses.includes(stage), stage);
  assert.ok(ran(['packages/react/src/primitives.css']).includes('rust'));
  assert.ok(ran(['packages/core/src/ui/ui.css']).includes('rust'));
  assert.ok(ran(['tools/check-cargo-outputs.ts']).includes('rust'));
  assert.ok(ran(['tools/check-native-api.ts']).includes('rust'));
  assert.ok(ran(['native/native-public-api.txt']).includes('rust'));
  assert.ok(ran(['native/hermes/BakeNativeHermes/include/bakenative_native_modules.h']).includes('rust'));
  assert.ok(ran(['native/hermes/BakeNativeHermes/include/bakenative_native_modules.h']).includes('apple-host'));
  assert.ok(ran(['packages/core/src/views/Video.native.ts']).includes('rust'));
  assert.ok(ran(['packages/cli/src/fingerprint.ts']).includes('apple-host'));
  assert.ok(ran(['docs/content/docs/guides/writing-apps.mdx']).includes('docs'));
  assert.ok(ran(['docs/content/docs/reference/support.mdx']).includes('docs'));
});

test('fail safe: unknown paths, the check itself, the lockfile, vendor, an empty or unknown diff', () => {
  for (const paths of [
    ['somewhere/new.txt'],
    ['tools/check.ts'],
    ['tools/check-plan.ts'],
    ['tools/check-process.ts'],
    ['tools/check-cache.ts'],
    ['tools/check-cache.test.ts'],
    ['pnpm-lock.yaml'],
    ['.cargo/config.toml'],
    ['vendor/hermes'],
    ['patches/octane@0.27.1.patch'],
    [],
    null,
  ]) {
    const p = plan(paths);
    assert.ok(p.full, String(paths));
    assert.deepEqual(p.run, all, String(paths));
  }
  assert.ok(plan(['docs/a.mdx', '.github/workflows/x.yml']).full);
});

test('--full and --quick', () => {
  assert.deepEqual(plan(['docs/a.mdx'], { full: true }).run, all);
  const q = plan(null, { quick: true });
  assert.ok(!q.run.includes('web-virtual'));
  assert.equal(q.skip.find((s) => s.id === 'web-virtual').why, '--quick');
});

test('without cargo, the stages that need Rust are skipped, not failed', () => {
  const p = plan(['packages/core/src/build.ts'], { cargo: false });
  for (const id of ['signal-engine', 'licenses']) assert.ok(!p.run.includes(id), id);
  assert.ok(
    p.run.includes('js-build') &&
      p.run.includes('deps') &&
      p.run.includes('brownfield') &&
      p.run.includes('web-virtual'),
  );
});

test('classify', () => {
  assert.deepEqual(classify('native\\rust\\crates\\bake-css\\src\\lib.rs').areas, ['rust']);
  assert.deepEqual(classify('native/jsi/bake_jsi.cpp').areas, ['rust']);
  assert.deepEqual(classify('native/jsi/bake_console_format.h').areas, ['rust', 'js']);
  for (const path of ['packages/cli/native/intl/bake_jsi_version.h', 'packages/cli/vendor/jsi/jsi/jsi.h'])
    assert.deepEqual(classify(path).areas, ['rust', 'js']);
  assert.deepEqual(classify('Package.swift').areas, ['apple']);
  assert.deepEqual(classify('registry/modules/clipboard/Clipboard.kt').areas, [
    'js',
    'docs',
    'otherhost',
    'android',
    'android-lint',
  ]);
  assert.deepEqual(classify('registry/modules/app-info/AppInfo.swift').areas, ['js', 'docs', 'apple']);
  assert.deepEqual(classify('registry/modules/app-info/app_info.rs').areas, ['js', 'docs', 'rust-otherhost']);
  assert.deepEqual(classify('registry/modules/app-info/AppInfo.native.ts').areas, ['js', 'docs']);
  assert.deepEqual(classify('tools/registry-module-tests.ts').areas, ['js', 'apple', 'rust-otherhost']);
  assert.deepEqual(classify('registry/README.md').areas, ['js', 'docs']);
  assert.deepEqual(classify('examples/ios-brownfield/build-octane.sh').areas, ['apple', 'js']);
});

test('benchmarks/: the quick rules only', () => {
  for (const path of ['benchmarks/ios-device/App.swift', 'benchmarks/ios-device/project.yml']) {
    assert.deepEqual(classify(path).areas, ['bench'], path);
    assert.deepEqual(ran([path]), ['js-build', 'rules', 'native-tools', 'deps', 'names'], path);
  }
  assert.deepEqual(ran(['benchmarks/results/README.md']), ['js-build', 'rules', 'names', 'docs'], 'Markdown');
});

test('after cache hits, a prerequisite runs only for the stages that still run', () => {
  const run = plan(null).run;
  const everything = new Set(run.filter((id) => !['js-build', 'native-tools', 'rust-apple'].includes(id)));
  assert.deepEqual(withoutCached(run, everything), { run: [], dropped: ['js-build', 'native-tools', 'rust-apple'] });
  const onlyApple = withoutCached(run, new Set([...everything].filter((id) => id !== 'apple-host')));
  assert.deepEqual(onlyApple.run, ['rust-apple', 'apple-host']);
  const onlyDeps = withoutCached(run, new Set([...everything].filter((id) => id !== 'deps')));
  assert.deepEqual(onlyDeps.run, ['js-build', 'native-tools', 'deps']);
  assert.deepEqual(withoutCached(run, new Set()), { run, dropped: [] }, 'nothing cached: the plan as it was');
  // A prerequisite the plan already left out (no cargo) is not brought back.
  const noCargo = plan(null, { cargo: false }).run;
  assert.ok(!withoutCached(noCargo, new Set()).run.includes('native-tools'));
});

test('stages that run Gradle in native/android never run at the same time: they share its build folder', () => {
  for (const id of ['android-host', 'android-modules', 'android-api']) {
    const stage = STAGES.find((s) => s.id === id);
    assert.ok(stage?.locks?.includes('native/android:gradle'), id);
  }
});

test('a change of one test file alone selects a stage that runs it, where there is one', () => {
  const repo = join(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'bake-plan-'));
  const stagesOf = new Map<string, Set<string>>();
  const add = (file: string, id: string) => stagesOf.set(file, (stagesOf.get(file) ?? new Set()).add(id));
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20 }).split(
    '\0',
  );
  try {
    // Some stages name a file on one system only.
    for (const platform of ['linux', 'darwin', 'win32']) {
      const out = join(dir, `${platform}.json`);
      const args = ['tools/check.ts', '--full', '--platform', platform, '--print-steps', out];
      execFileSync(process.execPath, args, { cwd: repo, stdio: 'pipe' });
      for (const [id, steps] of Object.entries(JSON.parse(readFileSync(out, 'utf8')) as StageSteps))
        for (const name of steps.flatMap((s) => testFilters(s) ?? []))
          for (const file of files) if (isJsTest(file) && file.includes(name)) add(file, id);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const file of files) {
    for (const job of CI_JOBS) if (job.native.some((r) => r.test(file))) for (const id of job.stages) add(file, id);
    if (/^native\/rust\/crates\/.*\.rs$/.test(file)) add(file, 'rust');
  }
  assert.ok(stagesOf.size > 500);
  const holes = [...stagesOf].filter(([file, ids]) => !ran([file]).some((id) => ids.has(id)));
  assert.deepEqual(
    holes.map(([file, ids]) => `${file}: only ${[...ids].join(', ')}`),
    [],
  );
});
