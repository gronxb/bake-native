import { resolve } from 'node:path';
import type { InlineConfig, UserConfig } from 'vite';
import { MANAGED_VITE_BUILD_KEYS } from './types.ts';

/** Bake supplies the entry, output and HMR wiring for every target. */
export function validateViteConfig(value: unknown): string | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return 'vite must be an object, for example vite: { plugins: [] }';
  const config = value as InlineConfig;
  if (config.plugins !== undefined && !Array.isArray(config.plugins)) return 'vite.plugins must be an array';
  for (const key of ['configFile', 'root'] as const) {
    if (key in config) return `Bake controls vite.${key}. Put Vite options directly in bake.config.ts.`;
  }
  if (config.build !== undefined) {
    if (!config.build || typeof config.build !== 'object' || Array.isArray(config.build))
      return 'vite.build must be an object';
    for (const key of MANAGED_VITE_BUILD_KEYS) {
      if (key in config.build) return `Bake controls vite.build.${key} for web and native output.`;
    }
  }
}

/**
 * The folder whose files the web app has at fixed addresses, or false for none: the app's own
 * `vite.publicDir`, else `public`. Its path starts at the app folder, not at the folder of the
 * generated entry, which is Vite's root in a build.
 */
export function resolvePublicDir(root: string, vite?: Pick<UserConfig, 'publicDir'>): string | false {
  const own = vite?.publicDir;
  if (own === false || own === '') return false;
  return resolve(root, own ?? 'public');
}

/**
 * Merges user `bake.config.ts` Vite overrides with BakeNative's base config.
 * BakeNative's own config values and plugin ordering always take precedence on managed keys.
 */
export function mergeViteConfig(
  userOptions: UserConfig,
  base: InlineConfig,
  mergeConfig: (defaults: Record<string, any>, overrides: Record<string, any>) => Record<string, any>,
): InlineConfig {
  const { plugins = [], ...user } = userOptions;
  const merged = mergeConfig(user, base);
  return {
    ...merged,
    configFile: false,
    plugins: [...(base.plugins ?? []), ...plugins],
  };
}
