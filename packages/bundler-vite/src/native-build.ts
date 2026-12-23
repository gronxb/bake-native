import { realpathSync } from 'node:fs';
import type { InlineConfig } from 'vite';
import type { BundlerOutput, NativeBuildParams } from './types.ts';

/** Entry names of a `bake dev` native bundle: the app and React's refresh runtime. */
export const DEV_ENTRY = 'bake-entry';
export const DEV_REFRESH = 'bake-refresh';

/** Matches React/Octane framework runtime packages for immutable vendor chunk splitting. */
export const VENDOR_CHUNK_PATTERN =
  /[\\/]node_modules[\\/](?:react|react-dom|react-reconciler|scheduler|octane)[\\/]|[\\/]packages[\\/](?:react|octane|core)[\\/]/;

/** Pure functions from Octane's compiled output that Rolldown may tree-shake when unused. */
export const OCTANE_PURE_FUNCTIONS = ['defineUniversalComponent', 'universalPlan'] as const;

/** Package.json `exports` condition enabled for BakeNative native builds. */
export const NATIVE_EXPORT_CONDITION = 'bake-native';

/**
 * Vite client resolve conditions (`defaultClientConditions`) prefixed with `'bake-native'`
 * so packages can ship dedicated native entry files while preserving standard resolution.
 */
export const NATIVE_RESOLVE_CONDITIONS = [
  NATIVE_EXPORT_CONDITION,
  'module',
  'browser',
  'development|production',
] as const;

/** Returns Vite `resolve.conditions` for `target`, or `undefined` on `'web'` to keep Vite defaults. */
export function resolveConditionsForTarget(target?: string): string[] | undefined {
  return target === 'web' ? undefined : [...NATIVE_RESOLVE_CONDITIONS];
}

/** Returns Vite `resolve` options (`dedupe` and target-appropriate `conditions`) for native builds. */
export function nativeResolveConfig(isReact: boolean, target?: string): { dedupe: string[]; conditions?: string[] } {
  const conditions = resolveConditionsForTarget(target);
  return {
    dedupe: isReact ? ['react', 'react-dom'] : ['octane'],
    ...(conditions && { conditions }),
  };
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Matches the app's own TypeScript/JSX source files (excluding `node_modules` and `.bake`)
 * so React Fast Refresh transforms only user sources in native dev builds.
 */
export function devAppSources(root: string, realpath: (p: string) => string = safeRealpath): RegExp {
  const base = realpath(root)
    .replaceAll('\\', '/')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${base}/(?!node_modules/|\\.bake/)(?:(?!/node_modules/).)*\\.[tj]sx?$`, 'i');
}

/** What the CSS check needs of a build: source maps of compiled CSS, which the build does not write.
 *  The check finds the file and line of a rule through them, also when an `@import` brought it in. */
export const CHECKED_CSS = { devSourcemap: true };

/** Pure Vite/Rolldown configuration builder for BakeNative native (Hermes) bundles. */
export function createNativeBuildConfig(params: NativeBuildParams): InlineConfig {
  const entry: Record<string, string> = params.hmr
    ? {
        [DEV_ENTRY]: params.entryFile,
        ...(params.isReact && params.refreshEntryFile ? { [DEV_REFRESH]: params.refreshEntryFile } : {}),
      }
    : { app: params.entryFile };
  return {
    root: params.root,
    configFile: false,
    resolve: nativeResolveConfig(params.isReact, params.target),
    ...(params.isReact && {
      oxc: params.hmr
        ? {
            jsx: { runtime: 'automatic', development: true, refresh: true },
            jsxRefreshInclude: [devAppSources(params.root, params.realpath)],
          }
        : { jsx: { runtime: 'automatic', development: false } },
    }),
    logLevel: 'silent',
    plugins: params.plugins,
    define: params.define,
    css: CHECKED_CSS,
    build: {
      write: false,
      minify: false,
      target: 'es2020',
      cssCodeSplit: false,
      reportCompressedSize: false,
      lib: {
        entry,
        formats: ['cjs'],
        cssFileName: 'app',
      },
      // Positions of the fail-closed findings (not written, not referenced from app.js).
      sourcemap: 'hidden',
      // Octane's compiled components and template plans have no side effects: unused branches
      // (e.g., Apple-only SwiftUI blocks on Android) drop cleanly during tree-shaking.
      rolldownOptions: {
        treeshake: { manualPureFunctions: [...OCTANE_PURE_FUNCTIONS] },
        ...(params.hmr
          ? { output: { preserveModules: true }, optimization: { inlineConst: false } }
          : {
              output: {
                entryFileNames: 'app.js',
                chunkFileNames: 'chunks/[name]-[hash].js',
                codeSplitting: {
                  groups: [
                    {
                      name: 'vendor',
                      test: VENDOR_CHUNK_PATTERN,
                      minShareCount: params.resumableVendorSplit ? 1 : 2,
                      priority: 20,
                    },
                  ],
                },
              },
            }),
      },
    },
  };
}

/** Normalizes single or multi-output Rollup/Rolldown build results into a flat output array. */
export function normalizeBuildOutputs(result: unknown): BundlerOutput[] {
  const list = Array.isArray(result) ? result : [result];
  return list.flatMap((entry: any) => (Array.isArray(entry?.output) ? entry.output : []));
}

/** Runs a Vite native build and returns the flattened chunk/asset outputs. */
export async function buildNativeBundle(
  build: (config: InlineConfig) => Promise<any>,
  params: NativeBuildParams,
): Promise<BundlerOutput[]> {
  const result = await build(createNativeBuildConfig(params));
  return normalizeBuildOutputs(result);
}
