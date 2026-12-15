#!/usr/bin/env node
// Repository rules that used to be prose, checked over the tracked files:
//   node tools/check-repo-rules.ts [file...]   (part of pnpm check, --quick too)
// Each rule names the files it reads, the pattern that breaks it and the fix. Exit 1 on any match,
// with path:line:col [rule] and the fix. A new rule goes into RULES with a test in
// tools/check-repo-rules.test.ts (one fixture that breaks it, one look-alike that does not).
// The run over the whole repository also fails on an entry of a closed list (the E2E config, the
// legacy configs, the pipelines) that names no tracked file.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const SCRIPTS = /\.(mjs|cjs|js|ts|tsx|sh|bash|zsh|ps1|psm1|py|rb)$/;
const NATIVE_CXX = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx)$/;
const ANDROID_BUILD = /(\.gradle|\.gradle\.kts|\.kt|\.java|CMakeLists\.txt|\.cmake|\.toml|\.c|\.cc|\.cpp|\.h|\.hpp)$/;
/** Third-party sources kept as published; the rules are about our own code. */
const VENDORED = /^(vendor\/|native\/rust\/vendor\/|examples\/pretext\/src\/vendor\/)|\/node_modules\//;

// Words assembled from parts so this file and its test do not match themselves.
const w = (...parts) => parts.join('');
const PKILL = w('p', 'kill'),
  KILLALL = w('kill', 'all'),
  TASKKILL = w('task', 'kill'),
  STOP_PROCESS = w('Stop', '-Process');
const DAEMON_ENV = w('AGENT_DEVICE_', 'DAEMON_'),
  FBJNI = w('fb', 'jni'),
  JAVA_ = w('Java', '_');
const SHERMES = w('sher', 'mes'),
  COLLAPSABLE = w('collap', 'sable');
const BUILD_FILES =
  /(\.mjs|\.cjs|\.js|\.ts|\.sh|\.ps1|\.py|CMakeLists\.txt|\.cmake|\.gradle|\.gradle\.kts|Package\.swift|\.toml|\.json)$/;
const RENDERER_SOURCES = /^packages\/[^/]+\/(?!.*\.test\.)[^]*\.(ts|tsx|tsrx|mjs|js|d\.ts)$/;

/** The one E2E config: its five targets are the standard host of each platform. */
export const E2E_CONFIG = 'tests/e2e/e2e.config.ts';

/** The five commands that run it, in the root package.json. No other script is named `e2e:*`. */
export const E2E_SCRIPTS = new Set(['e2e:ios', 'e2e:android', 'e2e:web', 'e2e:macos', 'e2e:windows']);

/**
 * Frozen, shrink-only allowlist of pre-existing `tests/e2e/e2e.*.config.ts` files.
 * Never add to this set: the only E2E config is `tests/e2e/e2e.config.ts`. Register a new screen in
 * `tests/e2e/scenarios.ts` and put its spec under `tests/e2e/scenarios/` (every platform) or
 * `tests/e2e/platform/` (bound to some platforms) instead of creating a new config.
 * Remove an entry in the change that deletes or renames its file: an entry without a file fails
 * the check (listEntriesWithoutFile), so a config that is gone cannot come back unnoticed.
 */
export const LEGACY_E2E_CONFIGS = new Set<string>([]);

/**
 * Closed list of measurement pipelines: runner configs that borrow the e2e runner as a harness to
 * measure something or to check an artifact, on a host or with tooling the E2E suite does not use.
 * They are not E2E. A check of what a screen does belongs in the E2E suite (E2E_CONFIG), and no
 * `e2e:*` or `test:*` script runs a pipeline. Each entry says in one line what the pipeline measures
 * or which artifact it checks. An entry without a file fails the check (listEntriesWithoutFile).
 */
export const PIPELINE_CONFIGS = new Map([
  [
    'tests/e2e/pipeline.android-aar.config.ts',
    'the packaged Android runtime AAR, in a consumer app that depends on the AAR alone',
  ],
  [
    'tests/e2e/pipeline.android-brownfield.config.ts',
    'OS frames, logcat timings and checked-in screenshots of the Android Brownfield app',
  ],
  [
    'tests/e2e/pipeline.android-legs.config.ts',
    "the Android legs of parity5, flicker, accessibility trees, locales and the debug error overlay in the demo app's test hosts",
  ],
  [
    'tests/e2e/pipeline.android-legs-pc.config.ts',
    "the same Android legs on the Windows PC's emulator through its agent-device proxy, with lane timings",
  ],
  [
    'tests/e2e/pipeline.bench.config.ts',
    'benchmark numbers (frame times, cold start, first interaction) on attached physical devices',
  ],
  [
    'tests/e2e/pipeline.clock.config.ts',
    'the driven clock: every capture of repeated showcase runs equals the first run',
  ],
  [
    'tests/e2e/pipeline.first-frame.config.ts',
    "tap to first frame of heavy screens, from the device's own screen recording",
  ],
  [
    'tests/e2e/pipeline.first-screen.config.ts',
    'layout shift from the first screen to the first commit and to the settled update',
  ],
  [
    'tests/e2e/pipeline.flicker-ios.config.ts',
    'iOS frames from the baked first screen to the hydrated one (no flicker)',
  ],
  [
    'tests/e2e/pipeline.holo-cards-android.config.ts',
    'pixel scans of the standalone Holo Cards app on Android: printed colors after flips, no seam on a tilted card',
  ],
  [
    'tests/e2e/pipeline.inspect.config.ts',
    'the inspect transport of debug hosts: driven clock, mocked network, perf snapshot',
  ],
  ['tests/e2e/pipeline.locales.config.ts', 'the first screen of each locale and its adoption report'],
  [
    'tests/e2e/pipeline.native-view.config.ts',
    'an app-declared native view, in hosts built with it (the stock hosts do not contain it)',
  ],
  ['tests/e2e/pipeline.parity5-ios.config.ts', 'parity5 cells of the iOS Brownfield app against Chromium'],
  [
    'tests/e2e/pipeline.pretext-chat-ios.config.ts',
    "empty bands of the pretext 10k chat in the iOS Brownfield app's own captures after flings and a jump to the end",
  ],
  ['tests/e2e/pipeline.parity5-rejudge.config.ts', 'parity5 verdicts recomputed over saved cells, with no device'],
  [
    'tests/e2e/pipeline.showcase.config.ts',
    'the showcase recordings under docs/public/videos (nothing is asserted about them)',
  ],
  ['tests/e2e/pipeline.windows.config.ts', 'parity5 cells and UI Automation trees on the Windows parity host'],
]);

export const RULES = [
  {
    id: 'kill-by-pattern',
    files: SCRIPTS,
    // Case-sensitive: the commands are lowercase, and this file's own constant names must not match.
    pattern: new RegExp(
      `\\b(${PKILL}|${KILLALL})\\b|\\b${TASKKILL}(\\.exe)?\\b[^\\n]*\\/[Ii][Mm]\\b|\\b${STOP_PROCESS}\\b[^\\n]*-[Nn]ame\\b`,
      'g',
    ),
    fix:
      'Never stop processes by name or pattern: every lane on a machine shares one agent-device daemon and its ' +
      'simulators. Stop only the pids your own run started, checked by their exact command line ' +
      '(tests/e2e/agent-device-runner.ts cleanup does this for iOS runners).',
  },
  {
    id: 'agent-device-transport',
    files: SCRIPTS,
    pattern: new RegExp(`\\b${DAEMON_ENV}(TRANSPORT|SERVER_MODE)\\b\\s*(=|:)`, 'g'),
    fix:
      "Leave the shared daemon's transport and server mode unset: a client that asks for another transport " +
      'retires a healthy shared daemon (docs/content/docs/testing.mdx, "The shared agent-device daemon"). ' +
      'To experiment, use your own AGENT_DEVICE_STATE_DIR.',
  },
  {
    id: 'fbjni',
    files: ANDROID_BUILD,
    pattern: new RegExp(
      `#include\\s*[<"]${FBJNI}\\/|com\\.facebook\\.${FBJNI}|com\\.facebook\\.${FBJNI}:|\\b${FBJNI}::`,
      'g',
    ),
    fix:
      'No fbjni: app modules and native views bind Kotlin and C++ through expo/kolibri (generated from the spec); ' +
      'the core host channel uses host_jni in bake-host-android.',
  },
  {
    id: 'hand-written-jni',
    files: NATIVE_CXX,
    pattern: new RegExp(`\\b${JAVA_}[A-Za-z0-9_]+\\s*\\(`, 'g'),
    fix:
      'No hand-written JNI functions: Kotlin and C++ meet through expo/kolibri bindings generated from the spec, ' +
      "and the Rust core's JNI lives in bake-host-android/src/host_jni.rs (registered via JNI_OnLoad).",
  },
  {
    id: 'js-to-native',
    files: BUILD_FILES,
    pattern: new RegExp(`\\b${SHERMES}(\\.exe)?\\b`, 'g'),
    fix:
      'Never compile app, renderer or framework JS into the native binary (no Static Hermes, no JS-to-native ' +
      'compilation): JS shipped over the air must rebuild unchanged with an upgraded hermesc. Close JS CPU gaps by ' +
      'doing less JS work per frame (docs/content/docs/guides/packaging.mdx, "Hermes upgrades: rebuild the same JS").',
  },
  {
    id: 'view-flattening',
    files: RENDERER_SOURCES,
    pattern: new RegExp(`\\b${COLLAPSABLE}\\b`, 'g'),
    fix:
      'Every element with a box gets its own native view, and View has no prop to opt in or out of flattening: ' +
      "adoption and View refs address an element's own view. Close CPU or memory gaps with incremental restyle, " +
      'layout and commit, view reuse and less work per frame.',
  },
  {
    id: 'single-end-to-end-config',
    // tests/e2e/**/e2e*.config.*: every file named like an E2E config, in any folder, any extension.
    files: /^tests\/e2e\/(?:.+\/)?e2e[^/]*\.config\.[^/]+$/,
    pattern: /^/g,
    firstLineOnly: true,
    allow: (path: string) => path === E2E_CONFIG || LEGACY_E2E_CONFIGS.has(path),
    fix:
      'The only E2E config is tests/e2e/e2e.config.ts: never create another e2e*.config.* file under tests/e2e. ' +
      'Register the screen in tests/e2e/scenarios.ts and put its spec under tests/e2e/scenarios/ (runs on every ' +
      'platform) or tests/e2e/platform/ (declared with only([...], reason)), then run it with ' +
      '`pnpm e2e:<platform>` (ios, android, web, macos, windows). A run that measures something or checks an ' +
      'artifact is a pipeline, not E2E: see [pipeline-config-list]. When a config on LEGACY_E2E_CONFIGS is ' +
      'deleted or renamed, remove its entry in the same change.',
  },
  {
    id: 'pipeline-config-list',
    // tests/e2e/**/pipeline*.config.*: only the files PIPELINE_CONFIGS names.
    files: /^tests\/e2e\/(?:.+\/)?pipeline[^/]*\.config\.[^/]+$/,
    pattern: /^/g,
    firstLineOnly: true,
    allow: (path: string) => PIPELINE_CONFIGS.has(path),
    fix:
      'A measurement pipeline is tests/e2e/pipeline.<name>.config.ts and is named in PIPELINE_CONFIGS ' +
      '(tools/check-repo-rules.ts) with one line saying what it measures or which artifact it checks; remove ' +
      'the entry in the change that deletes the file. A pipeline is not E2E: a check of what a screen does ' +
      'goes into the E2E suite (tests/e2e/scenarios/ or tests/e2e/platform/, run with `pnpm e2e:<platform>`), ' +
      'so add a pipeline only for a measurement or an artifact the suite cannot hold.',
  },
  {
    id: 'end-to-end-script-names',
    files: /(^|\/)package\.json$/,
    // A script named e2e or test that runs a pipeline config, then any key named e2e:*.
    pattern: /"(?:e2e|test)(?::[^"\n]*)?"\s*:\s*"[^\n]*\bpipeline\.[\w-]+\.config\b|"(e2e:[^"\n]*)"\s*:/g,
    allowMatch: (path: string, match: RegExpMatchArray) => path === 'package.json' && E2E_SCRIPTS.has(match[1]),
    fix:
      'E2E runs only through the five scripts of the root package.json (e2e:ios, e2e:android, e2e:web, ' +
      'e2e:macos, e2e:windows), all on tests/e2e/e2e.config.ts: no other script in any package.json is named ' +
      'e2e:*, and no e2e or test script runs a pipeline config. Name the script of a measurement pipeline ' +
      'after what it measures (parity5:ios, flicker, pipeline:android-legs).',
  },
];

/** Every rule violation in one file's text: [{ rule, line, column, match }] (1-based). */
export function findViolations(file, text, rules = RULES) {
  const path = file.replaceAll('\\', '/');
  if (VENDORED.test(path)) return [];
  const out = [];
  const lines = text.split('\n');
  for (const rule of rules) {
    if (!rule.files.test(path)) continue;
    if (rule.allow?.(path)) continue;
    const limit = rule.firstLineOnly ? Math.min(1, lines.length) : lines.length;
    for (let i = 0; i < limit; i++) {
      for (const m of lines[i].matchAll(rule.pattern)) {
        if (rule.allowMatch?.(path, m)) continue;
        out.push({ rule: rule.id, line: i + 1, column: m.index + 1, match: m[0] || path });
      }
    }
  }
  return out;
}

/**
 * Entries of the closed lists that name no file in `files` (the tracked files that exist):
 * [{ file, rule, line, column, match }]. The lists are only as closed as they are current: an entry
 * left behind would let its file come back unnoticed.
 */
export function listEntriesWithoutFile(files) {
  const present = new Set(files.map((file) => file.replaceAll('\\', '/')));
  const lists = [
    { rule: 'single-end-to-end-config', name: 'the E2E config', paths: [E2E_CONFIG] },
    { rule: 'single-end-to-end-config', name: 'listed in LEGACY_E2E_CONFIGS', paths: [...LEGACY_E2E_CONFIGS] },
    { rule: 'pipeline-config-list', name: 'listed in PIPELINE_CONFIGS', paths: [...PIPELINE_CONFIGS.keys()] },
  ];
  return lists.flatMap(({ rule, name, paths }) =>
    paths
      .filter((path) => !present.has(path))
      .map((file) => ({ file, rule, line: 1, column: 1, match: `${name}, but no such tracked file` })),
  );
}

export const isBinary = (bytes) => bytes.subarray(0, 8192).includes(0);

export function trackedFiles(root = repo) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20 })
    .split('\0')
    .filter(Boolean);
}

/** Violations in `files` (relative to `root`): [{ file, rule, line, column, match }]. */
export function checkFiles(files, root = repo) {
  const out = [];
  for (const file of files) {
    const path = join(root, file);
    let bytes;
    try {
      if (!lstatSync(path).isFile()) continue;
      bytes = readFileSync(path);
    } catch {
      continue; // deleted in the working tree
    }
    if (isBinary(bytes)) continue;
    for (const v of findViolations(file, bytes.toString('utf8'))) out.push({ file, ...v });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const root = args.length ? process.cwd() : repo;
  const files = args.length ? args : trackedFiles();
  const issues = checkFiles(files, root);
  // Over the whole repository only: a run over named files cannot tell which listed file is missing.
  if (!args.length) issues.push(...listEntriesWithoutFile(files.filter((file) => existsSync(join(root, file)))));
  const fixes = new Map(RULES.map((r) => [r.id, r.fix]));
  for (const v of issues) console.error(`${v.file}:${v.line}:${v.column}: [${v.rule}] ${v.match}`);
  if (issues.length) {
    console.error('');
    for (const id of new Set(issues.map((v) => v.rule))) console.error(`[${id}] ${fixes.get(id)}`);
    process.exit(1);
  }
  console.log(`repository rules: ${files.length} files ok`);
}
