import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { compile } from 'octane/compiler';
import { build, transformWithOxc } from 'vite';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { lowerViews as lowerOctane } from '../../packages/octane/compiler/lower-views.ts';
import { lowerViews as lowerReact } from '../../packages/react/compiler/intrinsics.ts';
import {
  FAMILIES,
  firstRenders,
  longhands,
  styleOf,
  updates,
  VARIABLES,
  WHOLE_FAMILIES,
  written,
  type Part,
} from './families.ts';

const packages = join(import.meta.dirname, '../../packages').replaceAll('\\', '/');
const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const setup = `const roots = [];
globalThis.mount = () => { const box = document.body.appendChild(document.createElement('div')); roots.push(makeRoot(box)); return roots.length - 1; };
globalThis.show = (i, style, name, kind) => { roots[i](style, name, kind); return true; };`;
const APPS = {
  react: {
    entry: '/app/src/App.tsx',
    source: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { KeyboardAwareScrollView, KeyboardToolbar, List, Modal, SafeAreaView, Text, View } from '@bake-native/react';
const App = (p) => p.kind === 'List' ? <List data={[1]} itemHeight={20} renderItem={() => null} style={p.style}/>
  : p.kind === 'KeyboardAwareScrollView' ? <KeyboardAwareScrollView testID="t" style={p.style}/>
  : p.kind === 'KeyboardToolbar' ? <KeyboardToolbar testID="t" style={p.style}/>
  : p.kind === 'SafeAreaView' ? <SafeAreaView testID="t" style={p.style}/>
  : p.kind === 'Text' ? <Text testID="t" style={p.style}>a</Text>
  : p.kind === 'Modal' ? <Modal visible testID="t" style={p.style}/>
  : <View testID="t" className={p.name} style={p.style}/>;
const makeRoot = (box) => { const root = createRoot(box); return (style, name, kind) => { flushSync(() => root.render(<App style={style} name={name} kind={kind}/>)); return box; }; };
${setup}`,
  },
  octane: {
    entry: '/app/src/App.tsrx',
    source: `import { createRoot, flushSync } from 'octane'; import { KeyboardAwareScrollView, KeyboardToolbar, List, Modal, SafeAreaView, Text, View } from '@bake-native/octane';
function App(p) @{
  @if (p.kind === 'List') { <List data={[1]} itemHeight={20} renderItem={() => null} style={p.style}/> }
  @else if (p.kind === 'KeyboardAwareScrollView') { <KeyboardAwareScrollView testID="t" style={p.style}/> }
  @else if (p.kind === 'KeyboardToolbar') { <KeyboardToolbar testID="t" style={p.style}/> }
  @else if (p.kind === 'SafeAreaView') { <SafeAreaView testID="t" style={p.style}/> }
  @else if (p.kind === 'Text') { <Text testID="t" style={p.style}>a</Text> }
  @else if (p.kind === 'Modal') { <Modal visible={true} testID="t" style={p.style}/> }
  @else { <View testID="t" class={p.name} style={p.style}/> }
}
const makeRoot = (box) => { const root = createRoot(box); return (style, name, kind) => { flushSync(() => root.render(App, { style, name, kind })); return box; }; };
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

// A class for the same sides: inline declarations win over it, whatever name each uses.
const CLASSES =
  '.sides{padding:40px;margin:41px;inset:42px;border:9px double #999999;border-radius:43px;gap:44px;flex:7 7 45px;overflow:auto;background:#888888}' +
  '.side{padding-top:40px;margin-left:41px;top:42px;border-top:9px double #999999;border-top-left-radius:43px;row-gap:44px;flex-grow:7;overflow-x:auto;background-color:#888888}';

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  for (const dev of [false, true]) {
    describe(`${name}, ${dev ? 'development' : 'release'} build`, () => {
      let page: any;
      // React warns when an update leaves a shorthand and one of its longhands in one style.
      const warnings: string[] = [];
      afterAll(() => assert.deepEqual([...new Set(warnings)], []));
      beforeAll(async () => {
        const code = await bundle(name, dev);
        page = await browser.newPage();
        page.on('console', (message: any) => {
          if (/style property|shorthand/i.test(message.text())) warnings.push(message.text().slice(0, 300));
        });
        await page.setContent(`<style>:root{${VARIABLES}}${CLASSES}</style><body></body>`);
        await page.addScriptTag({ type: 'module', content: code });
        await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
      });

      // After the last render, the element looks like a new <div> with the same declarations as CSS text.
      async function check(
        renders: Part[][],
        family: (typeof FAMILIES)[string] & { read?: string[] },
        { name = undefined as string | undefined, rtl = false } = {},
      ) {
        const last = renders.at(-1)!;
        const declared = [...(family.base ? [family.base] : []), ...last.flat()];
        const css = declared.flatMap(family.read ? written : longhands).map(([key, value]) => `${key}:${value}`);
        const names = [...new Set([...family.short.slice(0, 1), ...family.long.slice(0, 1)] as string[])];
        const properties = family.read ?? [
          ...new Set(names.flatMap((key) => longhands([key, 1]).map(([longhand]) => longhand))),
        ];
        const [shown, expected] = await page.evaluate(
          ([styles, text, read, name, rtl]: [any[], string, string[], string | undefined, boolean]) => {
            document.body.dir = rtl ? 'rtl' : 'ltr';
            const { mount, show } = globalThis as any;
            const index = mount();
            for (const style of styles) show(index, style, name);
            const view = document.body.lastElementChild!.firstElementChild!;
            const fresh = document.createElement('div');
            fresh.className = view.className;
            fresh.style.cssText = text;
            view.after(fresh);
            const used = (element: Element) =>
              Object.fromEntries(read.map((key) => [key, getComputedStyle(element).getPropertyValue(key)]));
            return [used(view), used(fresh)];
          },
          [renders.map((parts) => styleOf(parts, family.base)), css.join(';'), properties, name, rtl],
        );
        assert.deepEqual(shown, expected);
      }

      // A component's own declarations come before those of the app.
      const OWN: [string, string, any[], string][] = [
        ['List', 'overflow-y', [{ overflow: 'scroll' }, { overflow: 'hidden' }], 'hidden'],
        ['KeyboardAwareScrollView', 'overflow-y', [{ overflow: 'scroll' }, { overflow: 'hidden' }], 'hidden'],
        ['KeyboardToolbar', 'overflow-y', [{ overflow: 'scroll' }, { overflow: 'hidden' }], 'hidden'],
        ['Text', 'white-space', [{ whiteSpace: 'nowrap' }, { whiteSpace: 'pre-line' }], 'pre-line'],
        ['KeyboardToolbar', 'left', [{ inset: 3 }, { inset: 5 }], '5px'],
        [
          'SafeAreaView',
          'padding-bottom',
          [
            { paddingBottom: 8, padding: 4 },
            { paddingBottom: 8, padding: 5 },
          ],
          '5px',
        ],
        ['Modal', 'padding-left', [{ padding: 4 }, { paddingLeft: 9, padding: 5 }], '5px'],
      ];
      for (const [kind, property, styles, expected] of OWN)
        test(`${kind}: the app's ${Object.keys(styles[1]).join(' and ')}`, async () => {
          const used = await page.evaluate(
            async ([kind, property, styles]: [string, string, any[]]) => {
              const { mount, show } = globalThis as any;
              // The toolbar shows only while the keyboard covers a part of the window.
              const keyboard = (height: number) => {
                Object.defineProperty(visualViewport, 'height', { configurable: true, value: innerHeight - height });
                visualViewport!.dispatchEvent(new Event('resize'));
              };
              const index = mount();
              show(index, styles[0], undefined, kind);
              if (kind === 'KeyboardToolbar') {
                keyboard(300);
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              for (const style of styles) show(index, style, undefined, kind);
              const all = document.querySelectorAll(kind === 'List' ? '[role=list]' : '[data-testid=t]');
              const value = getComputedStyle(all[all.length - 1]).getPropertyValue(property);
              document.querySelector('.bake-modal')?.remove();
              if (kind === 'KeyboardToolbar') keyboard(0);
              return value;
            },
            [kind, property, styles],
          );
          assert.equal(used, expected);
        });

      for (const [title, family] of Object.entries(FAMILIES)) {
        if (name === 'react' && !family.react) continue;
        for (const [form, parts] of Object.entries(firstRenders(family)))
          test(`${title}: ${form}`, () => check([parts], family));
        for (const [form, renders] of Object.entries(updates(family)))
          test(`${title}: ${form}`, () => check(renders, family));
        for (const name of ['sides', 'side'])
          for (const [form, renders] of Object.entries(updates(family)))
            test(`${title} over the class .${name}: ${form}`, () => check(renders, family, { name }));
      }
      if (name === 'react') return;
      for (const [title, family] of Object.entries(WHOLE_FAMILIES))
        for (const rtl of title.includes('logical') ? [false, true] : [false]) {
          const all = { ...firstRenders(family), ...updates(family) } as Record<string, Part[] | [Part[], Part[]]>;
          for (const [form, value] of Object.entries(all)) {
            const renders = (Array.isArray((value[0] as any)?.[0]?.[0]) ? value : [value]) as Part[][];
            test(`${title}, ${rtl ? 'rtl' : 'ltr'}: ${form}`, () => check(renders, family, { rtl }));
          }
        }
    });
  }
}
