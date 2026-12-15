#!/usr/bin/env node
// Repository rules that used to be prose, checked over the tracked files:
//   node tools/check-repo-rules.ts [file...]   (part of pnpm check, --quick too)
// Each rule names the files it reads, the pattern that breaks it and the fix. Exit 1 on any match,
// with path:line:col [rule] and the fix. A new rule goes into RULES with a test in
// tools/check-repo-rules.test.ts (one fixture that breaks it, one look-alike that does not).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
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

/**
 * Frozen, shrink-only allowlist of pre-existing `tests/e2e/e2e.*.config.ts` files.
 * Never add to this set: the only E2E config is `tests/e2e/e2e.config.ts`. Register a new screen in
 * `tests/e2e/scenarios.ts` and put its spec under `tests/e2e/scenarios/` (every platform) or
 * `tests/e2e/platform/` (bound to some platforms) instead of creating a new config.
 */
export const LEGACY_E2E_CONFIGS = new Set([
  'tests/e2e/e2e.anchor-popover.config.ts',
  'tests/e2e/e2e.android.config.ts',
  'tests/e2e/e2e.android-aar.config.ts',
  'tests/e2e/e2e.android-brownfield.config.ts',
  'tests/e2e/e2e.bench.config.ts',
  'tests/e2e/e2e.clock.config.ts',
  'tests/e2e/e2e.close-watcher.config.ts',
  'tests/e2e/e2e.controls.config.ts',
  'tests/e2e/e2e.dialog-clicks.config.ts',
  'tests/e2e/e2e.element-api.config.ts',
  'tests/e2e/e2e.event-current-target.config.ts',
  'tests/e2e/e2e.field-focus-value.config.ts',
  'tests/e2e/e2e.first-frame.config.ts',
  'tests/e2e/e2e.first-screen.config.ts',
  'tests/e2e/e2e.flicker.config.ts',
  'tests/e2e/e2e.heading-button.config.ts',
  'tests/e2e/e2e.holo-cards.config.ts',
  'tests/e2e/e2e.holo-cards-brownfield.config.ts',
  'tests/e2e/e2e.holo-creatures.config.ts',
  'tests/e2e/e2e.inspect.config.ts',
  'tests/e2e/e2e.label-activation.config.ts',
  'tests/e2e/e2e.locales.config.ts',
  'tests/e2e/e2e.mount-listener.config.ts',
  'tests/e2e/e2e.native-view.config.ts',
  'tests/e2e/e2e.parity5.config.ts',
  'tests/e2e/e2e.pc-android.config.ts',
  'tests/e2e/e2e.popover-backdrop.config.ts',
  'tests/e2e/e2e.pretext-chat.config.ts',
  'tests/e2e/e2e.react-bouncing-balls.config.ts',
  'tests/e2e/e2e.react-coin-list.config.ts',
  'tests/e2e/e2e.react-layout.config.ts',
  'tests/e2e/e2e.react-ports.config.ts',
  'tests/e2e/e2e.react-shadcn.config.ts',
  'tests/e2e/e2e.react-shadcn-native.config.ts',
  'tests/e2e/e2e.rejudge.config.ts',
  'tests/e2e/e2e.safe-area.config.ts',
  'tests/e2e/e2e.safe-area-js.config.ts',
  'tests/e2e/e2e.screens.config.ts',
  'tests/e2e/e2e.shadcn.config.ts',
  'tests/e2e/e2e.showcase.config.ts',
  'tests/e2e/e2e.soft-keyboard.config.ts',
  'tests/e2e/e2e.text-onchange.config.ts',
  'tests/e2e/e2e.text-onchange-octane.config.ts',
  'tests/e2e/e2e.ui-sdk-showcase.config.ts',
  'tests/e2e/e2e.view-defaults.config.ts',
  'tests/e2e/e2e.web-crypto.config.ts',
  'tests/e2e/e2e.windows.config.ts',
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
    files: /^tests\/e2e\/e2e\..+\.config\.(ts|mts|js|mjs)$/,
    pattern: /^/g,
    firstLineOnly: true,
    allow: (path: string) => LEGACY_E2E_CONFIGS.has(path),
    fix:
      'The only E2E config is tests/e2e/e2e.config.ts: never create an e2e.*.config.ts file. Register the ' +
      'screen in tests/e2e/scenarios.ts and put its spec under tests/e2e/scenarios/ (runs on every platform) ' +
      'or tests/e2e/platform/ (declared with only([...], reason)), then run it with `pnpm e2e:<platform>` ' +
      '(ios, android, web, macos, windows).',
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
      for (const m of lines[i].matchAll(rule.pattern))
        out.push({ rule: rule.id, line: i + 1, column: m.index + 1, match: m[0] || path });
    }
  }
  return out;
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
  const fixes = new Map(RULES.map((r) => [r.id, r.fix]));
  for (const v of issues) console.error(`${v.file}:${v.line}:${v.column}: [${v.rule}] ${v.match}`);
  if (issues.length) {
    console.error('');
    for (const id of new Set(issues.map((v) => v.rule))) console.error(`[${id}] ${fixes.get(id)}`);
    process.exit(1);
  }
  console.log(`repository rules: ${files.length} files ok`);
}
