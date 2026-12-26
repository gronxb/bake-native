import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { compile } from 'octane/compiler';
import { lowerViews } from '../compiler/lower-views.ts';

const renderer = {
  id: 'native',
  target: 'universal' as const,
  text: 'host',
  module: 'bake:renderer',
  capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
};

/**
 * Compiles a `.tsrx` file (a path from `src/`) and what it imports for a native target, as `bake build` does. Packages
 * of BakeNative stay imports, except those that `inline` matches: their entry is a `.tsrx` file, which Node cannot load.
 */
export async function bundleNative(entry: string, target: string, inline?: RegExp): Promise<string> {
  const output = await build({
    logLevel: 'silent',
    define: { 'import.meta.env.BAKE_TARGET': JSON.stringify(target) },
    plugins: [
      {
        name: 'compile-tsrx-native',
        transform(code, id) {
          if (!id.endsWith('.tsrx')) return null;
          const lowered = lowerViews(code, id, target)?.code ?? code;
          return { code: compile(lowered, id, { mode: 'client', hmr: false, renderer }).code, map: null };
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry: fileURLToPath(new URL('../src/' + entry, import.meta.url)), formats: ['es'] },
      rollupOptions: {
        external: (id) =>
          id === 'octane' || id === 'bake:renderer' || (id.startsWith('@bake-native/') && !inline?.test(id)),
      },
    },
  });
  const [chunk] = [output].flat().flatMap((o) => ('output' in o ? o.output : []));
  assert.equal(chunk.type, 'chunk');
  return chunk.code;
}
