// The plan of `node tests/e2e/prepare.ts <platform>`: which catalog bundles a platform needs, what
// `--only` selects, and when a bundle built earlier may be reused. Pure: paths are built with the
// injected `path` flavour (Windows or POSIX) and every file time is handed in.
import type { PlatformPath } from 'node:path';
import { type DesktopHostPlan, DESKTOP_HOST_OS, desktopHostPlan } from './desktop-host.ts';
import { type MobileHostPlan, mobileHostPlan } from './mobile-host.ts';

export const PLATFORMS = ['web', 'macos', 'windows', 'ios', 'android'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** `bake build --target` of the platforms whose app under test is one bundle per catalog example. */
export const BUNDLE_TARGET = { web: 'web', macos: 'mac', windows: 'windows' } as const;
export type BundlePlatform = keyof typeof BUNDLE_TARGET;
export type BundleTarget = (typeof BUNDLE_TARGET)[BundlePlatform];
export const isBundlePlatform = (platform: Platform): platform is BundlePlatform => platform in BUNDLE_TARGET;

/** The file a target's build always writes: without it there is no bundle to reuse. */
const ARTIFACT: Record<BundleTarget, string> = { web: 'index.html', mac: 'app.hbc', windows: 'app.hbc' };

/** What the plan reads of a row of examples/brownfield-catalog.json. */
export interface CatalogRow {
  id: string;
  renderer: string;
  example: string;
  bundle: string;
  gallery?: boolean;
}

export interface PlanContext {
  /** The repository root, absolute. */
  repo: string;
  /** The Node binary that runs `bake build` and the delegated scripts. */
  node: string;
  path: PlatformPath;
  /** `process.platform` of the machine that builds. */
  hostOs: string;
  env: Record<string, string | undefined>;
}

export interface PlanOptions {
  only: string[];
  skipHost: boolean;
  skipBundles: boolean;
  /** Android: the ABIs of the APK (make.ts's default when absent). */
  abis?: string;
}

export interface BundleStep {
  /** `<target> <example>`, as the progress lines name it. */
  id: string;
  /** The catalog's example directory, with forward slashes. */
  example: string;
  target: BundleTarget;
  root: string;
  outDir: string;
  artifact: string;
  /** prepare's record of the last good build of this bundle (tests/e2e/.out, git-ignored). */
  stamp: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export type HostPlan = DesktopHostPlan | MobileHostPlan;

export interface Plan {
  platform: Platform;
  bundles: BundleStep[];
  host?: HostPlan;
  /** Why the plan cannot run as asked (one line each). Empty when it can. */
  problems: string[];
}

/** `examples\router\` and `./examples/router` name the catalog's `examples/router`. */
export function normalizeExample(text: string): string {
  return text
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
}

/** The catalog's example directories, once each, in catalog order. */
export function catalogExamples(rows: readonly CatalogRow[]): string[] {
  return [...new Set(rows.map((row) => normalizeExample(row.example)))];
}

/**
 * The rows `--only` names. A token is an example directory (every row built from it) or a scenario
 * screen (`react/router`, or `gallery`: the row whose bundle draws the photo library).
 */
export function selectRows(
  rows: readonly CatalogRow[],
  tokens: readonly string[],
): { rows: CatalogRow[]; unknown: string[] } {
  const picked = new Set<CatalogRow>();
  const unknown: string[] = [];
  for (const raw of tokens) {
    const token = normalizeExample(raw);
    const hits = rows.filter(
      (row) =>
        normalizeExample(row.example) === token ||
        `${row.renderer}/${row.id}` === token ||
        (token === 'gallery' && row.gallery === true),
    );
    if (hits.length) for (const row of hits) picked.add(row);
    else unknown.push(raw);
  }
  return { rows: rows.filter((row) => picked.has(row)), unknown };
}

/** The example directories `--only` names, in catalog order. */
export function resolveOnly(
  rows: readonly CatalogRow[],
  tokens: readonly string[],
): { examples: string[]; unknown: string[] } {
  const selected = selectRows(rows, tokens);
  return { examples: catalogExamples(selected.rows), unknown: selected.unknown };
}

const unknownOnly = (unknown: readonly string[]) =>
  `--only: ${unknown.join(', ')}: not a catalog example directory (examples/router) or screen (react/router)`;

/** One `bake build --root <example> --target <target>` per example, into `<example>/dist/<target>`. */
export function planBundles(
  platform: BundlePlatform,
  rows: readonly CatalogRow[],
  only: readonly string[],
  ctx: Pick<PlanContext, 'repo' | 'node' | 'path'>,
): { bundles: BundleStep[]; unknown: string[] } {
  const { repo, node, path } = ctx;
  const target = BUNDLE_TARGET[platform];
  const { examples, unknown } = only.length
    ? resolveOnly(rows, only)
    : { examples: catalogExamples(rows), unknown: [] };
  const bundles = examples.map((example): BundleStep => {
    const root = path.join(repo, ...example.split('/'));
    const outDir = path.join(root, 'dist', target);
    return {
      id: `${target} ${example}`,
      example,
      target,
      root,
      outDir,
      artifact: path.join(outDir, ARTIFACT[target]),
      stamp: path.join(repo, 'tests', 'e2e', '.out', 'prepare', target, `${example.replaceAll('/', '__')}.json`),
      command: node,
      args: [path.join(repo, 'packages', 'cli', 'dist', 'bake.js'), 'build', '--root', root, '--target', target],
      cwd: repo,
      // As `bake build` runs outside a test runner: under NODE_ENV=test the CSS is not minified and
      // Tailwind's `calc(infinity * 1px)` reaches the native CSS gate as written.
      env: { NODE_ENV: 'production' },
    };
  });
  return { bundles, unknown };
}

/** Everything one `prepare <platform>` run does, or why it cannot. */
export function plan(platform: Platform, rows: readonly CatalogRow[], options: PlanOptions, ctx: PlanContext): Plan {
  const problems: string[] = [];
  if (!isBundlePlatform(platform)) {
    // The Brownfield host builds bundle the catalog themselves: `--only` reaches them as bundle names.
    const selected = selectRows(rows, options.only);
    if (selected.unknown.length) problems.push(unknownOnly(selected.unknown));
    const host = mobileHostPlan(
      platform,
      { ...options, onlyBundles: [...new Set(selected.rows.map((row) => row.bundle))] },
      ctx,
    );
    return { platform, bundles: [], host: host.plan, problems: [...problems, ...host.problems] };
  }
  const { bundles, unknown } = options.skipBundles
    ? { bundles: [], unknown: [] }
    : planBundles(platform, rows, options.only, ctx);
  if (unknown.length) problems.push(unknownOnly(unknown));
  if (platform === 'web' || options.skipHost) return { platform, bundles, problems };
  if (ctx.hostOs !== DESKTOP_HOST_OS[platform].os)
    problems.push(
      `${platform}: the desktop host builds on ${DESKTOP_HOST_OS[platform].name} only (this machine is ${ctx.hostOs}): pass --skip-host for the bundles alone`,
    );
  return { platform, bundles, host: desktopHostPlan(platform, ctx), problems };
}

/**
 * The directories and files whose change makes every bundle stale. Examples import each other's
 * sources (a React port reads its Octane original's `src`, bouncing-balls reads pretext's), the
 * registry and the workspace packages (several export their `src`), so no bundle is tracked on its
 * own directory alone: one clock for the whole catalog. An app directory is the first two segments
 * of an example (`examples/showcase/react` is part of `examples/showcase`).
 */
export function sourceRoots(examples: readonly string[]): string[] {
  const apps = new Set(examples.map((example) => normalizeExample(example).split('/').slice(0, 2).join('/')));
  return [...[...apps].sort(), 'packages', 'registry', 'pnpm-lock.yaml'];
}

/** prepare's record of a bundle it built: written only after `bake build` exits 0 with its artifact. */
export interface Stamp {
  /** `stampKey` of the step that built it. */
  command: string;
  /** The digest of the input file list it was built from. */
  inputs: string;
  startedAt: number;
  finishedAt: number;
}

export interface InputState {
  /** A digest of the paths of every input file: a file added, removed or renamed changes it. */
  digest: string;
  newestMs: number;
  newestPath: string;
}

export const stampKey = (step: Pick<BundleStep, 'args' | 'env'>) => JSON.stringify({ args: step.args, env: step.env });

/**
 * Why a bundle has to be built again, or null when the one on disk can be reused. Conservative:
 * anything unknown is a reason to build.
 */
export function staleReason(facts: {
  command: string;
  stamp: Stamp | null;
  artifactMtimeMs: number | null;
  inputs: InputState | null;
}): string | null {
  const { command, stamp, artifactMtimeMs, inputs } = facts;
  if (artifactMtimeMs === null) return 'no output';
  if (!stamp) return 'not built by prepare';
  if (stamp.command !== command) return 'built by another command';
  if (!inputs) return 'the source files could not be listed';
  if (stamp.inputs !== inputs.digest) return 'source files were added or removed';
  // `>=`: a file written in the millisecond the build started may or may not be in it.
  if (inputs.newestMs >= stamp.startedAt) return `${inputs.newestPath} changed`;
  if (artifactMtimeMs > stamp.finishedAt) return 'the output was rebuilt by something else';
  return null;
}
