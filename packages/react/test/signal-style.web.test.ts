import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createScope } from 'octane/signals';
import { build, transformWithOxc } from 'vite';
import { beforeAll, describe, test } from 'vitest';
import { lowerViews } from '../compiler/intrinsics.ts';
import { cases } from './intrinsic-cases.ts';

// React binds no signal. A signal in `style` throws on every tag, in a release build of the web too.
const adapter = join(import.meta.dirname, '../src').replaceAll('\\', '/');
const ui = ['Host', 'Column', 'Row', 'Text', 'Button', 'Slider'];
const shapes = ['g', 'path', 'circle', 'rect', 'svg-text'];
const id = (tag: string) => 'tag_' + tag.replaceAll('-', '_');
const source = `import { Svg as Drawing } from '@bake-native/react';
export { renderToString } from 'react-dom/server';
export { createElement } from 'react';
import * as UI from '@bake-native/react/ui';
${ui.map((name) => `export const tag_ui_${name} = (p) => <UI.${name} style={p.style}/>;`).join('\n')}
${cases.map(([tag, , props]) => `export const ${id(tag)} = (p) => <${tag}${props} style={p.style}/>;`).join('\n')}
${shapes.map((tag) => `export const ${id(tag)} = (p) => <svg><${tag} style={p.style}/></svg>;`).join('\n')}
export const tag_nested = (p) => <svg><g><rect style={{ width: 4, opacity: p.style }}/></g></svg>;
export const tag_named = (p) => <Drawing style={p.style}/>;
export const tag_spread = (p) => <Drawing {...p}/>;
export const tag_nothing = () => <svg style={undefined}><g style={null}/></svg>;
`;

async function bundle(dev: boolean) {
  const entry = '/app/src/App.tsx';
  const output: any = await build({
    root: adapter,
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
        name: 'signal-style',
        enforce: 'pre',
        resolveId(name, importer) {
          if (name.endsWith('.css')) return '\0empty';
          if (name === entry) return entry;
          if (name.startsWith('@bake-native/react/jsx')) return `${adapter}/${name.slice(19)}.js`;
          if (name === '@bake-native/react/ui') return `${adapter}/ui/index.js`;
          if (name === '@bake-native/react') return `${adapter}/index.js`;
          return importer === entry && !name.startsWith(adapter)
            ? this.resolve(name, `${adapter}/index.js`, { skipSelf: true })
            : null;
        },
        async load(file) {
          if (file === '\0empty') return '';
          if (file !== entry) return null;
          const lowered = lowerViews(source, entry, 'web')!.code;
          return (await transformWithOxc(lowered, entry, { jsx: { runtime: 'automatic', development: dev } })).code;
        },
      },
    ],
    ssr: { noExternal: true },
    build: {
      write: false,
      minify: false,
      ssr: true,
      rollupOptions: { input: entry, output: { format: 'es', inlineDynamicImports: true } },
    },
  });
  const dir = mkdtempSync(join(tmpdir(), 'bake-react-signal-'));
  try {
    const file = join(dir, 'app.mjs');
    writeFileSync(file, output.output[0].code);
    return await import(pathToFileURL(file).href);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const scope = createScope({ scopeKey: 'react-signal-style' });
const opacity$ = scope.signal$(null, 0.5);
const style$ = scope.signal$(null, { opacity: 0.5 });

for (const dev of [false, true]) {
  describe(dev ? 'development' : 'release', () => {
    let app: any;
    beforeAll(async () => {
      app = await bundle(dev);
    });
    const render = (name: string, style: unknown) => app.renderToString(app.createElement(app[id(name)], { style }));

    for (const tag of [
      ...cases.map(([name]) => name),
      ...shapes,
      ...ui.map((name) => `ui_${name}`),
      'named',
      'spread',
    ]) {
      test(`<${tag}> refuses a signal and keeps a plain style`, () => {
        assert.throws(() => render(tag, style$), /is a signal, which this renderer does not bind/);
        assert.throws(() => render(tag, { opacity: opacity$ }), /Style "opacity" is a signal/);
        assert.throws(() => render(tag, { transform: [{ scale: opacity$ }] }), /Style "transform" is a signal/);
        assert.match(render(tag, { opacity: 0.25 }), /opacity:0\.25/);
      });
    }

    test('a signal beside written values, and no style', () => {
      assert.throws(() => render('nested', opacity$), /Style "opacity" is a signal/);
      assert.match(render('nested', 0.25), /opacity:0\.25/);
      assert.equal(render('nothing', undefined), '<svg><g></g></svg>');
    });
  });
}
