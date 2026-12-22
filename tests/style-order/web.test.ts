import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { compile } from 'octane/compiler';
import { build, transformWithOxc } from 'vite';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { lowerViews as lowerOctane } from '../../packages/octane/compiler/lower-views.ts';
import { lowerViews as lowerReact } from '../../packages/react/compiler/intrinsics.ts';
import { FAMILIES, firstRenders, longhands, styleOf, updates, type Part } from './families.ts';

const packages = join(import.meta.dirname, '../../packages').replaceAll('\\', '/');
const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const setup = `const roots = [];
globalThis.mount = () => { const box = document.body.appendChild(document.createElement('div')); roots.push(makeRoot(box)); return roots.length - 1; };
globalThis.show = (i, style) => { roots[i](style); return true; };`;
const APPS = {
  react: {
    entry: '/app/src/App.tsx',
    source: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { View } from '@bake-native/react';
const App = (p) => <View testID="t" style={p.style}/>;
const makeRoot = (box) => { const root = createRoot(box); return (style) => { flushSync(() => root.render(<App style={style}/>)); return box; }; };
${setup}`,
  },
  octane: {
    entry: '/app/src/App.tsrx',
    source: `import { createRoot, flushSync } from 'octane'; import { View } from '@bake-native/octane';
function App(p) @{ <View testID="t" style={p.style}/> }
const makeRoot = (box) => { const root = createRoot(box); return (style) => { flushSync(() => root.render(App, { style })); return box; }; };
${setup}`,
  },
};

async function bundle(name: 'react' | 'octane', dev: boolean) {
  const { entry, source } = APPS[name];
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
          return { code: compile(lowered, file, { mode: 'client', hmr: false }).code, map: null };
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      target: 'esnext',
      rollupOptions: { input: entry, output: { format: 'es', codeSplitting: false } },
    },
  });
  return [output].flat()[0].output[0].code;
}

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  for (const dev of [false, true]) {
    describe(`${name}, ${dev ? 'development' : 'release'} build`, () => {
      let page: any;
      beforeAll(async () => {
        const code = await bundle(name, dev);
        page = await browser.newPage();
        await page.setContent('<body></body>');
        await page.addScriptTag({ type: 'module', content: code });
        await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
      });

      // After the last render, the element looks like a new <div> with the same declarations as CSS text.
      async function check(renders: Part[][], family: (typeof FAMILIES)[string]) {
        const last = renders.at(-1)!;
        const declared = [...(family.base ? [family.base] : []), ...last.flat()];
        const css = declared.flatMap(longhands).map(([key, value]) => `${key}:${value}`);
        const names = [...new Set([...family.short.slice(0, 1), ...family.long.slice(0, 1)] as string[])];
        const properties = [...new Set(names.flatMap((key) => longhands([key, 1]).map(([longhand]) => longhand)))];
        const [shown, expected] = await page.evaluate(
          ([styles, text, read]: [any[], string, string[]]) => {
            const { mount, show } = globalThis as any;
            const index = mount();
            for (const style of styles) show(index, style);
            const view = document.body.lastElementChild!.firstElementChild!;
            const fresh = document.createElement('div');
            fresh.className = view.className;
            fresh.style.cssText = text;
            view.after(fresh);
            const used = (element: Element) =>
              Object.fromEntries(read.map((key) => [key, getComputedStyle(element).getPropertyValue(key)]));
            return [used(view), used(fresh)];
          },
          [renders.map((parts) => styleOf(parts, family.base)), css.join(';'), properties],
        );
        assert.deepEqual(shown, expected);
      }

      for (const [title, family] of Object.entries(FAMILIES)) {
        if (name === 'react' && !family.react) continue;
        for (const [form, parts] of Object.entries(firstRenders(family)))
          test(`${title}: ${form}`, () => check([parts], family));
        for (const [form, renders] of Object.entries(updates(family)))
          test(`${title}: ${form}`, () => check(renders, family));
      }
    });
  }
}
