// Which stages of `pnpm check` (tools/check.ts) a change needs: every changed path is put in one
// or more areas, and a stage runs when the change touches one of the areas it covers. Anything
// this file cannot place runs everything (fail safe). Tests: tools/check-plan.test.ts.
//
//   area       paths (first matching rule wins)
//   full       the check itself, vendor/, patches/, the lockfile and workspace files, unknown paths
//   docs       docs/ (except the generated support list), Markdown
//   js         packages/, tests/, examples/, tools/
//   rust       native/rust/ and the files the Rust tests read from the JS side
//   apple      the SwiftPM package (Package.swift targets) and the Apple examples
//   android    Android runtime and JNI sources checked by the Gradle host tests
//   otherhost  the Android and Windows hosts (no Apple stage runs for them)
//   rust-otherhost  their Rust crates (bake-host-*, bake-text-* for Android / Windows): Rust tests too
//   bench      benchmarks/ sources no stage builds (the Expo / SwiftUI / brownfield race apps, the
//              video tools): the quick rules only (tracker ids, imports)
//   e2e        the e2e regression tests' helpers (packages/testing) and their Android /
//              Windows legs (tests/e2e: android/, android-app/, */android*, */windows*, the
//              android-legs, android-legs-pc, android-aar and windows pipeline configs): unit
//              tests and self-tests
//   licenses   the runtime builds that write notices into app outputs (the AAR's Gradle file,
//              tools/build-xcframework): the third-party notices check (the js, rust and
//              rust-otherhost areas run it too)

/** Rules, first match wins. `test` is a RegExp on the repo-relative path with forward slashes. */
export const RULES = [
  // The gate itself: a change to how stages are chosen or run is checked by running all of them.
  {
    test: /^tools\/check(-plan|-process|-cache|-cargo-dirs|-options|-program-notes)?(\.test)?\.ts$/,
    areas: ['full'],
    why: 'the check itself',
  },
  // The rust stage runs it against the Rust workspace's manifests.
  { test: /^tools\/check-cargo-outputs(\.test)?\.ts$/, areas: ['js', 'rust'], why: 'run by the rust stage' },
  // The Windows Rust embedding and consumer C API list, its checker and the C headers it reads:
  // the rust stage runs tools/check-native-api.ts.
  {
    test: /^tools\/check-native-api\.ts$|^native\/native-public-api\.txt$/,
    areas: ['js', 'rust'],
    why: 'native public API list (run by the rust stage)',
  },
  {
    test: /^native\/hermes\/BakeNativeHermes\/include\/bakenative_native_modules\.h$/,
    areas: ['apple', 'rust'],
    why: 'consumer C header (native public API list)',
  },
  // The Swift public API list and its generator: the swift-api stage.
  {
    test: /^tools\/check-swift-api(\.test)?\.ts$|^native\/swift-public-api\.txt$/,
    areas: ['apple', 'js'],
    why: 'Swift public API list',
  },
  { test: /^(vendor|patches)\//, areas: ['full'], why: 'vendored sources / patches' },
  {
    test: /^(pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json|nx\.json|project\.json|tsconfig\.json|vitest\.config\.ts|\.oxlintrc\.json|\.oxfmtrc\.json|\.npmrc|\.gitmodules|\.node-version|rust-toolchain(\.toml)?|\.cargo\/config\.toml)$/,
    areas: ['full'],
    why: 'workspace / toolchain file',
  },
  // Generated from packages/core/src/native-support.json and compared by the fail-closed test.
  {
    test: /^docs\/content\/docs\/(guides\/writing-apps|reference\/support)\.mdx$/,
    areas: ['docs', 'js'],
    why: 'native support guide and generated reference (fail-closed compares it)',
  },
  // The fail-closed test type-checks with docs/node_modules/typescript.
  { test: /^docs\/package\.json$/, areas: ['docs', 'js'], why: 'docs dependencies (fail-closed uses its typescript)' },
  { test: /^docs\/scripts\/served-registry\.ts$/, areas: ['docs', 'js'], why: 'module versions the docs site serves' },
  { test: /^docs\//, areas: ['docs'], why: 'docs site' },
  { test: /^LICENSE/, areas: [], why: 'license text' },
  // The native module registry: bake add's tests read it, the docs build serves it (registry/r).
  // android-modules runs the Kotlin tests of the modules. No stage runs their Swift and Rust tests: CI runs them in steps
  // of their own (the jobs apple-host and windows), and tools/registry-module-tests.ts by hand.
  {
    test: /^registry\/modules\/.*\.swift$/,
    areas: ['js', 'docs', 'apple'],
    why: 'registry module Swift (CI runs its tests)',
  },
  {
    test: /^registry\/modules\/.*\.rs$/,
    areas: ['js', 'docs', 'rust-otherhost'],
    why: 'registry module Rust (CI runs its tests on Windows)',
  },
  {
    test: /^registry\/modules\/.*\.kt$/,
    areas: ['js', 'docs', 'otherhost', 'android', 'android-lint'],
    why: 'registry module Kotlin (native/android/registry-modules)',
  },
  { test: /^registry\//, areas: ['js', 'docs'], why: 'native module registry (bake add, served by the docs site)' },
  {
    test: /^tools\/registry-module-tests\.ts$/,
    areas: ['js', 'apple', 'rust-otherhost'],
    why: 'the command that runs the tests of registry modules',
  },
  // Tests that a stage of another area than their folder's names.
  {
    test: /^packages\/cli\/test\/xcframework\.test\.ts$/,
    areas: ['js', 'apple'],
    why: 'test of the Apple runtime build (run by apple-host)',
  },
  {
    test: /^tests\/style-order\/(core|custom-properties)\.test\.ts$/,
    areas: ['js', 'docs'],
    why: 'style order on the built docs site (run by the docs stage)',
  },
  {
    test: /^tools\/build-android-aar\/natives\.test\.ts$/,
    areas: ['js', 'otherhost', 'android'],
    why: 'native libraries of the Android runtime (run by android-host)',
  },
  {
    test: /^tools\/build-xcframework\/build\.test\.ts$/,
    areas: ['js', 'apple', 'licenses'],
    why: 'test of the Apple runtime build (run by deps)',
  },
  { test: /\.md$/, areas: ['docs'], why: 'Markdown' },
  // Read by the Rust tests and generators (include_str!, fixtures, generated code).
  {
    test: /^(?:packages\/core\/src\/(controls\.css|batch-wire\.js|native-support\.json|views\/)|packages\/cli\/templates\/|packages\/codegen\/src\/(?:link\/greenfield-windows-runtime|specs\/rust|views\/rust)\.ts$)/,
    areas: ['js', 'rust'],
    why: 'read by the Rust tests',
  },
  { test: /^tests\/fail-closed\/markup-cases\.json$/, areas: ['js', 'rust'], why: 'read by the Rust tests' },
  // The React adapter's View and Text defaults: bake-css tests/adapter_defaults.rs resolves them.
  { test: /^packages\/react\/src\/primitives\.css$/, areas: ['js', 'rust'], why: 'read by the Rust tests' },
  // The CSS header and tab bar: bake-css tests/ui_bars.rs resolves them after those defaults.
  { test: /^packages\/core\/src\/ui\/ui\.css$/, areas: ['js', 'rust'], why: 'read by the Rust tests' },
  // The app locale cases: packages/core/src/locale.js and the Rust tests both pass them.
  { test: /^tests\/locale\/cases\.json$/, areas: ['js', 'rust'], why: 'read by the Rust tests' },
  // The `file:` addresses: the Rust, Kotlin and Swift readers and the tests of the URL standard all take them.
  {
    test: /^tests\/conformance\/file-address\/cases\.json$/,
    areas: ['js', 'rust', 'android', 'apple'],
    why: 'read by the native tests',
  },
  // Read by the Apple host tests (fingerprint parity, the norrow module schema).
  {
    test: /^(packages\/cli\/src\/fingerprint\.ts|packages\/core\/package\.json|packages\/cli\/package\.json|examples\/norrow\/native-modules\.json)$/,
    areas: ['js', 'apple'],
    why: 'read by the Apple host tests',
  },
  {
    test: /^native\/rust\/crates\/bake-host-android\//,
    areas: ['rust-otherhost', 'android'],
    why: 'Android JNI host',
  },
  // Android / Windows host crates: the Rust tests compile them, no Apple stage links them.
  {
    test: /^native\/rust\/crates\/bake-(host-windows|text-(windows|android))\//,
    areas: ['rust-otherhost'],
    why: 'Android / Windows host crate (Rust)',
  },
  // The console formatter's JS source: tests/native-console runs it under Vitest.
  {
    test: /^native\/jsi\/bake_console_format\.h$/,
    areas: ['rust', 'js'],
    why: 'native console formatter (JSI bridge + Vitest)',
  },
  { test: /^native\/jsi\//, areas: ['rust'], why: 'direct JSI C++ bridge' },
  {
    test: /^packages\/cli\/(?:native\/intl|vendor\/jsi)\//,
    areas: ['rust', 'js'],
    why: 'JSI of the Intl libraries of apps (bake-jsi compares it with the host)',
  },
  { test: /^native\/rust\//, areas: ['rust'], why: 'Rust core' },
  { test: /^(Package\.swift|Package\.resolved)$/, areas: ['apple'], why: 'SwiftPM package' },
  { test: /^native\/(uikit|uikit-tests|hermes)\//, areas: ['apple'], why: 'Apple host' },
  // The Apple runtime build writes the third-party notices into each framework.
  {
    test: /^tools\/build-xcframework\//,
    areas: ['apple', 'licenses'],
    why: 'Apple runtime build (its frameworks carry third-party notices)',
  },
  { test: /^tools\/build-rust-apple\.sh$/, areas: ['apple'], why: 'Apple host tooling' },
  { test: /^examples\/ios-brownfield\//, areas: ['apple', 'js'], why: 'Apple example host' },
  // The runtime AAR's Gradle file adds the third-party notices tools/build-android-aar writes.
  {
    test: /^native\/android\/bakenative\/build\.gradle\.kts$/,
    areas: ['otherhost', 'android', 'android-lint', 'licenses'],
    why: 'Android runtime AAR build (its third-party notices asset)',
  },
  {
    test: /^native\/android\/kotlin-public-api\.txt$/,
    areas: ['otherhost'],
    why: 'Android Kotlin public API inventory',
  },
  {
    test: /^native\/android\//,
    areas: ['otherhost', 'android', 'android-lint'],
    why: 'Android host',
  },
  {
    test: /^(examples\/android-brownfield|packages\/create-bake-app\/templates\/base\/android)\/app\/src\/main\/res\/.*themes\.xml$/,
    areas: ['js', 'otherhost', 'android', 'android-lint'],
    why: 'Android app themes (android-host checks their system parent: AppThemeParentTest)',
  },
  {
    test: /^examples\/android-brownfield\/app\/src\/(?:main\/kotlin|test|testDebug)\//,
    areas: ['otherhost', 'android', 'android-lint'],
    why: 'Android Brownfield app and its unit tests (run by android-modules)',
  },
  {
    test: /^examples\/android(-brownfield)?\/|^tools\/build-hermes\/windows\.ps1$/,
    areas: ['otherhost', 'android-lint'],
    why: 'Android / Windows host',
  },
  // The rest of benchmarks/ is not built or run by any stage (the race apps, the video tools).
  { test: /^benchmarks\//, areas: ['bench'], why: 'benchmark sources no stage builds' },
  {
    test: /^tools\/(check-kotlin-api\.ts$|kotlin-api\/)/,
    areas: ['otherhost'],
    why: 'Android Kotlin public API inventory',
  },
  {
    test: /^tools\/(check-android-(api|dex)\.ts$|android-api\/)/,
    areas: ['js', 'android-lint'],
    why: 'Android API level check (android-api)',
  },
  {
    test: /^packages\/create-bake-app\/templates\/base\/android\/app\/src\//,
    areas: ['js', 'android-lint'],
    why: 'Android app template (android-api checks its resources and debug Kotlin)',
  },
  // The Android runtime AAR: its registration table pairs the Kotlin host with the Rust core.
  {
    test: /^tools\/build-android-aar\/|^tools\/build-hermes\/android(\.sh|\/)|^tests\/android-runtime-aar\//,
    areas: ['js', 'otherhost'],
    why: 'Android runtime AAR',
  },
  // The Android and Windows legs of the measurement pipelines on the e2e runner (tests/e2e
  // pipeline.*.config.ts): they drive those hosts only.
  {
    test: /^tests\/e2e\/(android|android-app|android-runtime-aar)\/|^tests\/e2e\/[^/]+\/(android|windows)(\.e2e\.ts|-[\w-]+\.ts)$|^tests\/e2e\/pipeline\.(android-legs|android-legs-pc|android-aar|windows)\.config\.ts$/,
    areas: ['otherhost', 'e2e'],
    why: 'Android / Windows e2e tests',
  },
  { test: /^packages\/testing\//, areas: ['js', 'e2e'], why: 'e2e helpers (@bake-native/testing)' },
  { test: /^tools\/verify-app\.ts$/, areas: ['js', 'e2e'], why: 'repository app verification' },
  { test: /^(packages|tests|examples|tools)\//, areas: ['js'], why: 'JS packages, tests, examples, tools' },
];

/** Place one changed path. Returns { areas, why }; an unknown path is `full`. */
export function classify(path) {
  const p = path.replaceAll('\\', '/');
  for (const r of RULES) if (r.test.test(p)) return { areas: r.areas, why: r.why };
  return { areas: ['full'], why: 'unknown path' };
}

/**
 * The stages, in start order (the longest chains first: the scheduler starts the first ready
 * stage in this list when a slot frees). `areas`: the change areas the stage checks; `files`: paths that
 * start it whatever their area; `needs`: stages that
 * must finish first (prerequisites run whenever a stage that needs them runs, whatever changed);
 * `slow`: skipped by --quick; `prereq`: only runs for the stages that need it; `soft`: a
 * prerequisite its stages run without when it cannot run (no cargo).
 */
export const STAGES = [
  { id: 'js-build', prereq: true, title: 'build bake-native, adapters, and create-bake-app from the current sources' },
  // Repository-wide and quick, with no prerequisite: it runs whatever area a change touches and starts in
  // the first batch, so a failing stage elsewhere cannot cancel it before it reports.
  {
    id: 'rules',
    areas: ['js', 'docs', 'rust', 'apple', 'otherhost', 'rust-otherhost', 'bench', 'e2e', 'version'],
    title: 'repository rules, changesets, no tracker ids',
  },
  // Git history can change independently of worktree contents. Never cache this report.
  {
    id: 'host-coupling',
    areas: ['js', 'rust', 'apple', 'otherhost', 'rust-otherhost', 'android'],
    reportOnly: true,
    title: 'multi-host fixes and production host files touched (report only)',
  },
  // The release CSS linter `bake build` runs, built once in its own cargo target directory, so the
  // stages that build apps never wait on another stage's cargo lock. `soft`: without cargo, the
  // stages that need it run without it (bake build then reports the missing linter itself).
  {
    id: 'native-tools',
    prereq: true,
    soft: true,
    cargo: true,
    title: 'build the release CSS linter bake build uses (its own cargo target directory)',
  },
  {
    id: 'deps',
    areas: ['js', 'bench', 'version'],
    needs: ['js-build', 'native-tools'],
    title:
      'package dependency rules, imports of ignored files, app module copies, version table, fail-closed rules, check plan tests',
  },
  {
    id: 'brownfield',
    areas: ['js', 'apple', 'otherhost'],
    needs: ['js-build'],
    title: 'Brownfield Signal Engine catalog: iOS == Android == definition',
  },
  // Cheap and repository-wide: it runs whatever area a change touches.
  {
    id: 'names',
    areas: ['js', 'docs', 'rust', 'apple', 'otherhost', 'rust-otherhost', 'bench', 'e2e', 'version'],
    title: 'no legacy names or v2 regressions',
  },
  // The types of the JavaScript packages come from their built `dist`.
  {
    id: 'typecheck',
    areas: [],
    // Of the other JSON files, those that a module imports. `check-plan.test.ts` compares them with the compiler's list.
    files:
      /\.[cm]?[jt]sx?$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$|^(?:docs\/src\/data\/benchmarks|packages\/core\/src\/native-support|registry\/r\/index)\.json$/,
    needs: ['js-build'],
    title: 'types of every project (pnpm typecheck)',
  },
  {
    id: 'swift-api',
    areas: ['apple', 'js'],
    title: 'Swift public API = native/swift-public-api.txt (native/uikit/Sources)',
  },
  {
    id: 'kotlin-api',
    areas: ['otherhost', 'js'],
    title: 'Kotlin public API = native/android/kotlin-public-api.txt (com.bakenative)',
  },
  {
    id: 'android-host',
    areas: ['android', 'rust'],
    // These stages compile :bakenative in native/android, so into the same build folder.
    locks: ['native/android:gradle'],
    title: 'Android host unit and Robolectric tests',
  },
  {
    id: 'android-modules',
    areas: ['android'],
    needs: ['js-build'],
    locks: ['native/android:gradle'],
    title: 'Android unit tests of the registry modules, the demo and the Brownfield app',
  },
  {
    id: 'android-api',
    areas: ['android-lint'],
    needs: ['js-build'],
    locks: ['native/android:gradle'],
    slow: true,
    title: 'Android Lint and the dex after R8: no unguarded API above the lowest version',
  },
  {
    id: 'rust-apple',
    prereq: true,
    title: 'C header stamp + Rust core for Apple (xcframework, when its sources changed)',
  },
  {
    id: 'signal-engine',
    areas: ['js', 'rust'],
    needs: ['js-build'],
    cargo: true,
    title: 'Signal Engine: bake-core, bake-jsi (Hermes), bake-host-gpui, baked adoption, native programs',
  },
  {
    id: 'signal-js',
    areas: ['js', 'rust'],
    needs: ['js-build', 'native-tools'],
    cargo: true,
    title: 'Signal protocol, React and Octane on the mock host (no native program)',
  },
  {
    id: 'rust',
    areas: ['rust', 'rust-otherhost'],
    needs: ['js-build'],
    cargo: true,
    title: 'Rust workspace tests and native C ABI list',
  },
  { id: 'apple-host', areas: ['apple', 'rust'], needs: ['rust-apple'], title: 'Apple host tests (swift test)' },
  // native/rust/apple: the Core Text backend of bake-text (its Swift package links the Rust library
  // its test script builds with cargo). No other stage builds or runs it.
  {
    id: 'apple-text',
    areas: ['apple', 'rust'],
    cargo: true,
    title: 'Core Text backend tests (native/rust/apple/test.sh)',
  },
  { id: 'react', areas: ['js'], needs: ['js-build'], title: 'React renderer, primitives, lists and SwiftUI controls' },
  // Reads core's as-built bundle list (js-build) and resolves every toolchain package's crates with cargo.
  {
    id: 'licenses',
    areas: ['js', 'rust', 'rust-otherhost', 'licenses'],
    needs: ['js-build'],
    cargo: true,
    title: 'third-party notices: every shipped component has a license text on the allowlist',
  },
  {
    id: 'web-virtual',
    areas: ['js', 'rust'],
    needs: ['js-build', 'native-tools'],
    slow: true,
    title: 'List, CSS values and layout on the web',
  },
  {
    id: 'e2e-helpers',
    areas: ['js', 'e2e'],
    needs: ['js-build'],
    title:
      "e2e helpers: @bake-native/testing unit tests, the agent-device runner and the flicker / parity5 / a11y comparators' self-tests",
  },
  {
    id: 'docs',
    areas: ['docs'],
    needs: ['js-build'],
    locks: ['examples/app:web'],
    title: 'docs site build (pnpm docs:build)',
  },
];
export const STAGE = Object.fromEntries(STAGES.map((s) => [s.id, s]));

const list = (xs) => [...xs].join(', ') || 'none';

/**
 * Choose stages. `changed`: repo-relative paths, or null when the diff is unknown.
 * Returns { full, reason, areas, files: [{path, areas, why}], run: [ids], skip: [{id, why}] }.
 */
export function plan(changed, { full = false, quick = false, cargo = true } = {}) {
  const files = (changed ?? []).map((path) => ({ path, ...classify(path) }));
  const areas = new Set(files.flatMap((f) => f.areas));
  let reason = null;
  if (full) reason = 'full run requested (--full / BAKE_CHECK_FULL=1)';
  else if (changed == null) reason = 'the diff against the base is unknown';
  else if (changed.length === 0) reason = 'no change against the base (nothing to narrow)';
  else if (areas.has('full')) {
    const f = files.find((x) => x.areas.includes('full'));
    reason = `${f.path}: ${f.why}`;
  }
  const isFull = reason != null;
  const want = new Set<string>();
  const skip = [];
  for (const s of STAGES) {
    if (s.prereq) continue;
    if (s.slow && quick) {
      skip.push({ id: s.id, why: '--quick' });
      continue;
    }
    if (!isFull && !s.areas.some((a) => areas.has(a)) && !files.some((f) => s.files?.test(f.path))) {
      const why = s.files
        ? 'no changed file is one that it reads'
        : `checks ${list(s.areas)}; the change is ${list(areas)}`;
      skip.push({ id: s.id, why });
      continue;
    }
    want.add(s.id);
  }
  // Prerequisites of what runs.
  const add = (id) => {
    for (const n of STAGE[id].needs ?? []) {
      if (!want.has(n)) {
        want.add(n);
        add(n);
      }
    }
  };
  for (const id of [...want]) add(id);
  for (const s of STAGES) if (s.prereq && !want.has(s.id)) skip.push({ id: s.id, why: 'no stage that runs needs it' });
  // Without cargo the Rust-built stages cannot run here.
  if (!cargo) {
    for (const s of STAGES) {
      if (want.has(s.id) && s.cargo) {
        want.delete(s.id);
        skip.push({ id: s.id, why: 'cargo is unavailable' });
      }
    }
    for (const id of [...want])
      if ((STAGE[id].needs ?? []).some((n) => !want.has(n) && !STAGE[n].soft)) {
        want.delete(id);
        skip.push({ id, why: 'cargo is unavailable (prerequisite)' });
      }
  }
  const run = STAGES.filter((s) => want.has(s.id)).map((s) => s.id);
  const order = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));
  skip.sort((a, b) => order[a.id] - order[b.id]);
  return { full: isFull, reason, areas: [...areas], files, run, skip };
}

/**
 * The stages left to run when the stages in `cached` passed before on the same inputs: those drop
 * out, and so does each prerequisite no remaining stage needs. Returns { run, dropped } where
 * `dropped` lists the prerequisites that no longer run.
 */
export function withoutCached(run: readonly string[], cached: ReadonlySet<string>) {
  const need = new Set(run.filter((id) => !cached.has(id) && !STAGE[id].prereq));
  const add = (id) => {
    for (const n of STAGE[id].needs ?? [])
      if (run.includes(n) && !need.has(n)) {
        need.add(n);
        add(n);
      }
  };
  for (const id of [...need]) add(id);
  return {
    run: run.filter((id) => need.has(id)),
    dropped: run.filter((id) => !need.has(id) && !cached.has(id)),
  };
}

export function catalogShard(examples: readonly string[], shard: number): string[] {
  if (!Number.isInteger(shard) || shard < 1 || shard > 4) throw new Error('Expected shard 1 to 4');
  return examples.filter((_, index) => index % 4 === shard - 1);
}
