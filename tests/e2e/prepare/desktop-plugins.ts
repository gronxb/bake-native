// The native module plugin of each desktop bundle. An example whose own registry modules have
// desktop sources (tests/registry-modules: Haptics, Clipboard, SQLite...) runs them in the stock
// host only through a plugin: libBakeAppModules.dylib on macOS, bake_app_modules.dll on Windows,
// which `bake package desktop` puts in the app and `bake run` hands the host. prepare builds it
// with the same builder and puts it in the bundle directory, where the launch finds it
// (support/desktop-launch.ts passes it with --plugin) and the macOS stage copies it with the bundle.
import type { PlatformPath } from 'node:path';
import type { BundleResult } from './bundles.ts';
import type { BundleTarget } from './plan.ts';

/** The plugin's file name in a bundle directory, per `bake build --target` (desktop-plugin-build.ts). */
export const DESKTOP_PLUGIN_FILE = { mac: 'libBakeAppModules.dylib', windows: 'bake_app_modules.dll' } as const;
export type DesktopPluginTarget = keyof typeof DESKTOP_PLUGIN_FILE;

export const isDesktopPluginTarget = (target: BundleTarget): target is DesktopPluginTarget =>
  target in DESKTOP_PLUGIN_FILE;

export interface PluginDeps {
  /** `buildDesktopModulePlugin` of bake-native: the built plugin's path, or null when the app has no desktop module. */
  build: (root: string, target: DesktopPluginTarget) => { pluginPath: string; modules: string[]; cached: boolean } | null;
  exists: (path: string) => boolean;
  copy: (from: string, to: string) => void;
  remove: (path: string) => void;
  log: (line: string) => void;
  path: Pick<PlatformPath, 'join'>;
}

export interface PluginResult {
  example: string;
  /** Where the bundle's plugin is now, or null when the app has none. */
  plugin: string | null;
  error?: string;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Builds the plugin of every desktop bundle that is on disk (built now or kept) into its bundle
 * directory, and removes one a bundle no longer needs. A failed bundle is left alone, and one
 * plugin's failure does not stop the others.
 */
export function stageDesktopPlugins(results: readonly BundleResult[], deps: PluginDeps): PluginResult[] {
  const out: PluginResult[] = [];
  for (const { step, status } of results) {
    if (status === 'failed' || !isDesktopPluginTarget(step.target)) continue;
    const staged = deps.path.join(step.outDir, DESKTOP_PLUGIN_FILE[step.target]);
    try {
      const built = deps.build(step.root, step.target);
      if (!built) {
        if (deps.exists(staged)) deps.remove(staged);
        continue;
      }
      deps.copy(built.pluginPath, staged);
      deps.log(`✓ ${step.id} plugin (${built.modules.join(', ')})${built.cached ? ' up to date' : ''}`);
      out.push({ example: step.example, plugin: staged });
    } catch (error) {
      deps.log(`✗ ${step.id} plugin: ${describe(error)}`);
      out.push({ example: step.example, plugin: null, error: describe(error) });
    }
  }
  return out;
}
