import { createRequire } from 'node:module';
import type { InlineConfig, UserConfig } from 'vite';
import { mergeViteConfig } from './config.ts';
import { rnCompatPlugin } from './rn-compat-plugin.ts';
import type { PostcssModule, ViteBundlerTools } from './types.ts';

/** Keep the Vite dependency lazy for commands that don't compile an app. */
export async function createViteTools(
  { reactNativeCompat, ...options }: UserConfig & { reactNativeCompat?: boolean } = {},
  compilerIssuer?: string,
): Promise<ViteBundlerTools> {
  const vite = await import('vite');
  const configure = (base: InlineConfig): InlineConfig => {
    const config = mergeViteConfig(options, base, vite.mergeConfig);
    config.plugins = [rnCompatPlugin({ reactNativeCompat }, compilerIssuer), ...(config.plugins ?? [])];
    return config;
  };
  return {
    parseAst: vite.parseAst,
    build: (base = {}) => vite.build(configure(base)),
    createServer: (base = {}) => vite.createServer(configure(base)),
  };
}

/** Use the same PostCSS instance installed alongside Vite in `@bake-native/bundler-vite`. */
export function vitePostcss(): PostcssModule {
  return createRequire(import.meta.resolve('vite'))('postcss');
}

/** Load Vite's internal React Fast Refresh wrapper plugin from the bundler package's Vite installation. */
export async function loadReactRefreshWrapper(): Promise<((options: Record<string, any>) => any) | undefined> {
  const internal = (await import('vite/internal')) as Record<string, any>;
  return typeof internal.reactRefreshWrapperPlugin === 'function' ? internal.reactRefreshWrapperPlugin : undefined;
}
