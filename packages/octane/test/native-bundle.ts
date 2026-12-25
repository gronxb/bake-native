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

/** Compiles a `.tsrx` file of `src/` and what it imports for a native target, as `bake build` does. */
export async function bundleNative(entry: string, target: string): Promise<string> {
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
      rollupOptions: { external: ['octane', 'bake:renderer', /^@bake-native\//] },
    },
  });
  const [chunk] = [output].flat().flatMap((o) => ('output' in o ? o.output : []));
  assert.equal(chunk.type, 'chunk');
  return chunk.code;
}
