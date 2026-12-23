import { join } from 'node:path';
import { compile } from 'octane/compiler';
import { build, transformWithOxc } from 'vite';
import { lowerViews as lowerOctane } from '../../packages/octane/compiler/lower-views.ts';
import { lowerViews as lowerReact } from '../../packages/react/compiler/intrinsics.ts';

const packages = join(import.meta.dirname, '../../packages').replaceAll('\\', '/');

/** One module of an app on the web views, for the page or (`server`) for Node. */
export async function bundle(name: 'react' | 'octane', source: string, { dev = false, server = false }) {
  const entry = name === 'react' ? '/app/src/App.tsx' : '/app/src/App.tsrx';
  const src = `${packages}/${name}/src`;
  const output: any = await build({
    root: src,
    configFile: false,
    logLevel: 'silent',
    mode: dev ? 'development' : 'production',
    define: {
      'import.meta.env.BAKE_TARGET': '"web"',
      __BAKE_TARGET__: '"web"',
      __BAKE_DEV__: String(dev),
      'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
    },
    plugins: [
      {
        name: 'style-order',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === entry) return id;
          if (id.endsWith('.css')) return '\0empty';
          if (id.startsWith('@bake-native/react/jsx')) return `${src}/${id.slice(19)}.js`;
          if (id === `@bake-native/${name}`) return `${src}/index.js`;
          return importer === entry ? this.resolve(id, `${src}/index.js`, { skipSelf: true }) : null;
        },
        async load(id) {
          if (id === '\0empty') return '';
          if (id !== entry) return null;
          if (name === 'octane') return source;
          const lowered = lowerReact(source, entry, 'web')?.code ?? source;
          return (await transformWithOxc(lowered, entry, { jsx: { runtime: 'automatic' } })).code;
        },
        transform(code, id) {
          const file = id.split('?')[0].replaceAll('\\', '/');
          if (!file.endsWith('.tsrx')) return null;
          const lowered = lowerOctane(code, file, 'web')?.code ?? code;
          return {
            code: compile(lowered, file, { mode: server ? 'server' : 'client', dev, hmr: false }).code,
            map: null,
          };
        },
      },
    ],
    ssr: { noExternal: true },
    build: {
      write: false,
      ssr: server,
      minify: false,
      target: 'esnext',
      rollupOptions: { input: entry, output: { format: 'es', codeSplitting: false } },
    },
  });
  return [output].flat()[0].output[0].code;
}
