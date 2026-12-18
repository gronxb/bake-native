import type { InlineConfig } from 'vite';
import { normalizeBuildOutputs, resolveConditionsForTarget } from './native-build.ts';
import type { BundlerOutput, WorkerBuildParams } from './types.ts';

/** Pure Vite/Rolldown configuration builder for an independent native Web Worker IIFE script. */
export function createWorkerBuildConfig(params: WorkerBuildParams): InlineConfig {
  const conditions = resolveConditionsForTarget(params.target);
  return {
    root: params.root,
    configFile: false,
    ...(conditions && { resolve: { conditions } }),
    logLevel: 'silent',
    define: params.define,
    plugins: params.plugins ?? [],
    build: {
      write: false,
      minify: false,
      target: 'es2020',
      cssCodeSplit: false,
      reportCompressedSize: false,
      sourcemap: 'hidden',
      lib: {
        entry: params.entryPath,
        name: '__bakeWorker',
        formats: ['iife'],
        fileName: () => `${params.stem}.js`,
      },
      rolldownOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  };
}

/** Builds a native Web Worker entry and returns its flattened outputs. */
export async function buildWorkerBundle(
  build: (config: InlineConfig) => Promise<any>,
  params: WorkerBuildParams,
): Promise<BundlerOutput[]> {
  const result = await build(createWorkerBuildConfig(params));
  return normalizeBuildOutputs(result);
}
