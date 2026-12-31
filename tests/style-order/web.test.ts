import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';
import {
  FAMILIES,
  firstRenders,
  longhands,
  styleOf,
  TEXT_FAMILIES,
  updates,
  VARIABLES,
  WHOLE_FAMILIES,
  written,
  type Part,
} from './families.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const setup = `const roots = [];
globalThis.mount = () => { const box = document.body.appendChild(document.createElement('div')); roots.push(makeRoot(box)); return roots.length - 1; };
globalThis.show = (i, style, name, kind) => { return roots[i](style, name, kind); };`;
const APPS = {
  react: {
    source: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { KeyboardAwareScrollView, KeyboardToolbar, List, Modal, SafeAreaView, Text, View } from '@bake-native/react';
const App = (p) => p.kind === 'List' ? <List data={[1]} itemHeight={20} renderItem={() => null} style={p.style}/>
  : p.kind === 'KeyboardAwareScrollView' ? <KeyboardAwareScrollView testID="t" style={p.style}/>
  : p.kind === 'KeyboardToolbar' ? <KeyboardToolbar testID="t" style={p.style}/>
  : p.kind === 'SafeAreaView' ? <SafeAreaView testID="t" style={p.style}/>
  : p.kind === 'SafeAreaView without edges' ? <SafeAreaView testID="t" edges={[]} style={p.style}/>
  : p.kind === 'Text' ? <Text testID="t" style={p.style}>a</Text>
  : p.kind === 'Modal' ? <Modal visible testID="t" style={p.style}/>
  : <View testID="t" className={p.name} style={p.style}/>;
const makeRoot = (box) => { const root = createRoot(box); return (style, name, kind) => { flushSync(() => root.render(<App style={style} name={name} kind={kind}/>)); return box; }; };
${setup}`,
  },
  octane: {
    source: `import { createRoot, flushSync } from 'octane'; import { KeyboardAwareScrollView, KeyboardToolbar, List, Modal, SafeAreaView, Text, View } from '@bake-native/octane';
function App(p) @{
  @if (p.kind === 'List') { <List data={[1]} itemHeight={20} renderItem={() => null} style={p.style}/> }
  @else if (p.kind === 'KeyboardAwareScrollView') { <KeyboardAwareScrollView testID="t" style={p.style}/> }
  @else if (p.kind === 'KeyboardToolbar') { <KeyboardToolbar testID="t" style={p.style}/> }
  @else if (p.kind === 'SafeAreaView') { <SafeAreaView testID="t" style={p.style}/> }
  @else if (p.kind === 'SafeAreaView without edges') { <SafeAreaView testID="t" edges={[]} style={p.style}/> }
  @else if (p.kind === 'Text') { <Text testID="t" style={p.style}>a</Text> }
  @else if (p.kind === 'Modal') { <Modal visible={true} testID="t" style={p.style}/> }
  @else { <View testID="t" class={p.name} style={p.style}/> }
}
const makeRoot = (box) => { const root = createRoot(box); return (style, name, kind) => { flushSync(() => root.render(App, { style, name, kind })); return box; }; };
${setup}`,
  },
};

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
        const code = await bundle(name, APPS[name].source, { dev });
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

      // Of an update that changes only the padding, the browser would also set the sides that stay.
      test('SafeAreaView: an update of the padding keeps a side with a value of its own', async () => {
        const session = await page.context().newCDPSession(page);
        const insets = (top: number, bottom: number) =>
          session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
        await insets(20, 30);
        const used = await page.evaluate(() => {
          const { mount, show } = globalThis as any;
          const index = mount();
          const read = () => {
            const all = document.querySelectorAll('[data-testid=t]');
            const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(all[all.length - 1]);
            return [paddingTop, paddingRight, paddingBottom, paddingLeft].join(' ');
          };
          return [5, 6].map((padding) => {
            show(index, { padding, paddingBottom: 8 }, undefined, 'SafeAreaView');
            return read();
          });
        });
        await insets(0, 0);
        assert.deepEqual(used, ['25px 5px 38px 5px', '26px 6px 38px 6px']);
      });

      test('SafeAreaView: no edges and no style', async () => {
        const used = await page.evaluate(() => {
          const { mount, show } = globalThis as any;
          show(mount(), undefined, undefined, 'SafeAreaView without edges');
          const all = document.querySelectorAll('[data-testid=t]');
          return getComputedStyle(all[all.length - 1]).padding;
        });
        assert.equal(used, '0px');
      });

      test('a custom property reaches a grandchild, changes, and goes again', async () => {
        const colors = await page.evaluate(() => {
          const { mount, show } = globalThis as any;
          const index = mount();
          let leaf: Element | undefined;
          return [{ '--accent': 'red', '--count': 2 }, { '--accent': 'blue', '--count': 3 }, { '--count': 3 }, {}].map(
            (style) => {
              const view = show(index, style).firstElementChild;
              if (!leaf) {
                view.innerHTML = '<p><b style="color:var(--accent,lime);opacity:calc(var(--count,1) / 10)"></b></p>';
                leaf = view.querySelector('b')!;
              }
              const { color, opacity } = getComputedStyle(leaf);
              return color + ' ' + opacity;
            },
          );
        });
        assert.deepEqual(colors, [
          'rgb(255, 0, 0) 0.2',
          'rgb(0, 0, 255) 0.3',
          'rgb(0, 255, 0) 0.3',
          'rgb(0, 255, 0) 0.1',
        ]);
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
      for (const [title, family] of Object.entries(WHOLE_FAMILIES)) {
        if (name === 'react' && !family.react) continue;
        for (const rtl of title.includes('logical') ? [false, true] : [false]) {
          const all = { ...firstRenders(family), ...updates(family) } as Record<string, Part[] | [Part[], Part[]]>;
          for (const [form, value] of Object.entries(all)) {
            const renders = (Array.isArray((value[0] as any)?.[0]?.[0]) ? value : [value]) as Part[][];
            test(`${title}, ${rtl ? 'rtl' : 'ltr'}: ${form}`, () => check(renders, family, { rtl }));
          }
        }
      }
      for (const [title, { short, long, split }] of Object.entries(TEXT_FAMILIES)) {
        const family = {
          short: [...short, 0],
          long: [...long, 0],
          react: true,
          read: split.map(([key]) => key),
        } as any;
        for (const parts of [[[short, long]], [[long, short]], [[short], [long]], [[long], [short]]] as Part[][])
          test(`${title}: ${JSON.stringify(styleOf(parts))}`, () => check([parts], family));
        test(`${title}: the longhand goes`, () => check([[[short, long]], [[short]]], family));
        test(`${title}: only the longhand changes`, () => check([[[short, [long[0], 9]]], [[short, long]]], family));
      }
    });
  }
}
