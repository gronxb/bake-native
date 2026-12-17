#!/usr/bin/env node
// The regression gate: run before every commit that touches native/, packages/ or tools/.
//   node tools/check.ts [--quick] [--full] [--base <ref>] [--jobs N] [--keep-going] [--plan] [--only a,b] [--no-cache]
//   (pnpm check)
//
// Stages (tools/check-plan.ts lists them with the areas they check):
//   Signal Engine (bake-core, bake-jsi, bake-host-gpui, bench-build, bake_gpui_check, Signal Engine JS/React/Octane/RN
//   tests, examples/rn-migration), Rust workspace + native C ABI check, Swift/Kotlin public API checks,
//   Signal Engine Brownfield catalog check, legacy name & v2 regression check, repo rules, dependency rules,
//   licenses, React unit tests, e2e helpers, web List, and the docs site build.
//
// Only the stages the change needs run: the paths changed since the merge base with --base
// (default origin/main, env BAKE_CHECK_BASE) are put in areas (docs, js, rust, apple, Android /
// Windows host) and a stage runs when it checks one of them. Anything unknown, the check itself,
// vendor/, patches/ and the lockfile run everything, as do --full and BAKE_CHECK_FULL=1.
//
// A stage that already passed on the same inputs is not run again (tools/check-cache.ts): its key
// is the content of the whole worktree, its steps, the toolchain and the environment, and passes
// are shared by every worktree on the machine (a fresh worktree of a commit another one checked, a
// rerun after one stage failed). --full, --only, --no-cache, BAKE_CHECK_CACHE=0 and CI (unless
// BAKE_CHECK_CACHE=<dir>) run every chosen stage; `pnpm clear:check-cache` empties it.
//
// Independent stages run in parallel, at most --jobs at a time (env BAKE_CHECK_JOBS, default 3),
// each under `nice` where there is one (BAKE_CHECK_NICE, default 10) with its output in its own log
// (.bake-check/logs, env BAKE_CHECK_LOGS); only a failed stage's log is printed. The first
// failure stops the run (--keep-going runs the rest). Every run ends with a table of stage times.
// The check's own files (logs, the Rust tool binaries, the source stamps) live in .bake-check, not
// in SwiftPM's .build, which `swift package clean` (after a C header change) may delete while
// other stages are writing. Each command runs in its own process group; every group still alive
// is stopped when the check exits for any reason (failure, exception, SIGINT / SIGTERM / SIGHUP).
// Cargo goes through sccache when it is installed (content-hashed, safe to share between
// worktrees; its cache directory comes from the sccache config or SCCACHE_DIR; BAKE_CHECK_SCCACHE=0
// turns it off). BAKE_RUST_APPLE_CACHE=<dir> shares the Apple xcframework (fat LTO, not cacheable
// by sccache) between worktrees, keyed by the content it is built from.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cacheRoot,
  passCacheDir,
  passStore,
  pruneEntries,
  stageKey,
  toolchainLines,
  worktreeFiles,
} from './check-cache.ts';
import { STAGE, STAGES, plan, withoutCached } from './check-plan.ts';
import { niceAvailable, niceCommand, noNiceNote } from './check-process.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vitest = join(repo, 'node_modules/vitest/vitest.mjs');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, fallback?: any) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const quick = flag('--quick');
const full = flag('--full') || process.env.BAKE_CHECK_FULL === '1';
const base = opt('--base', process.env.BAKE_CHECK_BASE || 'origin/main');
const jobs = Math.max(1, Number(opt('--jobs', process.env.BAKE_CHECK_JOBS || 3)) || 3);
const niceness = String(process.env.BAKE_CHECK_NICE ?? 10);
// Steps run under `nice` where it exists (Windows has it only with Git's usr\bin on PATH).
let niceFound;
const nice = () => {
  if (niceFound === undefined) {
    niceFound = niceAvailable();
    if (!niceFound) console.log(noNiceNote());
  }
  return niceFound;
};
const keepGoing = flag('--keep-going');
// A stage that runs longer than this (seconds; 0 = no limit) is stopped and fails with its log.
const stageTimeout = Number(process.env.BAKE_CHECK_STAGE_TIMEOUT ?? 1800) * 1000;
const stateDir = join(repo, '.bake-check');
const logs = resolve(repo, process.env.BAKE_CHECK_LOGS || join(stateDir, 'logs'));
/** A stamp in .bake-check, read from its old place in .build when it is not there yet (so moving
 *  it does not rebuild the xcframework once). */
const stampFile = (name) => join(stateDir, name);
const readStamp = (name) => {
  for (const f of [stampFile(name), join(repo, '.build', name)])
    if (existsSync(f)) return readFileSync(f, 'utf8').trim();
  return null;
};
const writeStamp = (name, digest) => {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stampFile(name), digest + '\n');
};
const t0 = Date.now();
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// ---------------------------------------------------------------- what changed

function changedPaths() {
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const mb = git('merge-base', 'HEAD', base);
    const tracked = git('diff', '--name-only', '--no-renames', mb).split('\n');
    const untracked = git('ls-files', '--others', '--exclude-standard').split('\n');
    return { mb, paths: [...new Set([...tracked, ...untracked].filter(Boolean))] };
  } catch {
    return { mb: null, paths: null };
  }
}

const cargoMissing = (spawnSync('cargo', ['--version'], { stdio: 'ignore' }).error as any)?.code === 'ENOENT';
const diff = full ? { mb: null, paths: null } : changedPaths();
const p = plan(diff.paths, { full, quick, cargo: !cargoMissing });
// --only a,b: just those stages (and what they need), e.g. to retry one stage.
if (opt('--only')) {
  const keep = new Set();
  const add = (id) => {
    if (!STAGE[id]) throw new Error(`--only: no stage ${id}`);
    keep.add(id);
    for (const n of STAGE[id].needs ?? []) add(n);
  };
  for (const id of opt('--only').split(',')) add(id);
  for (const id of p.run.filter((x) => !keep.has(x))) p.skip.push({ id, why: 'not in --only' });
  p.run = STAGES.map((s) => s.id).filter((id) => keep.has(id));
}

{
  const where = diff.mb ? `${base} (merge base ${diff.mb.slice(0, 10)})` : base;
  if (diff.paths) {
    console.log(
      `▸ ${diff.paths.length} changed path${diff.paths.length === 1 ? '' : 's'} since ${where}: areas ${p.areas.join(', ') || 'none'}`,
    );
    const byArea = new Map();
    for (const f of p.files) {
      const k = f.areas.join('+') || 'none';
      byArea.set(k, [...(byArea.get(k) ?? []), f.path]);
    }
    for (const [k, paths] of byArea)
      console.log(`    ${k}: ${paths.slice(0, 4).join(', ')}${paths.length > 4 ? ` (+${paths.length - 4})` : ''}`);
  }
  console.log(p.full ? `▸ every stage runs: ${p.reason}` : '▸ stages chosen from the changed paths (--full runs all)');
  for (const s of p.skip) console.log(`    skip ${s.id.padEnd(16)} ${s.why}`);
}

// ---------------------------------------------------------------- environment shared by stages

const env = { ...process.env, ...(opt('--base') ? { BAKE_CHECK_BASE: base } : {}) };
let sccache = null;
const startSccache = () => {
  if (
    process.env.BAKE_CHECK_SCCACHE !== '0' &&
    !env.RUSTC_WRAPPER &&
    spawnSync('sccache', ['--version'], { stdio: 'ignore' }).status === 0
  ) {
    env.RUSTC_WRAPPER = 'sccache';
    spawnSync('sccache', ['--start-server'], { stdio: 'ignore', env });
    const stats = () => {
      try {
        return JSON.parse(
          execFileSync('sccache', ['--show-stats', '--stats-format', 'json'], { encoding: 'utf8', env }),
        );
      } catch {
        return null;
      }
    };
    sccache = { before: stats(), stats };
    console.log(`▸ cargo through sccache (cache: ${sccache.before?.cache_location ?? '?'})`);
  }
};
// The Apple slices share no artifacts with the host workspace build of the Rust tests, so they
// get their own target directory and no stage waits on another's cargo lock.
const cargoTarget = env.CARGO_TARGET_DIR || join(repo, 'native/rust/target');
const debugBinary = (name: string) =>
  resolve(cargoTarget, 'debug', process.platform === 'win32' ? name + '.exe' : name);
// The release CSS linter (native-tools), the Studio WASM and the docs' demo builds share their own
// target directory too: short builds that never wait for the Rust tests' cargo lock.
const toolsTarget = join(cargoTarget, 'tools');
// .cargo/config.toml keeps build files in {workspace-root}/target whatever CARGO_TARGET_DIR says, and
// cargo locks that directory: these builds get a build directory of their own as well.
const toolsCargo = { CARGO_TARGET_DIR: toolsTarget, CARGO_BUILD_BUILD_DIR: join(toolsTarget, 'build') };
const STAGE_ENV = {
  'rust-apple': { CARGO_TARGET_DIR: join(cargoTarget, 'apple-xcframework') },
  'native-tools': toolsCargo,
};
/** Env for steps that run `bake build` through @bake-native/cli's nativeTool: its cargo build of the
 *  linter goes to the directory native-tools built it in (a no-op there, and no lock another stage
 *  holds). */
const lintEnv = () => toolsCargo;

// ---------------------------------------------------------------- stage steps
// A step is { label, cmd, args, env?, mustFail? } (a command) or { label, fn } (in-process work
// that may return more steps). `mustFail`: the check must catch an injected fault (exit 1 and
// FAILED on stdout).

const step = (label, cmd, args, extra = {}) =>
  cmd === vitest
    ? { label, cmd: process.execPath, args: [vitest, ...args], ...extra }
    : cmd === 'pnpm' && process.platform === 'win32'
      ? process.env.npm_execpath
        ? { label, cmd: process.execPath, args: [process.env.npm_execpath, ...args], ...extra }
        : { label, cmd: 'cmd.exe', args: ['/d', '/s', '/c', 'pnpm', ...args], ...extra }
      : { label, cmd, args, ...extra };

/** SwiftPM caches the clang modules of the C header targets (CBakeNativeRust, CBakeText) and does not
 *  always notice a header that was added or changed, so a new bake_* function is "not in scope"
 *  until the cache is cleaned. Stamp the headers' contents; when they differ, clean the packages
 *  that import them. */
function headerStamp({ log }) {
  const hash = createHash('sha256');
  const walk = (dir) => {
    for (const entry of readdirSync(join(repo, dir), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const rel = join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.h') || entry.name === 'module.modulemap')
        hash.update(rel).update(readFileSync(join(repo, rel)));
    }
  };
  if (existsSync(join(repo, 'native/rust/apple/Sources'))) walk('native/rust/apple/Sources');
  const digest = hash.digest('hex');
  const previous = readStamp('bake-c-headers.stamp');
  if (previous !== digest) {
    if (previous !== null) {
      spawnSync('swift', ['package', 'clean', '--package-path', '.'], { cwd: repo, stdio: 'ignore' });
      log('C headers changed: cleaned SwiftPM caches (.)');
    }
  }
  writeStamp('bake-c-headers.stamp', digest);
}

/** The Apple host links native/rust/artifacts/BakeNativeRust.xcframework, which cargo does not
 *  rebuild: after a Rust or schema change the Swift tests would link the old core (seen as a
 *  schema digest mismatch). Rebuild it when the Rust sources it is built from changed. */
function rustApple({ log }) {
  if (cargoMissing) return [];
  const hash = createHash('sha256');
  const walk = (rel) => {
    for (const entry of readdirSync(join(repo, rel), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const sub = join(rel, entry.name);
      if (entry.isDirectory()) {
        if (!['target', 'artifacts', 'tests', 'benches'].includes(entry.name)) walk(sub);
      } else if (/\.(rs|toml|oschema|h)$/.test(entry.name) || entry.name === 'Cargo.lock')
        hash.update(sub).update(readFileSync(join(repo, sub)));
    }
  };
  walk('native/rust');
  // bake-jsi's build.rs compiles the Hermes JSI C++ bridge (native/jsi) into the same static library,
  // and the script packs it: its changes rebuild the xcframework too.
  const walkAll = (rel) => {
    if (!existsSync(join(repo, rel))) return;
    for (const entry of readdirSync(join(repo, rel), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const sub = join(rel, entry.name);
      if (entry.isDirectory()) walkAll(sub);
      else hash.update(sub).update(readFileSync(join(repo, sub)));
    }
  };
  walkAll('native/jsi');
  hash.update('tools/build-rust-apple.sh').update(readFileSync(join(repo, 'tools/build-rust-apple.sh')));
  const digest = hash.digest('hex');
  const framework = join(repo, 'native/rust/artifacts/BakeNativeRust.xcframework');
  if (readStamp('bake-rust-apple.stamp') === digest && existsSync(framework)) {
    writeStamp('bake-rust-apple.stamp', digest);
    log('xcframework is current (sources unchanged)');
    return [];
  }
  const stampSources = () => writeStamp('bake-rust-apple.stamp', digest);
  // BAKE_RUST_APPLE_CACHE (default: rust-apple in the machine's bake-native cache, 0 turns it off):
  // a directory of built xcframeworks shared between worktrees, keyed by the content of everything
  // that goes into one (the sources above, rustc, the slices, the profile and the Hermes artifacts'
  // headers, Xcode, the flag environment), so a fresh worktree of a commit already built skips the
  // fat-LTO builds. Entries are written whole (rename) and never changed; the 8 used last are kept.
  const store =
    process.env.BAKE_RUST_APPLE_CACHE === '0'
      ? null
      : process.env.BAKE_RUST_APPLE_CACHE || join(cacheRoot(), 'rust-apple');
  let entry = null;
  if (store) {
    const key = createHash('sha256')
      .update(digest)
      .update(spawnSync('rustc', ['-vV'], { encoding: 'utf8', env }).stdout ?? '')
      .update(spawnSync('xcodebuild', ['-version'], { encoding: 'utf8' }).stdout ?? '')
      .update(`${process.env.BAKE_RUST_SLICES ?? 'ios ios-sim macos'}|${process.env.BAKE_RUST_PROFILE ?? 'release'}`);
    for (const k of [
      'RUSTFLAGS',
      'CARGO_ENCODED_RUSTFLAGS',
      'IPHONEOS_DEPLOYMENT_TARGET',
      'MACOSX_DEPLOYMENT_TARGET',
      'SDKROOT',
      'DEVELOPER_DIR',
    ])
      key.update(`|${k}=${process.env[k] ?? ''}`);
    const hermes = process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
    const walkH = (dir) => {
      if (!existsSync(dir)) return;
      for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const f = join(dir, e.name);
        if (e.isDirectory()) walkH(f);
        else if (e.name.endsWith('.h')) key.update(e.name).update(readFileSync(f));
      }
    };
    walkH(join(hermes, 'include'));
    entry = join(store, key.digest('hex').slice(0, 32), 'BakeNativeRust.xcframework');
    if (existsSync(entry)) {
      // Most recently used first when the store is pruned.
      const now = new Date();
      utimesSync(dirname(entry), now, now);
      return [
        step(`xcframework from the shared cache (${entry})`, 'sh', [
          '-c',
          'rm -rf "$1" && mkdir -p "$(dirname "$1")" && cp -R "$2" "$1"',
          'sh',
          framework,
          entry,
        ]),
        { label: 'stamp the xcframework sources', fn: stampSources },
      ];
    }
  }
  return [
    step('Rust core for Apple (tools/build-rust-apple.sh, sources changed)', 'sh', ['tools/build-rust-apple.sh']),
    { label: 'stamp the xcframework sources', fn: stampSources },
    ...(entry
      ? [
          step(`store the xcframework in the shared cache (${entry})`, 'sh', [
            '-c',
            'tmp="$(dirname "$2").tmp.$$" && rm -rf "$tmp" && mkdir -p "$tmp" && cp -R "$1" "$tmp/" && { [ -e "$(dirname "$2")" ] || mv "$tmp" "$(dirname "$2")"; }; rm -rf "$tmp"',
            'sh',
            framework,
            entry,
          ]),
          { label: 'keep the 8 xcframeworks used last in the shared cache', fn: () => pruneEntries(store, 8) },
        ]
      : []),
  ];
}

const STEPS = {
  // The same command @bake-native/cli's nativeTool runs in a source checkout (toolchain.ts).
  'native-tools': () => [
    step('release CSS linter (cargo build --release -p bake-css-lint)', 'cargo', [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      join(repo, 'native/rust/Cargo.toml'),
      '--target',
      'host-tuple',
      '-p',
      'bake-css-lint',
      '--bin',
      'bake-css-lint',
    ]),
  ],
  'signal-engine': () => [
    step('direct Rust engine & GPUI desktop host (bake-core, bake-jsi, bake-host-gpui, bake-wasm)', 'cargo', [
      'test',
      '--manifest-path',
      join(repo, 'native/rust/Cargo.toml'),
      '-p',
      'bake-core',
      '-p',
      'bake-jsi',
      '-p',
      'bake-host-gpui',
      '-p',
      'bake-wasm',
    ]),
    // Build before starting the timed tests. A nested release build can block on the
    // workspace's cargo lock. The CSS tool is built separately to keep it free of Hermes.
    step('build the Hermes host for first-screen and lazy chunk tests', 'cargo', [
      'build',
      '--manifest-path',
      'native/rust/Cargo.toml',
      '-p',
      'bake-jsi',
      '--bin',
      'bake_headless',
    ]),
    step('build the CSS checker for native bundles', 'cargo', [
      'build',
      '--manifest-path',
      'native/rust/Cargo.toml',
      '-p',
      'bake-css-lint',
    ]),
    step(
      'first screen, lazy chunks, resumable first input and OTA in Hermes',
      vitest,
      [
        'run',
        'packages/cli/test/first-screen-bake.test.ts',
        'packages/cli/test/lazy-chunks.test.ts',
        'packages/cli/test/resumable.test.ts',
        'packages/cli/test/formatjs-resumable.test.ts',
        'packages/cli/test/vite-config.test.ts',
        'packages/cli/test/native-dev.test.ts',
        '--maxWorkers=2',
      ],
      { env: { BAKE_HEADLESS: debugBinary('bake_headless'), BAKE_CSS_LINT: debugBinary('bake-css-lint') } },
    ),
    step('build direct bench bundle & baked frame', 'node', [
      'tools/bench-build.ts',
      '--out',
      join(stateDir, 'direct-bench'),
    ]),
    step('GPUI desktop offscreen check (bake_gpui_check)', 'cargo', [
      'run',
      '--manifest-path',
      join(repo, 'native/rust/Cargo.toml'),
      '-p',
      'bake-host-gpui',
      '--bin',
      'bake_gpui_check',
      '--',
      '--bundle',
      join(stateDir, 'direct-bench', 'app.js'),
      '--baked',
      join(stateDir, 'direct-bench', 'frame.baked'),
    ]),
    step('live Hermes WPT & Web-standard conformance gate (tools/conformance/run-hermes.ts)', 'node', [
      'tools/conformance/run-hermes.ts',
      '--bake-bin',
      debugBinary('bake_gpui_check'),
    ]),
    // Exercise Radix and Base UI controls on the desktop host above.
    ...(process.platform === 'darwin' || process.platform === 'win32'
      ? [
          // One run: the files build their apps in parallel, and each file's tests drive their
          // hosts concurrently (the hosts mostly wait on real-time script steps).
          step(
            'Radix controls, Base UI catalog and controls, and encrypted Codex Relay pairing on the headless desktop host',
            vitest,
            [
              'run',
              'tests/e2e/react-shadcn/gallery.headless.test.ts',
              'tests/e2e/codex-relay/desktop.headless.test.ts',
              'tests/e2e/react-shadcn-base/catalog.test.ts',
              'tests/e2e/react-shadcn-base/gallery.headless.test.ts',
              // Hosts at once per file: each holds about a third of a core.
              '--maxConcurrency=4',
            ],
            // Reuse the checker built above. Building it again waits for the concurrent release tests.
            { env: { BAKE_CSS_LINT: debugBinary('bake-css-lint') } },
          ),
        ]
      : []),
    step('direct JS/React/Octane/RN & baked adoption tests', vitest, [
      'run',
      'packages/core/src/signal/signal.test.ts',
      'packages/react/src/signal/reconciler.test.ts',
      'packages/octane/src/signal/adapter.test.ts',
      'packages/octane/src/renderer.test.ts',
      'packages/octane/src/primitives.test.ts',
    ]),
    step('RN drop-in migration example web build (examples/rn-migration)', 'node', [
      'packages/cli/dist/bake.js',
      'build',
      '--root',
      'examples/rn-migration',
      '--target',
      'web',
    ]),
    // Guards Bake Inspector whenever Rust core (bake-core/bake-css/bake-wasm) or JS signal format changes.
    step(
      'Bake Inspector Rust WASM + Playwright E2E (tests/e2e/bake-studio/web.ts)',
      'node',
      ['tests/e2e/bake-studio/web.ts'],
      // Not the workspace target: the rust stage's release tests hold its lock for minutes.
      { env: toolsCargo },
    ),
  ],
  react: () => [
    step('Router paths, params and search types', 'pnpm', [
      'exec',
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--module',
      'nodenext',
      '--target',
      'es2022',
      'packages/router-core/test/navigation.types.ts',
      'tests/e2e/router/hooks.types.ts',
    ]),
    step('React commits, React Native primitives and lists, SwiftUI controls', vitest, [
      'run',
      'packages/react/src/native-reconciler.test.ts',
      'packages/router-core/src/router.test.ts',
      'packages/router-core/src/state.test.ts',
      'packages/router-core/src/tabs.test.ts',
      'packages/react/src/primitives.test.ts',
      'packages/react/src/radix.test.ts',
      'packages/react/src/primitives.native.test.ts',
      'packages/react/src/primitives.release.test.ts',
      'packages/react/src/host-calls.test.ts',
      'packages/react/src/list.test.ts',
      'packages/react/src/ui/elements.test.ts',
      'packages/react/src/ui/swift-ui/index.test.ts',
      'tests/parity/shadcn-burndown.test.ts',
      'tests/parity/fail-closed-regression.test.ts',
    ]),
    // The live prices of the React coin list (examples/react-coin-list/src/quotes.ts).
    step('React coin list quotes', vitest, ['run', 'examples/react-coin-list/quotes.test.ts']),
    // The packs of the React Holo Cards (examples/holo-cards/react/src/packs.ts).
    step('React Holo Cards packs', vitest, ['run', 'examples/holo-cards/react/packs.test.ts']),
  ],
  'js-build': () => [
    step(
      'build @bake-native/compiler, @bake-native/codegen, @bake-native/bundler-vite, @bake-native/debugger-frontend, and bake-native',
      'pnpm',
      [
        '--filter',
        '@bake-native/compiler',
        '--filter',
        '@bake-native/codegen',
        '--filter',
        '@bake-native/bundler-vite',
        '--filter',
        '@bake-native/debugger-frontend',
        '--filter',
        'bake-native',
        '--fail-if-no-match',
        'build',
      ],
    ),
    step('build @bake-native/react, @bake-native/octane, and create-bake-app', 'pnpm', [
      '--filter',
      '@bake-native/react',
      '--filter',
      '@bake-native/octane',
      '--filter',
      'create-bake-app',
      '--fail-if-no-match',
      'build',
    ]),
  ],
  // Checks over the whole repository that every change runs, whatever it touches.
  rules: () => [
    step('Signal schema matches the Rust core', 'node', ['tools/signal-schema.ts', '--check']),
    // A change to what a published package ships carries a changeset (an empty one when users see no change).
    ...(diff.mb
      ? [
          step('a published package change has a changeset (tools/check-changeset.ts)', 'node', [
            'tools/check-changeset.ts',
            '--base',
            diff.mb,
          ]),
        ]
      : []),
    // One vitest run for the repository-wide rules:
    // - the Signal ABI and changeset rules;
    // - rules that were prose, one table (tools/check-repo-rules.ts): no killing by name, the shared
    //   agent-device daemon's transport, no fbjni or hand-written JNI, no JS compiled to native
    //   code, no view flattening props;
    // - LF in every checkout, core.autocrlf=true too (.gitattributes): generated files == their
    //   generator (tools/line-endings.test.ts);
    // - no tracker ids in tracked files (the tracker is private; tools/check-no-ticket-ids.ts).
    step('Signal ABI, changeset rules, repository rules, line endings, no tracker ids', vitest, [
      'run',
      'tools/signal-schema.test.ts',
      'tools/check-changeset.test.ts',
      'tools/check-repo-rules.test.ts',
      'tools/line-endings.test.ts',
      'tools/check-no-ticket-ids.test.ts',
    ]),
  ],
  // Package dependency rules: no test tool or bundler is a dependency or peer of a published
  // package; octane is a required peer. And this file's stage selection (tools/check-plan.ts).
  deps: () => [
    // One vitest run for the repository scanners:
    // - package dependency rules (tools/check-deps.ts), this check's plan, pass cache and processes;
    // - the runtime xcframework's source merge (no xcframework build runs in pnpm check);
    // - no Objective-C (Swift ⇄ C++ interop only): no .m / .mm / Podfile, and no @objc, #selector,
    //   NSClassFromString or NSObject subclass outside the allow list (tools/check-no-objc.ts);
    // - no tracked source under examples/*/src or packages/*/src imports a git-ignored file (a
    //   vendor/ copy), which passes here and breaks in every clone (tools/check-ignored-imports.ts);
    // - the repository's apps keep their registry modules as the registry ships them: a fix to a
    //   module reaches every copy (tools/check-module-copies.ts).
    step(
      'dependency rules, check plan, xcframework source merge, no Objective-C, no ignored imports, module copies',
      vitest,
      [
        'run',
        'tools/check-deps.test.ts',
        'tools/check-plan.test.ts',
        'tools/check-cache.test.ts',
        'tools/check-process.test.ts',
        'tools/build-xcframework/build.test.ts',
        'tools/check-no-objc.test.ts',
        'tools/check-ignored-imports.test.ts',
        'tools/check-module-copies.test.ts',
      ],
    ),
    step('@bake-native/core public API (tools/check-js-api.ts)', 'node', ['tools/check-js-api.ts']),
    // The version table (packages/core/compat.json) vs the packages, the Hermes pin
    // and the toolchain packages; bake build's fail-closed check against it.
    step(
      'version table (tools/check-versions.ts)',
      vitest,
      ['run', 'tools/check-versions.test.ts', 'packages/cli/test/compat.test.ts'],
      { env: lintEnv() },
    ),
    // One vitest run for the package unit tests: bake build's fail-closed checks (@bake-native/compiler)
    // on their own (markup, globals, SwiftUI, element API and dialog rules, and the support data they
    // read), the compiler, the Vite bundler adapter, the DevTools frontend, Rozenite plugin and CDP
    // CLI, and the codegen package.
    step(
      'fail-closed rules, SSOT sync, conformance manifest, globals-audit, compiler, Vite adapter, DevTools / Rozenite / CDP, codegen unit tests',
      vitest,
      [
        'run',
        'packages/cli/test/fail-closed.test.ts',
        'packages/cli/test/fail-closed-support-sync.test.ts',
        'tools/conformance/manifest.test.ts',
        'tools/globals-audit.test.ts',
        'tools/globals-audit/surface-audit.test.ts',
        'packages/compiler/test',
        'packages/bundler-vite/test',
        'packages/debugger-frontend/test',
        'packages/plugin-rozenite/test',
        'packages/cli/test/devtools-cdp.test.ts',
        'packages/cli/test/cdp-cli.test.ts',
        'packages/codegen/test',
      ],
    ),
    step('globals-audit support list & design doc sync (tools/globals-audit.ts --no-probe --check)', 'node', [
      'tools/globals-audit.ts',
      '--no-probe',
      '--check',
    ]),
    step('property-based oracle suites (vitest.oracle.config.ts)', vitest, [
      'run',
      '--config',
      'vitest.oracle.config.ts',
    ]),
  ],
  // The iOS and Android Brownfield apps list one Signal Engine catalog (examples/brownfield-catalog.json):
  // no list of their own, the same rows on both, their generated catalogs (when built) == it.
  brownfield: () => [
    step(
      'Brownfield catalog: iOS == Android == the definition (tools/check-brownfield.ts), Android --extra rows',
      vitest,
      ['run', 'tools/check-brownfield.test.ts', 'examples/android-brownfield/extra-rows.test.ts'],
    ),
  ],
  // No names from before the rename or v2 suffixes (tools/check-legacy-names.ts) in tracked files.
  names: () => [
    step('no legacy names or v2 regressions (tools/check-legacy-names.ts)', vitest, [
      'run',
      'tools/check-legacy-names.test.ts',
    ]),
  ],
  // The Swift public API of BakeNativeKit (native/uikit/Sources) is the reviewed list.
  'swift-api': () => [
    step('Swift public API = native/swift-public-api.txt (tools/check-swift-api.ts)', vitest, [
      'run',
      'tools/check-swift-api.test.ts',
    ]),
  ],
  // The Kotlin public API of the Signal Engine Android host (com.bakenative) is the reviewed list.
  'kotlin-api': () => [
    step('Kotlin public API = native/android/kotlin-public-api.txt (tools/check-kotlin-api.ts)', 'node', [
      'tools/check-kotlin-api.ts',
      '--if-available',
    ]),
  ],
  'android-host': () => [
    step('Android JNI methods and AAR registration table', vitest, ['run', 'tools/build-android-aar/natives.test.ts']),
    step('Android host unit and Robolectric tests', 'sh', [
      'native/android/gradlew',
      '--project-dir',
      'native/android',
      ':bakenative:testDebugUnitTest',
    ]),
  ],
  // The third-party notices of every published package (AGENTS.md "Releasing"): each component the
  // packages ship (core's bundled npm packages and assets, each toolchain's crates, the Rust standard
  // library, Hermes and its externals, the C/C++ runtimes) has a license text and a license on the
  // allowlist; and of app outputs (the runtimes they contain: guides/packaging.mdx).
  licenses: () => [
    step('third-party notices: license expressions, rendering (tools/release/third-party.test.ts)', vitest, [
      'run',
      'tools/release/third-party.test.ts',
    ]),
    // What bake build writes into an app's outputs: the bundle's packages, the app's entries, each
    // output's layout and the check that its notices list what it contains (packages/cli/test/notices.test.ts);
    // the runtimes those outputs contain (Apple frameworks, the Android AAR, a Windows host).
    step(
      'third-party notices of app outputs (packages/cli/test/notices.test.ts, tools/release/runtime-notices.test.ts)',
      vitest,
      ['run', 'packages/cli/test/notices.test.ts', 'tools/release/runtime-notices.test.ts'],
    ),
    step('third-party notices: every published package (tools/release/third-party.ts --check)', 'node', [
      'tools/release/third-party.ts',
      '--check',
    ]),
  ],
  rust: () => [
    // A cdylib lib with other targets is built twice into one unhashed file (a timing-dependent
    // "multiple different versions of crate" failure): caught from the manifests, before cargo runs.
    step('no lib shares its file name between two cargo builds (tools/check-cargo-outputs.ts)', vitest, [
      'run',
      'tools/check-cargo-outputs.test.ts',
    ]),
    // The Direct C ABI and consumer C headers == native/native-public-api.txt;
    // after a reviewed change: node tools/check-native-api.ts --write.
    step('Native C ABI and consumer headers = native/native-public-api.txt (tools/check-native-api.ts)', 'node', [
      'tools/check-native-api.ts',
    ]),
    // The Direct Rust workspace (bake-core, bake-jsi, bake-host-gpui, bake-host-android, bake-css, bake-text, bake-svg).
    // Uses `unit-perf` (opt-level 2, no fat LTO) so CI and local checks avoid shipping fat-LTO link cost/disk bloat.
    step('Rust workspace tests (cargo test --profile unit-perf --workspace)', 'cargo', [
      'test',
      '--manifest-path',
      'native/rust/Cargo.toml',
      '--profile',
      'unit-perf',
      '--workspace',
      '-q',
    ]),
  ],
  'rust-apple': () => [
    { label: 'C header stamp', fn: headerStamp },
    { label: 'xcframework sources stamp', fn: rustApple },
  ],
  'apple-host': () => [
    step('iOS framework has numerical bundle versions (App Store Connect)', vitest, [
      'run',
      'packages/cli/test/xcframework.test.ts',
    ]),
    step('Apple host tests', 'swift', ['test']),
  ],
  'apple-text': () => [step('Core Text backend tests (native/rust/apple)', 'sh', ['native/rust/apple/test.sh'])],
  // The e2e regression tests' own pieces, with no device: targets, providers, the adb fixture,
  // the Windows engine server's mapping (packages/testing), the Android e2e helpers, and
  // the comparators the tests call (flicker pixels, parity5 judge, the a11y projection) failing
  // on what they must catch.
  'e2e-helpers': () => [
    step('@bake-native/testing unit tests (targets, providers, adb fixture, Windows engine)', vitest, [
      'run',
      'packages/testing/src/index.test.ts',
      'packages/testing/src/windows-engine.test.ts',
      'packages/testing/src/windows/',
      'packages/testing/src/stage0.test.ts',
      'packages/testing/src/simctl.test.ts',
      'tests/e2e/scenarios.test.ts',
      'tests/e2e/mobile-run.test.ts',
      'tests/e2e/android/android.test.ts',
      'tests/e2e/parity5/app-stamp.test.ts',
      'tests/e2e/parity5/platform-status.test.ts',
      'tests/e2e/android-brownfield/stress-stage.test.ts',
      'tests/e2e/android-brownfield/zoom-frames.test.ts',
      'tests/e2e/pretext-chat/coverage.test.ts',
    ]),
    step('flicker pixel diff self-test', 'node', ['tests/e2e/flicker/pixels.ts', '--selftest']),
    step('agent-device runner self-test (session lock, runner identity, shared daemon env)', 'node', [
      'tests/e2e/agent-device-runner.ts',
      'selftest',
    ]),
    step('parity5 comparator self-test', 'node', ['tests/e2e/parity5/compare.ts', '--selftest']),
    step('a11y projection self-test', 'node', ['tests/e2e/parity5/a11y-hosts.ts', '--selftest']),
  ],
  'web-virtual': () => [
    step('build tests/virtual (web)', 'node', [
      'packages/cli/dist/bake.js',
      'build',
      '--root',
      'tests/virtual',
      '--target',
      'web',
    ]),
    step('List on the web (WebKit scroll positions)', 'node', ['tests/parity/virtual-web.ts']),
  ],
  docs: () => [
    // Its Studio WASM and demo app builds use cargo: the tools target, not the one the Rust tests lock.
    step(
      'docs site build (pnpm docs:build)',
      'pnpm',
      ['--filter', '@bake-native/docs', '--fail-if-no-match', 'build'],
      {
        env: toolsCargo,
      },
    ),
    step('Bake Inspector Playwright E2E (tests/e2e/bake-studio/web.ts)', 'node', [
      'tests/e2e/bake-studio/web.ts',
      '--skip-wasm-build',
    ]),
  ],
};

// ---------------------------------------------------------------- pass cache

const cacheDir = full || opt('--only') ? null : passCacheDir(process.env, flag('--no-cache'));
const passes = cacheDir ? passStore(cacheDir) : null;
const toolchain = passes ? toolchainLines(repo, process.env) : [];
/** The key of each stage that can be cached, on the worktree as it is now. */
const stageKeys = (ids) => {
  const files = worktreeFiles(repo);
  return new Map(
    ids
      .filter((id) => !STAGE[id].prereq && process.env.BAKE_CHECK_FAIL_STAGE !== id)
      .map((id) => [id, stageKey({ id, steps: STEPS[id](), inputs: files, toolchain, repo })]),
  );
};
let keys = new Map();
const cached = new Map();
if (passes) {
  try {
    keys = stageKeys(p.run);
    for (const [id, key] of keys) {
      const hit = passes.get(id, key);
      if (hit) cached.set(id, hit);
    }
  } catch (e) {
    console.log(`▸ pass cache unavailable (${e.message.split('\n')[0]}); every chosen stage runs`);
    keys = new Map();
  }
  if (cached.size) {
    // A prerequisite runs only for the stages that still run.
    const left = withoutCached(p.run, new Set(cached.keys()));
    for (const id of left.dropped) p.skip.push({ id, why: 'every stage that needs it passed before (cached)' });
    p.run = left.run;
    const ago = (at) => {
      const m = Math.round((Date.now() - Date.parse(at)) / 60_000);
      return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
    };
    console.log(`▸ passed before on the same inputs (${cacheDir}; --no-cache runs them):`);
    for (const [id, hit] of cached) console.log(`    cached ${id.padEnd(16)} ${ago(hit.at)} in ${hit.worktree}`);
  }
}
console.log(`▸ run (${p.run.length}, ${jobs} at a time): ${p.run.join(', ') || 'nothing'}`);
if (flag('--plan')) process.exit(0);
// Several stages reach cargo indirectly (bake build's tools, the docs' Studio WASM, build scripts).
if (p.run.length) startSccache();
rmSync(logs, { recursive: true, force: true });
mkdirSync(logs, { recursive: true });

// ---------------------------------------------------------------- runner

const children = new Set<any>();
/** Every process group a step started (the step's pid): stopped at exit, whatever ends the run,
 *  so a build script's own children (cargo, xcodebuild) never outlive the check. */
const groups = new Set<number>();

/** Runs one command step, output appended to the stage log (stdout kept when `keep`). Resolves
 *  to the exit status (and the stdout). */
function spawnLogged(s, log, keep = false, stageEnv = {}, own = new Set<any>()): Promise<any> {
  return new Promise((done) => {
    const [cmd, args] = niceCommand(s.cmd, s.args, { niceness, nice: nice() });
    const child = spawn(cmd, args, {
      cwd: repo,
      env: { ...env, ...stageEnv, ...s.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    if (child.pid) groups.add(child.pid);
    children.add(child);
    own.add(child);
    let out = '';
    child.stdout.on('data', (d) => {
      if (!keep) log.write(d);
      if (s.mustFail || keep) out += d;
    });
    child.stderr.on('data', (d) => log.write(d));
    child.on('error', (e) => {
      log.write(`\n${e.message}\n`);
    });
    child.on('close', (code, signal) => {
      children.delete(child);
      own.delete(child);
      if (s.mustFail) {
        const caught = code === 1 && /FAILED/.test(out);
        log.write(caught ? '\n(caught, as it must be)\n' : `\nNOT CAUGHT: exit ${code}\n`);
        done({ code: caught ? 0 : 1 });
      } else done({ code: signal ? 128 : (code ?? 1), out });
    });
  });
}

async function runStage(id, state) {
  const file = join(logs, `${id}.log`);
  const log = createWriteStream(file);
  const write = (s) => log.write(s);
  const started = Date.now();
  let status = 'ok';
  const own = new Set<any>();
  let timedOut = false;
  const timer =
    stageTimeout > 0
      ? setTimeout(() => {
          timedOut = true;
          write(`\n✗ stage timed out after ${secs(stageTimeout)} (BAKE_CHECK_STAGE_TIMEOUT)\n`);
          for (const c of own) {
            try {
              process.kill(-c.pid, 'SIGKILL');
            } catch {}
          }
        }, stageTimeout)
      : null;
  try {
    const queue = STEPS[id]();
    // Self-test of the runner: BAKE_CHECK_FAIL_STAGE=<id> adds a failing step to that stage.
    if (process.env.BAKE_CHECK_FAIL_STAGE === id)
      queue.push(step('injected failure (BAKE_CHECK_FAIL_STAGE)', 'sh', ['-c', 'echo "injected failure"; exit 1']));
    while (queue.length) {
      if (state.stopping) {
        status = 'cancelled';
        break;
      }
      const s = queue.shift();
      const st = Date.now();
      write(`\n▸ ${s.label}\n`);
      let code = 0;
      if (s.fn) {
        const capture = async (cmd, args) => {
          write(`$ ${cmd} ${args.join(' ')}\n`);
          const r = await spawnLogged({ cmd, args }, log, true, STAGE_ENV[id], own);
          if (r.code !== 0) throw new Error(`${cmd} exited with ${r.code}`);
          return r.out;
        };
        try {
          const more = await s.fn({ log: (m) => write(m + '\n'), capture });
          if (Array.isArray(more)) queue.unshift(...more);
        } catch (e) {
          write(`${e.stack ?? e}\n`);
          code = 1;
        }
      } else {
        write(`$ ${s.cmd} ${s.args.join(' ')}\n`);
        code = (await spawnLogged(s, log, false, STAGE_ENV[id], own)).code;
      }
      write(`◂ ${code === 0 ? 'ok' : `FAILED (exit ${code})`} ${secs(Date.now() - st)}  ${s.label}\n`);
      if (code !== 0) {
        status = timedOut ? 'TIMEOUT' : state.stopping ? 'cancelled' : 'FAILED';
        break;
      }
    }
  } catch (e) {
    write(`${e.stack ?? e}\n`);
    status = 'FAILED';
  }
  if (timer) clearTimeout(timer);
  await new Promise((r) => log.end(r));
  return { id, status, ms: Date.now() - started, start: started - t0, log: file };
}

const state = { stopping: false };
const results = new Map();
const pending = [...p.run];
const running = new Map();
const heldLocks = new Set();
const ready = (id) =>
  (STAGE[id].needs ?? []).every((n) => !p.run.includes(n) || results.get(n)?.status === 'ok') &&
  (STAGE[id].locks ?? []).every((l) => !heldLocks.has(l));
const blocked = (id) => (STAGE[id].needs ?? []).some((n) => results.has(n) && results.get(n).status !== 'ok');

const stopAll = () => {
  state.stopping = true;
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGTERM');
    } catch {}
  }
};
/** Stops every process group still alive: SIGTERM, up to 2 s for them to go, then SIGKILL.
 *  Synchronous, so it also runs from the 'exit' handler. */
const killGroups = () => {
  const alive = () =>
    [...groups].filter((g) => {
      try {
        process.kill(-g, 0);
        return true;
      } catch {
        groups.delete(g);
        return false;
      }
    });
  let left = alive();
  if (!left.length) return;
  for (const g of left) {
    try {
      process.kill(-g, 'SIGTERM');
    } catch {}
  }
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && (left = alive()).length; i++) Atomics.wait(nap, 0, 0, 100);
  for (const g of left) {
    try {
      process.kill(-g, 'SIGKILL');
    } catch {}
  }
};
process.on('exit', killGroups);
for (const [sig, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as [NodeJS.Signals, number][])
  process.on(sig, () => {
    stopAll();
    process.exit(code);
  });
for (const ev of ['uncaughtException', 'unhandledRejection']) {
  process.on(ev, (e) => {
    console.error(`✗ check.ts crashed (${ev}): ${e?.stack ?? e}`);
    stopAll();
    process.exit(1);
  });
}

await new Promise<void>((finish) => {
  const pump = () => {
    for (let i = 0; i < pending.length; i++) {
      const id = pending[i];
      if (state.stopping) {
        results.set(id, { id, status: 'not run', ms: 0 });
        pending.splice(i--, 1);
        continue;
      }
      if (blocked(id)) {
        results.set(id, { id, status: 'blocked', ms: 0 });
        pending.splice(i--, 1);
        continue;
      }
      if (running.size >= jobs || !ready(id)) continue;
      pending.splice(i--, 1);
      for (const l of STAGE[id].locks ?? []) heldLocks.add(l);
      console.log(`▸ ${id.padEnd(16)} started  (${STAGE[id].title})`);
      const promise = runStage(id, state).then((r) => {
        running.delete(id);
        for (const l of STAGE[id].locks ?? []) heldLocks.delete(l);
        results.set(id, r);
        console.log(`${r.status === 'ok' ? '✓' : '✗'} ${id.padEnd(16)} ${r.status} (${secs(r.ms)})`);
        if (r.status === 'FAILED' || r.status === 'TIMEOUT') {
          let tail;
          try {
            tail = readFileSync(r.log, 'utf8').split('\n').slice(-80).join('\n');
          } catch (e) {
            tail = `(log unreadable: ${e.message})`;
          }
          console.log(`──── ${id} failed: last lines of ${r.log} ────\n${tail}\n──── end of ${id} ────`);
          if (!keepGoing) stopAll();
        }
        pump();
      });
      running.set(id, promise);
    }
    if (!running.size && !pending.length) finish();
  };
  pump();
});

// A pass is stored only when the stage's inputs are what they were when the run started.
if (passes && keys.size) {
  const passed = [...results.values()].filter((r) => r.status === 'ok' && keys.has(r.id)).map((r) => r.id);
  if (passed.length) {
    try {
      const after = stageKeys(passed);
      const commit = diff.mb
        ? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
        : undefined;
      for (const id of passed)
        if (after.get(id) === keys.get(id))
          passes.put(id, keys.get(id), {
            at: new Date().toISOString(),
            worktree: repo,
            commit,
            ms: results.get(id).ms,
          });
        else console.log(`▸ ${id}: its inputs changed during the run; its pass is not cached`);
      passes.prune();
    } catch (e) {
      console.log(`▸ could not store passes (${e.message.split('\n')[0]})`);
    }
  }
}

// ---------------------------------------------------------------- summary

const total = Date.now() - t0;
const rows = STAGES.map((s) => {
  if (cached.has(s.id)) return [s.id, 'cached', '-', `passed ${cached.get(s.id).at} in ${cached.get(s.id).worktree}`];
  const r = results.get(s.id);
  if (r) return [s.id, r.status, r.ms ? secs(r.ms) : '-', r.start != null ? `+${secs(r.start)}` : '-'];
  const sk = p.skip.find((x) => x.id === s.id);
  return [s.id, 'skipped', '-', sk ? sk.why : ''];
});
const w = [0, 1, 2].map((i) => Math.max(...rows.map((r) => r[i].length), ['stage', 'result', 'time'][i].length));
console.log(`\n${'stage'.padEnd(w[0])}  ${'result'.padEnd(w[1])}  ${'time'.padStart(w[2])}  started / why skipped`);
for (const r of rows) console.log(`${r[0].padEnd(w[0])}  ${r[1].padEnd(w[1])}  ${r[2].padStart(w[2])}  ${r[3]}`);
const busy = [...results.values()].reduce((a, r) => a + (r.ms ?? 0), 0);
console.log(
  `${'total'.padEnd(w[0])}  ${''.padEnd(w[1])}  ${secs(total).padStart(w[2])}  (stage time ${secs(busy)}, ${jobs} at a time; logs ${logs})`,
);
if (sccache?.before) {
  const a = sccache.before.stats,
    b = sccache.stats()?.stats;
  if (a && b) {
    const n = (s, k) => Object.values<any>(s[k]?.counts ?? {}).reduce((x, y) => x + y, 0) || 0;
    const hits = n(b, 'cache_hits') - n(a, 'cache_hits'),
      misses = n(b, 'cache_misses') - n(a, 'cache_misses');
    console.log(
      `sccache this run: ${hits} hits, ${misses} misses, ${(b.compile_requests ?? 0) - (a.compile_requests ?? 0)} compile requests (server totals, other users included)`,
    );
  }
}
const failed = [...results.values()].filter((r) => r.status !== 'ok');
if (failed.length) {
  console.log(`✗ check failed: ${failed.map((r) => `${r.id} (${r.status})`).join(', ')}`);
  process.exit(1);
}
console.log('✓ check passed');
