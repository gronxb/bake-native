// The desktop host's launch file. Both desktop engines start the host with fixed arguments, so the
// target passes `--args-file <file>` and a test rewrites that file before each `app.open()`.
// One worker runs a desktop target, so each platform has one file. E2E_DESKTOP_RUN names another
// file, so two runs of the same checkout (two agents, two shards) do not start each other's screen.
// Where macOS would ask before the host reads the checkout, the file and the bundle it names are
// staged outside it (desktop-stage.ts).
// A bundle that calls native modules the stock host lacks has the app native module plugin prepare
// put beside its files (tests/e2e/prepare/desktop-plugins.ts); the launch passes it with
// `--plugin`, as a packaged app's host finds it beside its executable. A staged bundle is a copy of
// the whole directory, so the copy has its plugin too.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_FILE } from '../prepare/desktop-plugins.ts';
import { desktopStage, stageBundle, stagedBundleDir } from './desktop-stage.ts';
import type { DesktopPlatform } from './platform.ts';
import { VIEWPORT } from './viewport.ts';

const e2eRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(e2eRoot, '../..');

/** The `bake build --target` name of each desktop platform: its bundle is `<example>/dist/<name>`. */
const BUILD_TARGET: Record<DesktopPlatform, 'mac' | 'windows'> = { macos: 'mac', windows: 'windows' };

export interface DesktopLaunchRequest {
  /** Catalog example directory from the repo root (`examples/router`). */
  example: string;
  /** The screen to open instead of the bundle's first one (`--screen`). */
  screen?: string;
  /** Frame-0 string parameters (`--params`, a JSON object). */
  params?: Record<string, string>;
  /** Forget what earlier launches of this bundle saved (`--fresh-state`). */
  clearState?: boolean;
  /** Explicit system text-size multiplier override (`--font-scale`). */
  fontScale?: number;
  /** Desktop shell mode for examples that draw their own caption content. */
  titleBar?: 'system' | 'hidden' | 'overlay';
  /** The color scheme of this window, whatever the system has (`--color-scheme`). */
  colorScheme?: 'light' | 'dark';
}

function buildTarget(platform: DesktopPlatform): 'mac' | 'windows' {
  const target = BUILD_TARGET[platform];
  if (!target)
    throw new Error(`desktop launch: ${JSON.stringify(platform)} is not a desktop platform (macos, windows)`);
  return target;
}

/**
 * The file the host reads its launch arguments from: `tests/e2e/.e2e/desktop/<platform>.args.json`,
 * or `<platform>.<run>.args.json` when E2E_DESKTOP_RUN names the run, in the platform's stage
 * directory when it has one.
 */
export function desktopLaunchFile(
  platform: DesktopPlatform,
  stage = desktopStage(platform),
  env: { E2E_DESKTOP_RUN?: string } = process.env,
): string {
  buildTarget(platform);
  const run = env.E2E_DESKTOP_RUN?.trim();
  if (run && !/^[\w-]+$/.test(run)) {
    throw new Error(`E2E_DESKTOP_RUN=${run}: use letters, digits, "-" and "_" only`);
  }
  return join(stage ?? resolve(e2eRoot, '.e2e/desktop'), `${platform}${run ? `.${run}` : ''}.args.json`);
}

/** The bundle `bake build --root <example> --target mac|windows` writes. */
export function desktopBundleDir(example: string, platform: DesktopPlatform): string {
  if (!example) throw new Error('desktop launch: the catalog example directory is required');
  return resolve(repoRoot, example, 'dist', buildTarget(platform));
}

/** Where a bundle's app native module plugin is, when it has one (`bake_app_modules.dll`, `libBakeAppModules.dylib`). */
export function desktopPluginFile(bundle: string, platform: DesktopPlatform): string {
  return join(bundle, PLUGIN_FILE[buildTarget(platform)]);
}

/**
 * The host's arguments for one launch. `bundle` is where the host reads the built bundle from,
 * `plugin` the app native module plugin it loads with it.
 */
export function desktopLaunchArgs(
  platform: DesktopPlatform,
  request: DesktopLaunchRequest,
  bundle = desktopBundleDir(request.example, platform),
  plugin?: string,
): string[] {
  const params = request.params && Object.keys(request.params).length ? JSON.stringify(request.params) : undefined;
  return [
    '--bundle',
    bundle,
    ...(plugin ? ['--plugin', plugin] : []),
    '--width',
    String(VIEWPORT.width),
    '--height',
    String(VIEWPORT.height),
    ...(request.titleBar ? ['--title-bar', request.titleBar] : []),
    ...(request.screen ? ['--screen', request.screen] : []),
    ...(params ? ['--params', params] : []),
    ...(request.clearState ? ['--fresh-state'] : []),
    ...(request.fontScale !== undefined ? ['--font-scale', String(request.fontScale)] : []),
    ...(request.colorScheme ? ['--color-scheme', request.colorScheme] : []),
  ];
}

/**
 * Writes the launch file the next `app.open()` starts the host with, and returns its path. With a
 * stage directory the bundle is copied there first (once per build of it) and the file names the copy,
 * and the copy's plugin.
 */
export function writeDesktopLaunch(
  platform: DesktopPlatform,
  request: DesktopLaunchRequest,
  stage = desktopStage(platform),
): string {
  const built = desktopBundleDir(request.example, platform);
  const bundle = stage ? stageBundle(built, stagedBundleDir(stage, request.example)) : built;
  const file = desktopLaunchFile(platform, stage);
  mkdirSync(dirname(file), { recursive: true });
  const args = desktopLaunchArgs(platform, request, bundle, launchPlugin(bundle, platform));
  writeFileSync(file, JSON.stringify(args, null, 2) + '\n');
  return file;
}

/** The plugin a launch of `bundle` (built or staged) passes to the host: the one beside its files, if any. */
export function launchPlugin(
  bundle: string,
  platform: DesktopPlatform,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const plugin = desktopPluginFile(bundle, platform);
  return exists(plugin) ? plugin : undefined;
}
