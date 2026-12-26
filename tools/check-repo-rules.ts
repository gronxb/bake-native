#!/usr/bin/env node
// Repository rules that used to be prose, checked over the tracked files:
//   node tools/check-repo-rules.ts [--base <ref>] [file...]   (part of pnpm check, --quick too)
// Each rule names the files it reads, the pattern that breaks it and the fix. Exit 1 on any match,
// with path:line:col [rule] and the fix. A new rule goes into RULES with a test in
// tools/check-repo-rules.test.ts (one fixture that breaks it, one look-alike that does not).
// The run over the whole repository also fails on an entry of a closed list (the E2E config, the
// legacy configs, the pipelines, the workflow uploads, generated files, and the file-size ratchet)
// that names no tracked file, and on a registry module's Swift file that the committed Xcode project does not name.
import { FLEX_FIX, FLEX_RULE, findFlexViolations } from './check-flex-direction.ts';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FILE_SIZE_FIX,
  FILE_SIZE_RULE_ID,
  GENERATED_SOURCE_FILES,
  MAX_PROD_FILE_LINES,
  RATCHET_PATH,
  countLines,
  findFileSizeViolations,
  findRatchetRegressions,
  isProductionSourceForSizeGate,
  loadRatchet,
  normalizeRepoPath,
  parseBaseRatchetJson,
  parseRatchetJson,
  readRatchetAtMergeBase,
} from './file-size-ratchet.ts';
import {
  findModuleFolderViolations,
  MODULE_FOLDERS_FIX,
  MODULE_FOLDERS_RULE,
  MODULES_WITH_OWN_FOLDERS,
} from './module-folders.ts';
import { findUploadViolations, LISTED_WORKFLOWS, UPLOAD_FIX, UPLOAD_RULE } from './workflow-uploads.ts';
import { findUnlistedSwift, XCODE_PROJECT, XCODE_PROJECT_FIX, XCODE_PROJECT_RULE } from './xcode-project-files.ts';

export {
  FILE_SIZE_FIX,
  FILE_SIZE_RULE_ID,
  GENERATED_SOURCE_FILES,
  MAX_PROD_FILE_LINES,
  RATCHET_PATH,
  countLines,
  findFileSizeViolations,
  findRatchetRegressions,
  isProductionSourceForSizeGate,
  loadRatchet,
  normalizeRepoPath,
  parseBaseRatchetJson,
  parseRatchetJson,
  readRatchetAtMergeBase,
};

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoReal = realpathSync(repo);
export const FILE_SIZE_RATCHET = existsSync(join(repo, RATCHET_PATH))
  ? loadRatchet(repo).entries
  : new Map<string, number>();

const SCRIPTS = /\.(mjs|cjs|js|ts|tsx|sh|bash|zsh|ps1|psm1|py|rb)$/;
const NATIVE_CXX = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx)$/;
const ANDROID_BUILD = /(\.gradle|\.gradle\.kts|\.kt|\.java|CMakeLists\.txt|\.cmake|\.toml|\.c|\.cc|\.cpp|\.h|\.hpp)$/;
/** Third-party sources kept as published; the rules are about our own code. */
const VENDORED =
  /^(vendor\/|native\/rust\/vendor\/|packages\/cli\/vendor\/|examples\/pretext\/src\/vendor\/)|\/node_modules\//;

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
  COLLAPSABLE = w('collap', 'sable'),
  NATIVE_GLOBAL_PROP = w('nat', 'ive');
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
  {
    id: 'third-party-compat',
    files: /^packages\/[^/]+\/(?:src|compiler)\/(?:compat|radix)\//,
    pattern: /^/g,
    firstLineOnly: true,
    fix:
      'Never add third-party library compat layers or stand-in modules under packages/*/src/{compat,radix}/ ' +
      '(AGENTS.md "Core decoupling"). Keep framework packages limited to general-purpose, vendor-neutral ' +
      'capabilities; author UI with BakeNative primitives or standard HTML/ARIA elements.',
  },
  {
    id: 'no-global-native',
    files: /\.(js|mjs|cjs|ts|tsx|tsrx|cpp|h|swift|kt|rs|md|mdx)$/,
    allow: (file) => /(?:^|\/)CHANGELOG\.md$/.test(file) || /^tools\/check-repo-rules(?:\.test)?\.ts$/.test(file),
    pattern: new RegExp(
      `\\b(?:globalThis|global|window)\\.${NATIVE_GLOBAL_PROP}\\b|\\(globalThis\\s+as\\s+[^)]+\\)\\.${NATIVE_GLOBAL_PROP}\\b|\\bglobalThis\\s*\\[\\s*['"]${NATIVE_GLOBAL_PROP}['"]\\s*\\]|Reflect\\.get\\(\\s*globalThis\\s*,\\s*['"]${NATIVE_GLOBAL_PROP}['"]\\s*\\)|\\b${NATIVE_GLOBAL_PROP}\\.\\$views\\b`,
      'g',
    ),
    fix:
      'The retired global native proxy has been removed. Use NativeModuleRegistry / hasNative / invoke from ' +
      '@bake-native/core (backed by __bn.invokeModule and __bnAllowedModules/__bnModuleConstants), or ' +
      '__bn.invokeViewCommand / __bnViews for native view commands.',
  },
];

export const RULE_FIXES = new Map<string, string>([
  ...RULES.map((r): [string, string] => [r.id, r.fix]),
  [FLEX_RULE, FLEX_FIX],
  [UPLOAD_RULE, UPLOAD_FIX],
  [MODULE_FOLDERS_RULE, MODULE_FOLDERS_FIX],
  [XCODE_PROJECT_RULE, XCODE_PROJECT_FIX],
  [FILE_SIZE_RULE_ID, FILE_SIZE_FIX],
]);

/** Every rule violation in one file's text: [{ rule, line, column, match }] (1-based). */
export function findViolations(file, text, rules = RULES, fileSizeOptions?) {
  const path = normalizeRepoPath(file);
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
  if (rules === RULES) {
    out.push(...findFlexViolations(path, text), ...findUploadViolations(path, text));
    out.push(...findModuleFolderViolations(path, text));
  }
  if (rules === RULES || fileSizeOptions) {
    const ratchet = fileSizeOptions?.ratchet ?? FILE_SIZE_RATCHET;
    out.push(...findFileSizeViolations(path, text, { ...fileSizeOptions, ratchet }));
  }
  return out;
}

/**
 * Entries of the closed lists that name no file in `files` (the tracked files that exist):
 * [{ file, rule, line, column, match }]. The lists are only as closed as they are current: an entry
 * left behind would let its file come back unnoticed.
 */
export function listEntriesWithoutFile(files, ratchet = FILE_SIZE_RATCHET) {
  const present = new Set(files.map((file) => normalizeRepoPath(file)));
  const lists = [
    { rule: 'single-end-to-end-config', name: 'the E2E config', paths: [E2E_CONFIG] },
    { rule: 'single-end-to-end-config', name: 'listed in LEGACY_E2E_CONFIGS', paths: [...LEGACY_E2E_CONFIGS] },
    { rule: 'pipeline-config-list', name: 'listed in PIPELINE_CONFIGS', paths: [...PIPELINE_CONFIGS.keys()] },
    {
      rule: UPLOAD_RULE,
      name: 'listed in tools/workflow-uploads.ts',
      paths: LISTED_WORKFLOWS,
    },
    { rule: MODULE_FOLDERS_RULE, name: 'listed in tools/module-folders.ts', paths: [...MODULES_WITH_OWN_FOLDERS] },
    { rule: FILE_SIZE_RULE_ID, name: 'the file-size ratchet baseline', paths: [RATCHET_PATH] },
    { rule: FILE_SIZE_RULE_ID, name: 'listed in GENERATED_SOURCE_FILES', paths: [...GENERATED_SOURCE_FILES.keys()] },
    { rule: FILE_SIZE_RULE_ID, name: `listed in ${RATCHET_PATH}`, paths: [...ratchet.keys()] },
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

export function untrackedFiles(root = repo) {
  return execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  })
    .split('\0')
    .filter(Boolean);
}

function relativeInside(abs: string, dir: string): string | null {
  const rel = relative(dir, abs);
  if (rel === '') return '';
  if (rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel)) {
    return normalizeRepoPath(rel);
  }
  return null;
}

function resolveInsideDir(abs: string, dir: string, dirReal: string): string | null {
  const direct = relativeInside(abs, dir);
  if (direct !== null) return direct;
  const directReal = relativeInside(abs, dirReal);
  if (directReal !== null) return directReal;
  // Resolve only the parent directory so symlinked directory aliases resolve without dereferencing leaf file symlinks.
  const parent = dirname(abs);
  if (parent !== abs) {
    try {
      const parentRel = relativeInside(realpathSync(parent), dirReal);
      if (parentRel !== null) {
        const base = abs.slice(parent.length).replace(/^[/\\]+/, '');
        return normalizeRepoPath(parentRel ? `${parentRel}/${base}` : base);
      }
    } catch {
      // fall through
    }
  }
  try {
    return relativeInside(realpathSync(abs), dirReal);
  } catch {
    return null;
  }
}

/** Resolve a file argument into its canonical rule-matching path relative to `effectiveRoot`. */
export function canonicalPathForCheck(file: string, root: string, effectiveRoot: string): string {
  const abs = resolve(root, file);
  const effectiveReal =
    effectiveRoot === repo ? repoReal : existsSync(effectiveRoot) ? realpathSync(effectiveRoot) : effectiveRoot;
  const inside = resolveInsideDir(abs, effectiveRoot, effectiveReal);
  if (inside) return inside;
  return normalizeRepoPath(file);
}

/** Violations in `files` (relative to `root`): [{ file, rule, line, column, match }]. */
export function checkFiles(
  files,
  root = repo,
  options: {
    effectiveRoot?: string;
    ratchet?: ReadonlyMap<string, number>;
    reportMissingRatchetEntries?: boolean;
  } = {},
) {
  const effectiveRoot = options.effectiveRoot ?? root;
  const ratchet = options.ratchet ?? FILE_SIZE_RATCHET;
  const out = [];
  for (const file of files) {
    const abs = resolve(root, file);
    const canonical = canonicalPathForCheck(file, root, effectiveRoot);
    let bytes;
    try {
      // Follow symlinks with statSync so symlinking a production file or tools/file-size-ratchet.json cannot bypass checks.
      if (!statSync(abs).isFile()) continue;
      bytes = readFileSync(abs);
    } catch {
      if (options.reportMissingRatchetEntries && ratchet.has(canonical)) {
        out.push({
          file: canonical,
          rule: FILE_SIZE_RULE_ID,
          line: 1,
          column: 1,
          match: `listed in ${RATCHET_PATH}, but no such file`,
        });
      }
      continue; // deleted or broken symlink in the working tree
    }
    if (isBinary(bytes)) {
      // Do not allow hiding a NUL byte in tools/file-size-ratchet.json or a guarded source file to bypass the gate.
      if (canonical === RATCHET_PATH || isProductionSourceForSizeGate(canonical)) {
        for (const v of findFileSizeViolations(canonical, bytes.toString('utf8'), { ratchet })) {
          out.push({ file: canonical, ...v });
        }
      }
      continue;
    }
    for (const v of findViolations(canonical, bytes.toString('utf8'), RULES, { ratchet })) {
      out.push({ file: canonical, ...v });
    }
  }
  return out;
}

export function defaultBaseRef(env: NodeJS.ProcessEnv = process.env): string {
  if (env.BAKE_CHECK_BASE) return env.BAKE_CHECK_BASE;
  if (env.GITHUB_BASE_REF) return `origin/${env.GITHUB_BASE_REF}`;
  return 'origin/main';
}

export function parseCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { baseRef: string; baseRefExplicit: boolean; files: string[] } {
  let baseRef = defaultBaseRef(env);
  let baseRefExplicit = false;
  const files: string[] = [];
  let endOfOptions = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!endOfOptions && arg === '--') {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && arg === '--base') {
      const next = argv[++i];
      if (!next || next.startsWith('-')) throw new Error('--base requires a valid git ref argument');
      baseRef = next;
      baseRefExplicit = true;
    } else if (!endOfOptions && arg.startsWith('--base=')) {
      const value = arg.slice('--base='.length);
      if (!value || value.startsWith('-')) throw new Error('--base requires a valid git ref argument');
      baseRef = value;
      baseRefExplicit = true;
    } else if (!endOfOptions && arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`);
    } else {
      files.push(arg);
    }
  }
  return { baseRef, baseRefExplicit, files };
}

function findAncestorWithRatchet(startDir: string): string | null {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(join(dir, RATCHET_PATH))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function resolveEffectiveRoot(cwd: string, files: readonly string[]): string {
  if (!files.length) return repo;
  const ancestor = findAncestorWithRatchet(cwd);
  if (ancestor) {
    try {
      if (realpathSync(ancestor) === repoReal) return repo;
    } catch {
      // ignore
    }
    return ancestor;
  }
  if (resolveInsideDir(cwd, repo, repoReal) !== null) return repo;
  for (const f of files) {
    if (resolveInsideDir(resolve(cwd, f), repo, repoReal) !== null) return repo;
  }
  return cwd;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  let parsedArgs: ReturnType<typeof parseCliArgs>;
  try {
    parsedArgs = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`check-repo-rules: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  const { baseRef, baseRefExplicit, files: fileArgs } = parsedArgs;
  const root = fileArgs.length ? process.cwd() : repo;
  const effectiveRoot = resolveEffectiveRoot(root, fileArgs);
  const tracked = fileArgs.length ? [] : trackedFiles(effectiveRoot);
  const untracked = fileArgs.length ? [] : untrackedFiles(effectiveRoot);
  const files = fileArgs.length ? fileArgs : [...new Set([...tracked, ...untracked])];
  const hasRatchet = existsSync(join(effectiveRoot, RATCHET_PATH));
  const parsedRatchet = hasRatchet
    ? loadRatchet(effectiveRoot)
    : { entries: new Map<string, number>(), violations: [] };
  const ratchet = parsedRatchet.entries;

  const issues = checkFiles(files, root, {
    effectiveRoot,
    ratchet,
    reportMissingRatchetEntries: fileArgs.length > 0,
  });

  const canonicalFiles = new Set(files.map((file) => canonicalPathForCheck(file, root, effectiveRoot)));
  // Always surface ratchet schema violations if none were already emitted for RATCHET_PATH.
  if (hasRatchet && parsedRatchet.violations.length && !issues.some((v) => v.file === RATCHET_PATH)) {
    for (const v of parsedRatchet.violations) issues.push({ file: RATCHET_PATH, ...v });
  }

  // Over the whole repository only: a run over named files cannot tell which listed file is missing.
  if (!fileArgs.length) {
    const existingTracked = tracked.filter((file) => existsSync(join(root, file)));
    issues.push(...listEntriesWithoutFile(existingTracked, ratchet));
    issues.push(...findUnlistedSwift(existingTracked, readFileSync(join(root, XCODE_PROJECT), 'utf8')));
  }

  // Enforce shrink-only monotonicity against the merge-base ratchet when git history is available.
  // Fail closed when --base was explicitly requested, BAKE_CHECK_BASE is set against this repo,
  // or when CI runs full-repo checks on this repo.
  const shouldCheckBase = hasRatchet || baseRefExplicit || canonicalFiles.has(RATCHET_PATH) || !fileArgs.length;
  if (shouldCheckBase) {
    const baseResult = readRatchetAtMergeBase(effectiveRoot, baseRef);
    if (baseResult.status === 'ok') {
      if (!hasRatchet) {
        issues.push({
          file: RATCHET_PATH,
          rule: FILE_SIZE_RULE_ID,
          line: 1,
          column: 1,
          match: `${RATCHET_PATH} was deleted; it is required and shrink-only`,
        });
      } else if (parsedRatchet.violations.length === 0) {
        const checkAll = !fileArgs.length || canonicalFiles.has(RATCHET_PATH);
        issues.push(
          ...findRatchetRegressions(
            baseResult.entries,
            ratchet,
            checkAll ? undefined : { filterPaths: canonicalFiles },
          ),
        );
      }
    } else if (baseResult.status === 'no-merge-base') {
      const requireBase =
        baseRefExplicit ||
        (effectiveRoot === repo &&
          (Boolean(process.env.BAKE_CHECK_BASE) || (Boolean(process.env.CI) && !fileArgs.length)));
      if (requireBase) {
        issues.push({
          file: RATCHET_PATH,
          rule: FILE_SIZE_RULE_ID,
          line: 1,
          column: 1,
          match: `shrink-only baseline check failed: ${baseResult.reason}`,
        });
      }
    }
  }

  for (const v of issues) console.error(`${v.file}:${v.line}:${v.column}: [${v.rule}] ${v.match}`);
  if (issues.length) {
    console.error('');
    for (const id of new Set(issues.map((v) => v.rule))) console.error(`[${id}] ${RULE_FIXES.get(id)}`);
    process.exit(1);
  }
  console.log(`repository rules: ${files.length} files ok`);
}
