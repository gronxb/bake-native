// A CSS text in a style object: the browser alone decides whether it is valid, also in an update. After each
// render the element looks like a plain <div> that got the same declarations, step by step.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';
import { cssOf, histories, PARENT, TEXTS, type History } from './texts.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
const COUNT = Number(process.env.STYLE_TEXTS ?? 60);
const SEED = Number(process.env.STYLE_SEED ?? 20261210);
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { View } from '@bake-native/react';
globalThis.make = (box) => { const root = createRoot(box); return (style) => flushSync(() => root.render(<View testID="t" style={style}/>)); };
const Written = ({ s }) => <View testID="t" style={{ WRITTEN }}/>;
globalThis.makeWritten = (box) => { const root = createRoot(box); return (s) => flushSync(() => root.render(<Written s={s}/>)); };`,
  octane: `import { createRoot, flushSync } from 'octane'; import { View } from '@bake-native/octane';
function App(p) @{ <View testID="t" style={p.style}/> }
globalThis.make = (box) => { const root = createRoot(box); return (style) => flushSync(() => root.render(App, { style })); };
function Written(p) @{ <View testID="t" style={{ WRITTEN }}/> }
globalThis.makeWritten = (box) => { const root = createRoot(box); return (s) => flushSync(() => root.render(Written, { s })); };`,
};

const WRITTEN = Object.keys(TEXTS).filter((family) => family !== 'flex');

/** A row: the family, the styles of the renders, and what the last one shows. */
const ROWS: [string, History['steps'], string][] = [
  ['padding', [{ padding: 'calc(1px + 2px)', paddingTop: 4 }], '4px 3px 3px 3px'],
  ['padding', [{ paddingTop: 4, padding: '10%' }], '80px 80px 80px 80px'],
  ['padding', [{ paddingTop: 4, padding: '5 2px' }], '4px 0px 0px 0px'],
  ['padding', [{ paddingTop: 4, padding: 5 }], '5px 5px 5px 5px'],
  ['padding', [{ paddingTop: 4, padding: '-1px' }], '4px 0px 0px 0px'],
  ['padding', [{ paddingTop: 4, padding: 'auto' }], '4px 0px 0px 0px'],
  ['margin', [{ marginTop: 4, margin: 'auto' }], '300px 400px 300px 400px'],
  ['padding', [{ paddingTop: 4, padding: 'inherit' }], '33px 33px 33px 33px'],
  ['padding', [{ padding: 'inherit', paddingTop: 4 }], '4px 33px 33px 33px'],
  ['padding', [{ paddingTop: 4, padding: '3PX' }], '3px 3px 3px 3px'],
  ['padding', [{ paddingTop: 4, padding: '  1px   2px ' }], '1px 2px 1px 2px'],
  ['padding', [{ paddingTop: 4, padding: 'var(--p) 2px' }], '9px 2px 9px 2px'],
  ['padding', [{ padding: 'var(--p) 2px', paddingTop: 4 }], '4px 2px 9px 2px'],
  ['padding', [{ paddingTop: 4, padding: 'var(--p))' }], '4px 0px 0px 0px'],
  ['padding', [{ padding: 1, paddingTop: 'foo' }], '1px 1px 1px 1px'],
  ['flex', [{ flexGrow: 8, flex: 'var(--f)' }], '2 3 4px'],
  ['flex', [{ flex: 'var(--f)', flexGrow: 8 }], '8 3 4px'],
  ['flex', [{ flexGrow: 8, flex: 'inherit' }], '5 6 7px'],
  ['flex', [{ flexShrink: 7, flex: '2' }], '2 1 0%'],
  ['flex', [{ flexShrink: 7, flex: 2 }], '2 1 0px'],
  // An axis is not CSS: each of its two sides gets the text.
  ['padding', [{ padding: 1, paddingVertical: '2px' }], '2px 1px 2px 1px'],
  ['padding', [{ padding: 1, paddingVertical: '1px 2px' }], '1px 1px 1px 1px'],
  ['padding', [{ paddingVertical: '8px' }, { paddingVertical: '1px 2px' }], '8px 0px 8px 0px'],
  // An empty text removes, as on a plain <div>. So does a blank one: TODO.
  ['padding', [{ paddingTop: 4, padding: '' }], '0px 0px 0px 0px'],
  ['padding', [{ padding: 8 }, { padding: '' }], '0px 0px 0px 0px'],
  ['padding', [{ padding: '', paddingTop: 4 }], '4px 0px 0px 0px'],
  // Updates with texts that Chromium accepts: as a new element.
  [
    'padding',
    [
      { padding: '8px', paddingTop: 4 },
      { padding: '6px', paddingTop: 4 },
    ],
    '4px 6px 6px 6px',
  ],
  ['padding', [{ padding: 'var(--p)', paddingTop: 4 }, { padding: 'var(--p)' }], '9px 9px 9px 9px'],
  ['padding', [{ padding: 'var(--p)', paddingTop: 4 }, { paddingTop: 4 }], '4px 0px 0px 0px'],
  ['padding', [{ padding: '8px' }, { padding: 5 }, { padding: '1px 2px' }], '1px 2px 1px 2px'],
  ['padding', [{ padding: '8px', paddingTop: 4 }, undefined], '0px 0px 0px 0px'],
  // A refused text leaves the value of its key there, and the next valid one replaces it.
  ['padding', [{ padding: '8px' }, { padding: '5 2px' }], '8px 8px 8px 8px'],
  ['padding', [{ padding: 8 }, { padding: 'foo' }], '8px 8px 8px 8px'],
  ['padding', [{ padding: 8 }, { padding: 'foo' }, { padding: '7px' }], '7px 7px 7px 7px'],
  ['padding', [{ padding: 8 }, { padding: 'foo' }, undefined], '0px 0px 0px 0px'],
  [
    'padding',
    [
      { paddingTop: 4, padding: '8px' },
      { paddingTop: 4, padding: 'foo' },
    ],
    '4px 8px 8px 8px',
  ],
  [
    'padding',
    [
      { padding: 8, paddingTop: 4 },
      { padding: 'foo', paddingTop: 4 },
    ],
    '4px 8px 8px 8px',
  ],
  ['padding', [{ paddingTop: '8px' }, { paddingTop: 'auto' }], '8px 0px 0px 0px'],
  ['padding', [{ padding: '8px' }, { paddingTop: 'auto' }], '0px 0px 0px 0px'],
  ['flex', [{ flex: 2 }, { flex: 'foo' }], '2 1 0px'],
];

/** Wrong writers. The histories have to tell each of them from the plain element. */
const WRONG = {
  'splits a refused text': `(n, now) => { for (const [k, v] of now) { const parts = v.trim().split(/\\s+/);
    if (/^(padding|margin)$/.test(k) && parts.length > 1) ['top', 'right', 'bottom', 'left'].forEach((s, i) => n.style.setProperty(k + '-' + s, parts[i] ?? parts[i - 2] ?? parts[0]));
    else n.style.setProperty(k, v); } }`,
  'removes an earlier side because of a refused text': `(n, now) => { for (const [k, v] of now) { if (!CSS.supports(k, v)) n.style.removeProperty(k); n.style.setProperty(k, v); } }`,
  'keeps a value whose key is gone': `(n, now) => { for (const [k, v] of now) n.style.setProperty(k, v); }`,
  'a refused text blocks the next valid one': `(n, now) => { n.stuck ??= new Set(); for (const [k, v] of now) { if (!CSS.supports(k, v)) n.stuck.add(k); if (!n.stuck.has(k)) n.style.setProperty(k, v); } }`,
};

let browser: any;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

for (const name of ['react', 'octane'] as const) {
  describe(name, () => {
    let page: any;
    beforeAll(async () => {
      // The same style as an object that the build can read. Octane makes such a View a host element
      // (lower-views.ts), but never one with `flex`.
      const object = name === 'react' ? 's' : 'p.s';
      const written = WRITTEN.map((family) => `${family}: ${object}.${family}`);
      const code = await bundle(name, APPS[name].replace('{ WRITTEN }', `{ ${written.join(', ')} }`), {});
      page = await browser.newPage();
      await page.setContent(`<!doctype html><body></body>`);
      await page.addScriptTag({ type: 'module', content: code });
      await page.waitForFunction(() => (globalThis as any).make, null, { timeout: 10_000 });
    });

    /**
     * After each step, what the element of the component shows, and what a plain element shows that got the same
     * steps: a key that is gone is removed, and each declaration is written in the order of the object. `wrong` is a
     * writer in place of the component.
     */
    const run = (
      list: History[],
      make = 'make',
      wrong = '',
    ): Promise<{ shown: [string, string][]; refused: boolean }[]> =>
      page.evaluate(
        ([list, inherited, make, wrong]: [any[], string, string, string]) => {
          const read = (element: Element, names: string[]) =>
            names.map((name) => getComputedStyle(element).getPropertyValue(name)).join(' ');
          const write = wrong && (0, eval)(wrong);
          return list.map(({ steps, css, names }) => {
            const box = document.body.appendChild(document.createElement('div'));
            box.style.cssText = inherited;
            const plain = document.createElement('div');
            const other = document.createElement('div');
            const render = write ? null : (globalThis as any)[make](box);
            let before: [string, string][] = [];
            const shown = steps.map((style: any, i: number) => {
              const now: [string, string][] = css[i];
              const gone = before.filter(([key]) => !now.some(([name]) => name === key));
              before = now;
              if (write) {
                if (!wrong.startsWith(`(n, now) => { for (const [k, v] of now) n.style`))
                  for (const [key] of gone) other.style.removeProperty(key);
                write(other, now);
                if (!other.parentElement) box.append(other);
              } else render(style ?? undefined);
              const view = box.firstElementChild!;
              const own = read(view, names);
              plain.className = view.className;
              for (const [key] of gone) plain.style.removeProperty(key);
              for (const [key, text] of now) plain.style.setProperty(key, text);
              view.replaceWith(plain);
              const want = read(plain, names);
              plain.replaceWith(view);
              return [own, want];
            });
            box.remove();
            const refused = css.flat().some(([key, text]: [string, string]) => !CSS.supports(key, text));
            return { shown, refused };
          });
        },
        [
          list.map(({ family, steps }) => ({
            steps,
            css: steps.map((style) => cssOf(style ?? {})),
            names: TEXTS[family].read,
          })),
          PARENT,
          make,
          wrong,
        ],
      );
    const differing = (list: History[], results: Awaited<ReturnType<typeof run>>) =>
      results
        .flatMap(({ shown }, i) => {
          const at = shown.findIndex(([own, want]) => own !== want);
          return at < 0 ? [] : [{ steps: JSON.stringify(list[i].steps.slice(0, at + 1)), shown: shown[at] }];
        })
        .sort((a, b) => a.steps.length - b.steps.length);

    for (const [family, steps, expected] of ROWS)
      test(steps.map((style) => JSON.stringify(style) ?? 'no style').join(', then '), async () => {
        const [{ shown }] = await run([{ family, steps }]);
        assert.equal(shown.at(-1)![0], expected);
        assert.equal(shown.at(-1)![1], expected);
      });

    // The limit: a style object has one value for each side, so an axis takes the place of a side before it, also
    // when the browser then refuses its text. A plain element would keep the 1px.
    test('an axis with a refused text after a side', async () => {
      const [{ shown }] = await run([{ family: 'padding', steps: [{ paddingTop: 1, paddingVertical: '1px 2px' }] }]);
      assert.deepEqual(shown, [['0px 0px 0px 0px', '1px 0px 0px 0px']]);
    });

    // The same three steps in each way to write a style: the object from outside, and one that the build can read.
    for (const make of ['make', 'makeWritten'])
      test(`${make === 'make' ? 'a style object' : 'a style written in the element'}: valid, refused, valid`, async () => {
        const [{ shown }] = await run(
          [{ family: 'padding', steps: ['8px', 'foo', '7px'].map((padding) => ({ padding })) }],
          make,
        );
        assert.deepEqual(
          shown.map(([own]) => own.split(' ')[0]),
          ['8px', '8px', '7px'],
        );
        const list = WRITTEN.flatMap((family) =>
          TEXTS[family].words.map((text) => ({
            family,
            steps: [TEXTS[family].words[2], text, TEXTS[family].words[1]].map((value) => ({ [family]: value })),
          })),
        );
        assert.deepEqual(differing(list, await run(list, make)), []);
      });

    for (const family of Object.keys(TEXTS))
      test(`${family}: ${COUNT} histories of texts, numbers and sides`, async () => {
        const list = histories(family, COUNT, SEED, name === 'react');
        const results = await run(list);
        const refused = results.filter((result) => result.refused).length;
        if (process.env.STYLE_TEXTS) console.log(`${name} ${family}: ${refused} of ${list.length} with a refused text`);
        assert.ok(refused > list.length / 4 && refused < list.length, `${refused} with a refused text`);
        const wrong = differing(list, results);
        assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${list.length} differ`);
      }, 60_000);

    if (name === 'octane')
      for (const [title, writer] of Object.entries(WRONG))
        test(`the histories find a writer that ${title}`, async () => {
          const list = [...histories('padding', 60, SEED), ...histories('margin', 60, SEED)];
          assert.notEqual(differing(list, await run(list, 'make', writer)).length, 0);
        });
  });
}
