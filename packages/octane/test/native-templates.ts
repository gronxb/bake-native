import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build as viteBuild } from 'vite';
import { compile } from 'octane/compiler';
import { pureModules } from '../../cli/src/build-plugins.ts';
import { lowerViews } from '../compiler/lower-views.ts';

const here = join(import.meta.dirname, '../src');

export function compileNative(code: string, id: string) {
  return compile(code, id, {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      target: 'universal',
      text: 'host',
      module: 'bake:renderer',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
}

export async function buildNativeTemplates(target: string, entries: string[]) {
  const output = await viteBuild({
    logLevel: 'silent',
    define: {
      'import.meta.env.BAKE_TARGET': JSON.stringify(target),
    },
    plugins: [
      {
        name: 'compile-tsrx-native',
        transform(code, id) {
          if (!id.endsWith('.tsrx')) return null;
          const compiled = compileNative(lowerViews(code, id, target)?.code ?? code, id);
          return { code: compiled.code, map: null };
        },
      },
      // As in an app's build, a module that no target branch uses leaves nothing behind.
      pureModules(here),
    ],
    build: {
      write: false,
      minify: false,
      lib: {
        entry: entries.map((entry) => join(here, entry + '.tsrx')),
        formats: ['es'],
      },
      rollupOptions: {
        external: [
          'octane',
          'bake:renderer',
          '@bake-native/core',
          '@bake-native/core/host',
          '@bake-native/core/ui.css',
          '@bake-native/screens',
        ],
      },
    },
  });
  const chunks = Array.isArray(output) ? output : [output];
  const scripts = chunks.flatMap((o) => ('output' in o ? o.output : [])).filter((item) => item.type === 'chunk');
  assert.equal(scripts.filter((item) => item.isEntry).length, entries.length);
  return scripts;
}

// Compile both target branches against Octane's universal driver to inspect their host props and dispatch events.
export async function loadPrimitives(target: string, entry: string) {
  return import(await primitiveModule(target, entry));
}

export async function primitiveModule(target: string, entry: string) {
  const [chunk] = await buildNativeTemplates(target, [entry]);
  const linked = chunk.code
    .replace(/import ["']@bake-native\/core\/ui\.css["'];?/g, '')
    .replace(/(from|import) ["']([^"']+)["']/g, (_, keyword, specifier) => {
      // Universal hooks use bake:renderer. The DOM child predicate comes from Octane itself.
      const id =
        specifier === 'bake:renderer' || (target !== 'web' && specifier === 'octane')
          ? 'octane/universal/native'
          : specifier;
      return keyword + ' ' + JSON.stringify(import.meta.resolve(id));
    });
  return (
    'data:text/javascript,' + encodeURIComponent(entry === 'list' ? linked + '\nexport { BakeList as List };' : linked)
  );
}
