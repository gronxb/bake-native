#!/usr/bin/env node
// Decides which macOS (`xcode-27`) jobs in `.github/workflows/parity.yml` need to run, computes
// the macOS Hermes cache key, and checks whether that cache already exists so warm-cache runs and
// JS/web/docs-only PRs do not queue a Mac runner for `hermes` (or the downstream macOS jobs).
//
// Pure decision/matching helpers are exported so `tools/ci-parity-plan.test.ts` tests the exact
// rules invoked by `.github/workflows/parity.yml`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';
import { needsCatalogBundles } from './check-plan.ts';
import { planMain } from './ci-main-plan.ts';

export interface PathRule {
  test: RegExp;
  signalEngineAndRust: boolean;
  appleHost: boolean;
  reason: string;
}

export interface PathClassification {
  signalEngineAndRust: boolean;
  appleHost: boolean;
  reason: string | null;
}

export interface ParityDecisionInput {
  eventName: string;
  changedFiles: readonly string[] | null;
  hermesCacheHit: boolean;
  /** Set for a push to `main` whose macOS jobs a merge train already passed: the reason to skip them. */
  testedInTrain?: string;
}

export interface ParityDecision {
  signalEngineAndRust: boolean;
  appleHost: boolean;
  needsHermes: boolean;
  hermes: boolean;
  reason: string;
  matchedSignalEngine: string[];
  matchedAppleHost: string[];
}

export interface ActionsCacheEntry {
  key?: string;
  ref?: string;
  size_in_bytes?: number;
}

/**
 * Ordered path rules (first match wins), derived directly from the commands executed by
 * `hermes`, `signal-engine-and-rust`, and `apple-host` in `.github/workflows/parity.yml` and
 * `tools/check.ts`.
 *
 * Fail-closed invariant:
 * - Unknown/unclassified paths under `native/**` (except `native/android/**`) run BOTH
 *   `signal-engine-and-rust` and `apple-host`.
 * - Unknown/unclassified paths under `packages/**` and `tools/**` run `signal-engine-and-rust`.
 * - Paths outside `native/**`, `packages/**`, and `tools/**` (`examples/**`, `tests/**`,
 *   `docs/**`, `.changeset/**`, `registry/**`, etc.) skip unless explicitly listed below.
 */
export const PARITY_MACOS_RULES: readonly PathRule[] = [
  // Markdown documentation anywhere in the repository is never executed by macOS jobs.
  {
    test: /\.md$/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'Markdown documentation',
  },
  // Workflow, planner, and `pnpm check` harness shared by both macOS jobs.
  {
    test: /^(?:\.github\/workflows\/parity\.yml|\.github\/actions\/.+|tools\/ci-(?:parity|main)-plan\.ts|tools\/check(?:-plan|-process|-cache)?\.ts)$/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'parity workflow or check harness',
  },
  // Hermes build plugin & pinned SHA (affects cache key and static Apple VM linked by both jobs).
  {
    test: /^tools\/build-hermes\/(?:Package\.swift|Plugins\/)/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'Hermes Apple build plugin / pin',
  },
  // Vendored sources, patches, workspace manifests, lockfile, and Rust toolchain config.
  {
    test: /^(?:vendor|patches|\.cargo)\/|^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|tsconfig\.json|vitest\.config\.ts|rust-toolchain(?:\.toml)?)$/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'workspace / toolchain / vendored dependency',
  },
  // Android-only host sources (tested by the Linux `android` job, never by macOS jobs).
  {
    test: /^native\/android\//,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'Android-only host (tested on Linux)',
  },
  // Apple-only Swift CoreText package + C header wrapper (`apple-text` and `CBakeNativeRust`).
  {
    test: /^native\/rust\/apple\//,
    signalEngineAndRust: false,
    appleHost: true,
    reason: 'Apple CoreText Swift package and C headers',
  },
  // Non-Apple Rust workspace crates (tested by `signal-engine-and-rust`, not linked by `bake-abi`).
  {
    test: /^native\/rust\/crates\/bake-(?:host-android|host-windows|text-windows|text-android|win-probe|host-gpui|wasm|css-lint)\//,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'non-Apple Rust workspace crate',
  },
  // Shared Rust core, workspace Cargo manifests/lockfile, vendored taffy, JSI bridge, Hermes headers, native specs.
  {
    test: /^native\/(?:rust|jsi|hermes|specs)\//,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'shared Rust core / JSI / Hermes native layer',
  },
  // Core runtime (`host-runtime.js`, `signal/`, `controls.css`, `compat.json`, `dev-overlay.js`, Web APIs).
  {
    test: /^packages\/core\//,
    signalEngineAndRust: true,
    appleHost: true,
    reason: '@bake-native/core runtime and signal protocol',
  },
  // Shared parity5 font fixtures read by both `bake-host-gpui` tests and `BakeNativeKitTests` / `BakeTextAppleTests`.
  {
    test: /^tests\/e2e\/parity5\/fonts\//,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'shared parity5 font fixtures',
  },
  // Apple SwiftPM package, UIKit host/tests, and Apple CI scripts.
  {
    test: /^(?:Package\.swift|Package\.resolved|\.swiftpm\/|native\/uikit\/|native\/uikit-tests\/|tools\/build-rust-apple\.sh$|tools\/apple-boot-sim\.ts$|tools\/apple-host-tests\.ts$|packages\/cli\/(?:src|test)\/xcframework\.(?:ts|test\.ts)$)/,
    signalEngineAndRust: false,
    appleHost: true,
    reason: 'Apple host / SwiftPM / iOS Simulator tooling',
  },
  // Native C ABI list and Rust check helpers invoked by the `rust` stage.
  {
    test: /^(?:native\/native-public-api\.txt|tools\/check-native-api\.ts|tools\/check-cargo-outputs(?:\.test)?\.ts)$/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'Rust workspace / native C ABI check',
  },
  // Conformance runner, bench builder, globals-audit, and Studio WASM builder run by `signal-engine`.
  {
    test: /^(?:tools\/bench-build\.ts$|tools\/conformance\/|tools\/globals-audit(?:\.ts$|\/)|docs\/scripts\/build-studio-wasm\.ts$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'Hermes conformance / bench / Studio WASM tooling',
  },
  // Fixtures, headless tests, and examples executed by `signal-engine` / `rust`.
  {
    test: /^(?:tests\/conformance\/|tests\/fail-closed\/css\/|tests\/e2e\/(?:bake-studio|codex-relay|support\/codex-relay|react-shadcn-base)\/|examples\/(?:codex-relay|react-shadcn-base|rn-migration)\/|registry\/modules\/crypto\/)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'signal-engine / Rust test fixture or example',
  },
  // Compiler, codegen (invoked by `desktop_plugin.rs`), Vite bundler, and Octane (`signal-engine` runs Octane tests).
  {
    test: /^packages\/(?:compiler|codegen|bundler-vite|octane)\//,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'compiler / codegen / bundler / Octane native integration',
  },
  // React files directly tested by `bake-css` (`primitives.css`) or `signal-engine` (the native React host tests).
  {
    test: /^packages\/react\/src\/(?:primitives\.css$|native-reconciler\.js$|native-host\.test\.ts$|renderer(?:\.node)?\.js$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'React native signal / default stylesheet',
  },
  // CLI tests and native-bundle / Hermes / desktop-build modules executed by `signal-engine`.
  {
    test: /^packages\/cli\/(?:templates\/|test\/(?:first-screen-bake|lazy-chunks|resumable|formatjs-resumable|vite-config|native-dev)\.test\.ts$|src\/(?:build|build-bundle|build-checks|build-css|build-frames|build-hermes|build-hmr|build-modules|build-native|build-plugins|build-prefetch(?:-template|-vm)?|build-sources|build-tools|bundle-files|compat|compiler|config|desktop-[^/]+|fail-closed-plugins|native-bundle|native-chunks|native-hmr-[^/]+|plugin|toolchain|vite-config)\.ts$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'CLI native / Hermes / desktop build modules',
  },
  // Explicit safe-to-skip list for proven non-macOS `packages/**` paths (covered by Linux jobs).
  {
    test: /^packages\/(?:(?:create-bake-app|debugger-frontend|plugin-rozenite|router-core|react-router|octane-router|screens|testing|testing-react|testing-octane|toolchain-(?:linux-x64|win32-x64|darwin-x64))\/|react\/src\/|cli\/(?:cli\/|licenses\/|src\/(?:(?:devtools|symbolication)\/|(?:build-web|build-web-prefetch|web-favicon|web-preview|dev-web-client|dev-web-waiting|migrate-[^/]+|baked-inspect[^/]*|baked-style-format|mobile-android[^/]*|aar-check|android-runtime|terminal|notices|third-party|devices|dev-report|dev-shortcuts|dev-symbolicate|first-screen-report)\.ts$)))/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'proven non-macOS package path (tested on Linux)',
  },
  // Explicit safe-to-skip list for proven non-macOS `tools/**` paths (covered by Linux jobs).
  {
    test: /^tools\/(?:(?:build-android-aar|kotlin-api|oracle-mutants|perf|release)\/|build-hermes\/(?:android(?:\.sh|\/)|windows(?:\.ps1|\/)|hermesc\.ts$)|(?:doc-[^/]+|docs-[^/]+|norrow-demo-build|check-brownfield|check-changeset|check-deps|check-file-size-ratchet|check-flex-direction|check-ignored-imports|check-js-api|check-kotlin-api|check-legacy-names|check-module-copies|check-no-objc|check-no-ticket-ids|check-repo-rules|check-scaffold|check-swift-api|check-targets|check-versions|file-size-ratchet|host-coupling(?:-logic)?|rn-doctor|verify-app)\.ts$|file-size-ratchet\.json$)/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'proven non-macOS tool (tested on Linux)',
  },
  // Any `*.test.ts` file not explicitly matched by a macOS job rule above is not run on macOS.
  {
    test: /\.test\.ts$/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'unit test not executed by macOS parity jobs',
  },
  // Fail-closed catch-alls:
  // - Unknown `native/**` (outside `native/android/**`) runs BOTH `signal-engine-and-rust` and `apple-host`.
  // - Unknown `packages/**` and `tools/**` run `signal-engine-and-rust`.
  {
    test: /^native\//,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'unclassified native/ path (fail closed)',
  },
  {
    test: /^packages\//,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'unclassified packages/ path (fail closed)',
  },
  {
    test: /^tools\//,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'unclassified tools/ path (fail closed)',
  },
];

/** Normalizes slashes and strips any leading `./`. */
export function normalizePath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

/** Classifies a single repo-relative path against `PARITY_MACOS_RULES`. */
export function classifyParityPath(filePath: string): PathClassification {
  const normalized = normalizePath(filePath);
  for (const rule of PARITY_MACOS_RULES) {
    if (rule.test.test(normalized)) {
      return {
        signalEngineAndRust: rule.signalEngineAndRust,
        appleHost: rule.appleHost,
        reason: rule.reason,
      };
    }
  }
  return { signalEngineAndRust: false, appleHost: false, reason: null };
}

/**
 * Pure job-scheduling decision for the macOS jobs in `.github/workflows/parity.yml`.
 * - Non-`pull_request` events (`push` to `main`, `schedule`, `workflow_dispatch`) run both
 *   `signal-engine-and-rust` and `apple-host`, except a push that a merge train tested (`tools/ci-main-plan.ts`).
 * - `pull_request` events with unknown/empty diffs fail safe and run both.
 * - `hermes` only runs when at least one macOS job needs Hermes AND the cache missed.
 */
export function decideParityJobs({
  eventName,
  changedFiles,
  hermesCacheHit,
  testedInTrain,
}: ParityDecisionInput): ParityDecision {
  if (eventName === 'push' && testedInTrain) {
    return {
      signalEngineAndRust: false,
      appleHost: false,
      needsHermes: false,
      hermes: false,
      reason: `push: ${testedInTrain}`,
      matchedSignalEngine: [],
      matchedAppleHost: [],
    };
  }

  if (eventName !== 'pull_request') {
    const needsHermes = true;
    return {
      signalEngineAndRust: true,
      appleHost: true,
      needsHermes,
      hermes: !hermesCacheHit,
      reason: `${eventName}: always run all macOS parity jobs`,
      matchedSignalEngine: [],
      matchedAppleHost: [],
    };
  }

  if (changedFiles === null || changedFiles.length === 0) {
    const needsHermes = true;
    return {
      signalEngineAndRust: true,
      appleHost: true,
      needsHermes,
      hermes: !hermesCacheHit,
      reason: 'pull_request: changed file list unavailable or empty (fail safe)',
      matchedSignalEngine: [],
      matchedAppleHost: [],
    };
  }

  const matchedSignalEngine: string[] = [];
  const matchedAppleHost: string[] = [];

  for (const rawPath of changedFiles) {
    const normalized = normalizePath(rawPath);
    if (!normalized) continue;
    const hit = classifyParityPath(normalized);
    if (hit.signalEngineAndRust) matchedSignalEngine.push(normalized);
    if (hit.appleHost) matchedAppleHost.push(normalized);
  }

  const signalEngineAndRust = matchedSignalEngine.length > 0;
  const appleHost = matchedAppleHost.length > 0;
  const needsHermes = signalEngineAndRust || appleHost;
  const hermes = needsHermes && !hermesCacheHit;

  const reason = !needsHermes
    ? `pull_request: ${changedFiles.length} changed file(s) outside macOS parity paths (skip all macOS jobs)`
    : `pull_request: signal-engine-and-rust=${signalEngineAndRust} (${matchedSignalEngine.length}), apple-host=${appleHost} (${matchedAppleHost.length}), hermesCacheHit=${hermesCacheHit}`;

  return {
    signalEngineAndRust,
    appleHost,
    needsHermes,
    hermes,
    reason,
    matchedSignalEngine,
    matchedAppleHost,
  };
}

/** Extracts `pinnedSHA` from `tools/build-hermes/Plugins/BuildHermes/plugin.swift`. */
export function extractHermesPinnedSha(pluginSwift: string): string {
  const match = /pinnedSHA\s*=\s*"([0-9a-f]+)"/.exec(pluginSwift);
  if (!match) throw new Error('No pinnedSHA found in tools/build-hermes/Plugins/BuildHermes/plugin.swift');
  return match[1];
}

/**
 * Computes the exact `hashFiles('tools/build-hermes/Package.swift', 'tools/build-hermes/Plugins/**')`
 * digest (SHA-256 over the raw SHA-256 digests of sorted matched files).
 */
export function computeHermesPluginHash(repoRoot: string): string {
  const files: string[] = [];
  const pkgSwift = join(repoRoot, 'tools/build-hermes/Package.swift');
  if (existsSync(pkgSwift)) files.push('tools/build-hermes/Package.swift');

  const pluginsDir = join(repoRoot, 'tools/build-hermes/Plugins');
  const walk = (dir: string, relBase: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${relBase}/${entry.name}`;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) files.push(rel);
    }
  };
  walk(pluginsDir, 'tools/build-hermes/Plugins');
  files.sort();
  if (files.length === 0) throw new Error('No Hermes plugin files found under tools/build-hermes');

  const outer = createHash('sha256');
  for (const rel of files) {
    const fileDigest = createHash('sha256')
      .update(readFileSync(join(repoRoot, rel)))
      .digest();
    outer.update(fileDigest);
  }
  return outer.digest('hex');
}

/** Builds the canonical macOS ARM64 static Hermes cache key shared across parity jobs. */
export function computeHermesCacheKey(pinnedSha: string, pluginHash: string): string {
  return `hermes-${pinnedSha}-${pluginHash}-macosx-iphoneos-iphonesimulator-static-macOS-ARM64`;
}

/** Git refs whose GitHub Actions caches are restorable by the current workflow run. */
export function allowedCacheRefs(opts: { ref?: string; baseRef?: string; defaultBranch?: string }): Set<string> {
  const refs = new Set<string>();
  if (opts.ref) refs.add(opts.ref);
  if (opts.baseRef) refs.add(`refs/heads/${opts.baseRef}`);
  refs.add(`refs/heads/${opts.defaultBranch || 'main'}`);
  return refs;
}

/** Checks whether the Actions Cache API payload contains an accessible exact-key hit. */
export function hasAccessibleHermesCache(
  caches: readonly ActionsCacheEntry[],
  key: string,
  allowedRefs: ReadonlySet<string>,
): boolean {
  return caches.some(
    (entry) =>
      entry.key === key &&
      typeof entry.ref === 'string' &&
      allowedRefs.has(entry.ref) &&
      (entry.size_in_bytes === undefined || entry.size_in_bytes > 0),
  );
}

/**
 * Checks GitHub's Actions Cache API for an accessible macOS Hermes cache entry.
 * Fails safe (`hit: false`) on any missing config or API error so cold caches always build.
 */
export async function lookupHermesCache(
  opts: {
    repository?: string;
    token?: string;
    key: string;
    ref?: string;
    baseRef?: string;
    defaultBranch?: string;
    apiBaseUrl?: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{ hit: boolean; reason: string }> {
  if (!opts.repository || !opts.token) {
    return { hit: false, reason: 'missing repository or token; assuming cache miss' };
  }
  const apiBase = (opts.apiBaseUrl || 'https://api.github.com').replace(/\/$/, '');
  const url = `${apiBase}/repos/${opts.repository}/actions/caches?key=${encodeURIComponent(opts.key)}&per_page=100`;
  try {
    const res = await fetchImpl(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${opts.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!res.ok) {
      return { hit: false, reason: `Actions cache API returned HTTP ${res.status}; failing safe to miss` };
    }
    const payload = (await res.json()) as { actions_caches?: ActionsCacheEntry[] };
    const caches = Array.isArray(payload.actions_caches) ? payload.actions_caches : [];
    const refs = allowedCacheRefs({
      ref: opts.ref,
      baseRef: opts.baseRef,
      defaultBranch: opts.defaultBranch,
    });
    const hit = hasAccessibleHermesCache(caches, opts.key, refs);
    return {
      hit,
      reason: hit
        ? `Hermes cache hit in allowed scope (${[...refs].join(', ')})`
        : `Hermes cache miss (${caches.length} candidate(s) for key)`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { hit: false, reason: `Actions cache API error (${message}); failing safe to miss` };
  }
}

export type GitRunner = (args: string[]) => string;

/**
 * Computes changed files for a PR checkout.
 * Prefers `HEAD^1..HEAD` on GitHub's synthetic PR merge commit (`refs/pull/<N>/merge`), falls
 * back to `<baseSha>...<headSha>`, and returns `null` (fail safe) if git cannot resolve the diff.
 */
export function detectPrChangedFiles(opts: { baseSha?: string; headSha?: string }, runGit: GitRunner): string[] | null {
  try {
    runGit(['rev-parse', '--verify', 'HEAD^2']);
    const diff = runGit(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']);
    return diff
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    // Not a merge commit; fall back to three-dot base...head diff.
  }

  if (opts.baseSha && opts.headSha) {
    try {
      const diff = runGit(['diff', '--name-only', '--no-renames', `${opts.baseSha}...${opts.headSha}`]);
      return diff
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      return null;
    }
  }

  return null;
}

/** GET on the REST API of one repository. Throws unless the answer is a success. */
function githubApi(repository: string): (path: string) => Promise<unknown> {
  const base = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  return async (path) => {
    const res = await fetch(`${base}/repos/${repository}/${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path.split('?')[0]}`);
    return res.json();
  };
}

async function main(): Promise<void> {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const eventName = process.env.GITHUB_EVENT_NAME || 'workflow_dispatch';
  const pluginSwiftPath = join(repoRoot, 'tools/build-hermes/Plugins/BuildHermes/plugin.swift');
  const pinnedSha = extractHermesPinnedSha(readFileSync(pluginSwiftPath, 'utf8'));
  const pluginHash = process.env.HERMES_PLUGIN_HASH || computeHermesPluginHash(repoRoot);
  const hermesKey = computeHermesCacheKey(pinnedSha, pluginHash);

  const runGit: GitRunner = (args) =>
    execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

  const changedFiles =
    eventName === 'pull_request'
      ? detectPrChangedFiles({ baseSha: process.env.PR_BASE_SHA, headSha: process.env.PR_HEAD_SHA }, runGit)
      : null;

  const catalogBundles = needsCatalogBundles(changedFiles, catalogExamples(load().rows));

  // Evaluate path filters first so JS/web/docs-only PRs skip even the Hermes cache API call.
  const preliminary = decideParityJobs({ eventName, changedFiles, hermesCacheHit: false });
  const cacheLookup = preliminary.needsHermes
    ? await lookupHermesCache({
        repository: process.env.GITHUB_REPOSITORY,
        token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
        key: hermesKey,
        ref: process.env.GITHUB_REF,
        baseRef: process.env.GITHUB_BASE_REF,
        defaultBranch: process.env.GITHUB_DEFAULT_BRANCH,
        apiBaseUrl: process.env.GITHUB_API_URL,
      })
    : { hit: false, reason: 'skipped lookup (no macOS parity job needed)' };

  const main =
    eventName === 'push' && process.env.GITHUB_REPOSITORY
      ? await planMain(
          { repository: process.env.GITHUB_REPOSITORY, git: runGit, api: githubApi(process.env.GITHUB_REPOSITORY) },
          cacheLookup.hit,
        )
      : null;
  if (main) console.log(`main_macos_jobs=${main.skip ? 'skip' : 'run'} (${main.reason})`);

  const decision = decideParityJobs({
    eventName,
    changedFiles,
    hermesCacheHit: cacheLookup.hit,
    testedInTrain: main?.skip ? main.reason : undefined,
  });

  console.log(`event=${eventName}`);
  console.log(`changed_files=${changedFiles === null ? 'all' : changedFiles.length}`);
  console.log(`catalog_bundles=${catalogBundles}`);
  console.log(`signal_engine_and_rust=${decision.signalEngineAndRust}`);
  console.log(`apple_host=${decision.appleHost}`);
  console.log(`hermes_key=${hermesKey}`);
  console.log(`hermes_hit=${cacheLookup.hit} (${cacheLookup.reason})`);
  console.log(`hermes=${decision.hermes}`);
  console.log(`reason=${decision.reason}`);
  if (decision.matchedSignalEngine.length > 0) {
    console.log(`matched_signal_engine=${decision.matchedSignalEngine.slice(0, 10).join(', ')}`);
  }
  if (decision.matchedAppleHost.length > 0) {
    console.log(`matched_apple_host=${decision.matchedAppleHost.slice(0, 10).join(', ')}`);
  }

  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    const lines = [
      `catalog_bundles=${catalogBundles}`,
      `signal_engine_and_rust=${decision.signalEngineAndRust}`,
      `apple_host=${decision.appleHost}`,
      `hermes=${decision.hermes}`,
      `hermes_key=${hermesKey}`,
      `hermes_hit=${cacheLookup.hit}`,
    ];
    appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    process.exit(1);
  });
}
