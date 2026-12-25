import type { InlineConfig } from 'vite';
import { CHECKED_CSS } from './native-build.ts';
import type { WebBuildParams } from './types.ts';

const FONT_ASSET_PATTERN = /\.(ttf|otf|woff2?)$/i;

/** Pure Vite configuration builder for BakeNative web production builds. */
export function createWebBuildConfig(params: WebBuildParams): InlineConfig {
  return {
    root: params.root,
    publicDir: params.publicDir,
    base: './',
    configFile: false,
    resolve: { dedupe: params.isReact ? ['react', 'react-dom'] : ['octane'] },
    ...(params.isReact && { oxc: { jsx: { runtime: 'automatic', development: false } } }),
    logLevel: 'silent',
    plugins: params.plugins,
    define: params.define,
    css: CHECKED_CSS,
    build: {
      outDir: params.outDir,
      emptyOutDir: true,
      target: 'es2022',
      reportCompressedSize: false,
      sourcemap: params.sourcemap === false ? false : 'hidden',
      assetsInlineLimit: (file: string) => (FONT_ASSET_PATTERN.test(file) ? false : undefined),
      // The bundler moves what the app and an `import()` share into files that run before the entry's
      // own code. These modules get a file with everything they import, so also with the registry:
      // whatever can ask the registry imports that file, and it has run by then.
      ...(params.loadFirst && {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [{ name: 'web-modules', test: params.loadFirst, includeDependenciesRecursively: true }],
            },
          },
        },
      }),
    },
  };
}

/** Runs a Vite web production build using the supplied bundler `build` function. */
export async function buildWebBundle(
  build: (config: InlineConfig) => Promise<any>,
  params: WebBuildParams,
): Promise<any> {
  return build(createWebBuildConfig(params));
}
