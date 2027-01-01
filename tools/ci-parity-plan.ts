#!/usr/bin/env node
// Decides which macOS (`xcode-27`) jobs of `.github/workflows/macos.yml` need to run, computes the macOS
// Hermes cache key, and checks whether that cache already exists, so a run with a warm cache does not queue a
// Mac runner for `hermes`.
//
// On a push to `main` a job runs only when a file it depends on changed since the last commit on which it ran
// and passed (`tools/ci-macos-green.ts`).
//
// Pure decision/matching helpers are exported so `tools/ci-parity-plan.test.ts` tests the exact
// rules invoked by the workflow.
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { githubApi, type GitRunner, lines, repoRoot, runGit } from './ci-github.ts';
import { hermesInputsHash } from './ci-hermes-inputs.ts';
import { type LastResult, type MacosJob, readLastResults } from './ci-macos-green.ts';

export interface PathRule {
  test: RegExp;
  signalEngineAndRust: boolean;
  appleHost: boolean;
  reason: string;
}

export interface PathClassification {
  signalEngineAndRust: boolean;
  appleHost: boolean;
  reason: string;
}

/** The files that changed since a job last passed, or why it must run whatever changed. */
export type JobBase = { readonly changedFiles: readonly string[]; readonly since: string } | { readonly run: string };

export interface JobDecision {
  readonly run: boolean;
  readonly reason: string;
}

export interface ActionsCacheEntry {
  key?: string;
  ref?: string;
  size_in_bytes?: number;
}

/**
 * Ordered path rules (first match wins), derived directly from the commands executed by
 * `hermes`, `signal-engine-and-rust`, and `apple-host` in `.github/workflows/macos.yml` and
 * `tools/check.ts`.
 *
 * Fail-closed invariant: a path that no rule names runs a job.
 * - Unknown paths under `packages/**` and `tools/**` run `signal-engine-and-rust`.
 * - Every other unknown path runs BOTH jobs, also a new folder or file at the root.
 * - Only paths that a rule names as not read by a macOS job skip. `tools/ci-macos-files.test.ts` compares the
 *   rules with the files that the jobs' tests read.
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
    test: /^(?:\.github\/workflows\/macos\.yml|\.github\/actions\/.+|tools\/ci-(?:parity-plan|hermes-inputs|macos-green|github)\.ts|tools\/check(?:-plan|-process|-cache|-cargo-dirs)?\.ts)$/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'macOS workflow or check harness',
  },
  // Hermes build plugin, our Intl code & pinned SHA (affects cache key and static Apple VM linked by both jobs).
  {
    test: /^tools\/build-hermes\/(?:Package\.swift|(?:Plugins|intl)\/)/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'Hermes Apple build plugin / Intl code / pin',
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
    test: /^packages\/core\/(?!src\/signal\/(?:signal|properties|input-props)\.test\.ts$)/,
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
  // Fixtures that the Rust and the Swift tests read, and the CLI files behind the Apple framework build.
  {
    test: /^(?:tests\/(?:fixtures|locale)\/|tests\/conformance\/(?:css\/media-queries|file-address\/cases)\.json$|packages\/cli\/(?:package\.json|src\/(?:xcframework|package-root|package-entry|packaged-swift)\.ts)$)/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'fixture or CLI module used by both macOS jobs',
  },
  // `apple-host` runs the Swift tests of the registry modules, `signal-engine` builds crypto.
  {
    test: /^(?:registry\/modules\/crypto\/(?:module\.json|[\w.]+\.(?:swift|native\.ts))$|packages\/codegen\/(?:package\.json$|src\/(?!.*\.test\.ts$)))/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'registry module Swift tests / codegen, used by both macOS jobs',
  },
  {
    test: /^(?:registry\/modules\/[\w-]+\/(?:module\.json|[\w.]+\.(?:swift|native\.ts))$|tools\/registry-module-tests\.ts$|packages\/codegen\/test\/app-directories-cases\.ts$)/,
    signalEngineAndRust: false,
    appleHost: true,
    reason: 'Swift tests of the registry modules',
  },
  // Named compiler imports of xcframework.ts and packaged-swift.ts, including their dependencies.
  {
    test: /^packages\/compiler\/(?:package\.json|src\/(?:bundle-compat|host-members|package-root)\.ts)$/,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'compiler input to the Apple framework build',
  },
  // Apple SwiftPM package, UIKit host/tests, and Apple CI scripts.
  {
    test: /^(?:Package\.swift|Package\.resolved|\.swiftpm\/|native\/uikit\/|native\/uikit-tests\/|examples\/codex-relay\/assets\/fonts\/GeistMono-Regular\.ttf$|tools\/build-rust-apple\.sh$|tools\/apple-boot-sim\.ts$|tools\/apple-host-tests\.ts$|packages\/cli\/test\/xcframework\.test\.ts$)/,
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
    test: /^(?:tools\/bench-build\.ts$|tools\/conformance\/|tools\/globals-audit(?:\.ts$|\/))/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'Hermes conformance / bench tooling',
  },
  // Fixtures, headless tests, and examples executed by `signal-engine` / `rust`.
  {
    test: /^(?:tests\/conformance\/|tests\/(?:native-programs|native-dialogs|page-visibility|modal-dialog|visual-viewport)\/|tests\/e2e\/desktop-issues\.test\.ts$|tests\/fail-closed\/(?:css\/|(?!.*\.test\.ts$)[^/]+\.ts$)|tests\/e2e\/(?:bake-studio|codex-relay|support\/codex-relay|react-shadcn-base(?!\/catalog\.test\.ts$))\/|examples\/(?:codex-relay|react-shadcn-base|rn-migration|streaming-chat)\/|registry\/modules\/crypto\/|tests\/registry-modules\/native\/(?:app-info|network)\/)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'signal-engine / Rust test fixture or example',
  },
  // Compiler, codegen (invoked by `desktop_plugin.rs`), Vite bundler, and Octane (`signal-engine` builds Octane apps).
  {
    test: /^packages\/(?:compiler|codegen|bundler-vite|octane)\/(?!.*\.test\.ts$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'compiler / codegen / bundler / Octane native integration',
  },
  // The tables that Chromium gave for the place of a `List`. The Rust core, GPUI and iOS tests read them.
  {
    test: /^docs\/design\/list-place\//,
    signalEngineAndRust: true,
    appleHost: true,
    reason: 'tables of the List place',
  },
  // The docs site: `signal-engine` builds it for the Bake Inspector test, and `bake-wasm` loads the committed
  // samples. Its pages, pictures and videos are built and checked on Linux.
  {
    test: /^docs\/(?:src\/|scripts\/|public\/studio\/|[^/]+\.(?:json|jsonc|ts)$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'docs site code / Studio samples',
  },
  // The tests of these packages that `signal-engine` runs.
  {
    test: /^packages\/cli\/test\/(?:first-screen-bake|greenfield-mac|lazy-chunks|vite-config|native-dev)\.test\.ts$/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'package test run by signal-engine',
  },
  // `signal-engine` builds and runs apps with the whole CLI, for native and the web, and the React package.
  {
    test: /^packages\/(?:react\/|screens\/|cli\/(?!licenses\/))(?!.*\.test\.ts$)/,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'React / screens / CLI, used by the native program tests',
  },
  // Explicit safe-to-skip list for proven non-macOS `packages/**` paths (covered by Linux jobs).
  {
    test: /^packages\/(?:(?:create-bake-app|debugger-frontend|plugin-rozenite|router-core|react-router|octane-router|testing|testing-react|testing-octane|toolchain-(?:linux-x64|win32-x64|darwin-x64))\/|cli\/licenses\/)/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'proven non-macOS package path (tested on Linux)',
  },
  // Explicit safe-to-skip list for proven non-macOS `tools/**` paths (covered by Linux jobs).
  {
    test: /^tools\/(?:(?:build-android-aar|kotlin-api|oracle-mutants|perf|release)\/|build-hermes\/(?:android(?:\.sh|\/)|windows(?:\.ps1|\/)|hermesc\.ts$)|(?:doc-[^/]+|docs-[^/]+|norrow-demo-build|check-brownfield|check-changeset|check-deps|check-file-size-ratchet|check-flex-direction|check-ignored-imports|check-js-api|check-kotlin-api|check-legacy-names|check-module-copies|check-no-objc|check-no-ticket-ids|check-repo-rules|check-scaffold|check-swift-api|check-targets|check-versions|file-size-ratchet|ci-(?:gate|linux-plan|main-plan)|host-coupling(?:-logic)?|rn-doctor|verify-app)\.ts$|file-size-ratchet\.json$)/,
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
  // Folders and root files that no macOS job reads, apart from the paths named above.
  {
    test: /^(?:(?:\.agents|\.changeset|\.claude|\.github|\.styleseed|benchmarks|docs|examples|registry|tests)\/|(?:\.gitattributes|\.gitignore|\.mcp\.json|\.oxfmtrc\.json|\.oxlintrc\.json|LICENSE|nx\.json|project\.json|skills-lock\.json|vitest\.oracle\.config\.ts)$)/,
    signalEngineAndRust: false,
    appleHost: false,
    reason: 'not read by a macOS job',
  },
  {
    test: /^(?:packages|tools)\//,
    signalEngineAndRust: true,
    appleHost: false,
    reason: 'unclassified packages/ or tools/ path (fail closed)',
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
  return { signalEngineAndRust: true, appleHost: true, reason: 'unclassified path (fail closed)' };
}

/**
 * Pure decision for one macOS job. The daily run and a run by hand always run it. A push runs it unless the
 * files it depends on are the ones of its last green commit.
 */
export function decideMacosJob(eventName: string, job: MacosJob, base: JobBase): JobDecision {
  if (eventName !== 'push') return { run: true, reason: `${eventName} runs every job` };
  if ('run' in base) return { run: true, reason: base.run };
  const hits = base.changedFiles.filter((file) => {
    const { signalEngineAndRust, appleHost } = classifyParityPath(file);
    return job === 'apple-host' ? appleHost : signalEngineAndRust;
  });
  const more = hits.length > 5 ? ` and ${hits.length - 5} more` : '';
  return hits.length
    ? { run: true, reason: `changed since ${base.since}: ${hits.slice(0, 5).join(', ')}${more}` }
    : { run: false, reason: `no file it depends on changed since ${base.since}` };
}

/** Compares HEAD with the last commit on which the job passed. A red last result runs the job again. */
export function jobBase(last: LastResult, git: GitRunner): JobBase {
  if ('unknown' in last) return { run: last.unknown };
  const where = `${last.commit.slice(0, 9)} (${last.source})`;
  if (!last.passed) return { run: `it was red on ${where}` };
  return {
    changedFiles: lines(git(['diff', '--name-only', '--no-renames', last.commit, 'HEAD'])),
    since: `it passed on ${where}`,
  };
}

/** Extracts `pinnedSHA` from `tools/build-hermes/Plugins/BuildHermes/plugin.swift`. */
export function extractHermesPinnedSha(pluginSwift: string): string {
  const match = /pinnedSHA\s*=\s*"([0-9a-f]+)"/.exec(pluginSwift);
  if (!match) throw new Error('No pinnedSHA found in tools/build-hermes/Plugins/BuildHermes/plugin.swift');
  return match[1];
}

/** Builds the canonical macOS ARM64 static Hermes cache key shared across parity jobs. */
export function computeHermesCacheKey(pinnedSha: string, inputsHash: string): string {
  return `hermes-${pinnedSha}-${inputsHash}-macosx-iphoneos-iphonesimulator-static-macOS-ARM64`;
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

async function main(): Promise<void> {
  const eventName = process.env.GITHUB_EVENT_NAME || 'workflow_dispatch';
  const repository = process.env.GITHUB_REPOSITORY ?? '';
  const pluginSwiftPath = join(repoRoot, 'tools/build-hermes/Plugins/BuildHermes/plugin.swift');
  const pinnedSha = extractHermesPinnedSha(readFileSync(pluginSwiftPath, 'utf8'));
  const hermesKey = computeHermesCacheKey(pinnedSha, hermesInputsHash('apple'));

  const decide = async (): Promise<Record<MacosJob, JobDecision>> => {
    let bases: Record<MacosJob, JobBase>;
    try {
      if (eventName !== 'push') throw new Error('not needed');
      const last = await readLastResults({ repository, git: runGit, api: githubApi(repository) });
      bases = {
        'signal-engine-and-rust': jobBase(last['signal-engine-and-rust'], runGit),
        'apple-host': jobBase(last['apple-host'], runGit),
      };
    } catch (error) {
      const run = { run: `the lookup failed: ${error instanceof Error ? error.message : String(error)}` };
      bases = { 'signal-engine-and-rust': run, 'apple-host': run };
    }
    return {
      'signal-engine-and-rust': decideMacosJob(eventName, 'signal-engine-and-rust', bases['signal-engine-and-rust']),
      'apple-host': decideMacosJob(eventName, 'apple-host', bases['apple-host']),
    };
  };
  const { 'signal-engine-and-rust': signal, 'apple-host': apple } = await decide();
  const cache =
    signal.run || apple.run
      ? await lookupHermesCache({
          repository,
          token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
          key: hermesKey,
          ref: process.env.GITHUB_REF,
          apiBaseUrl: process.env.GITHUB_API_URL,
        })
      : { hit: false, reason: 'not looked up, no job needs it' };

  console.log(`signal-engine-and-rust: ${signal.run ? 'run' : 'skip'}, ${signal.reason}`);
  console.log(`apple-host: ${apple.run ? 'run' : 'skip'}, ${apple.reason}`);
  console.log(`hermes cache: ${cache.reason}`);
  if (process.env.GITHUB_OUTPUT) {
    const output = [
      `signal_engine_and_rust=${signal.run}`,
      `apple_host=${apple.run}`,
      `hermes=${(signal.run || apple.run) && !cache.hit}`,
      `hermes_key=${hermesKey}`,
    ];
    appendFileSync(process.env.GITHUB_OUTPUT, `${output.join('\n')}\n`, 'utf8');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    process.exit(1);
  });
}
