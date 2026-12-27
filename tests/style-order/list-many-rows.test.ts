// A <List> in Chromium whose rows are much smaller than their estimate. Each measured batch lets in only a few
// more rows, and a renderer allows about 50 updates inside each other.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const list = `<List {...p.list} data={p.data} keyExtractor={(row) => row} estimatedItemHeight={177}
  style={{ height: 600, width: 300, flexShrink: 0 }} renderItem={({ item }) => <View testID={item} style={{ height: p.height, flexShrink: 0 }}/>}/>`;
const show = `globalThis.show = (props) => {
  const box = document.body.appendChild(document.createElement('div')), root = createRoot(box);
  const data = (data) => flushSync(() => RENDER({ ...props, data }));
  data(props.data);
  return { list: box.querySelector('[role=list]'), data, end: () => { root.unmount(); box.remove(); } };
};`;
const APPS = {
  react: `import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { List, View } from '@bake-native/react';
const App = (p) => ${list};
${show.replace('RENDER(', 'draw(root, ')}
const draw = (root, props) => root.render(<App {...props}/>);`,
  octane: `import { createRoot, flushSync } from 'octane'; import { List, View } from '@bake-native/octane';
function App(p) @{ ${list} }
${show.replace('RENDER(', 'root.render(App, ')}`,
};
const rows = (count: number, name = 'r') => Array.from({ length: count }, (_, i) => name + i);

async function open(browser: any, name: 'react' | 'octane', source: string, errors: string[], dev = false) {
  const page = await browser.newPage();
  page.on('pageerror', (error: Error) => errors.push(error.message));
  const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
  await page.setContent(`<style>${css} body { margin: 0 }</style><body></body>`);
  await page.addScriptTag({ type: 'module', content: await bundle(name, source, { dev }) });
  await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
  // The rows on the screen, once nothing has changed for 5 frames.
  await page.evaluate(() => {
    const g = globalThis as any;
    g.frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    g.look = (list: any) => {
      const { top, bottom } = list.getBoundingClientRect();
      const seen = [...list.querySelectorAll('[data-testid]')]
        .map((row: any) => [row.dataset.testid, row.getBoundingClientRect()])
        .filter(([, box]) => box.bottom > top && box.top < bottom)
        .sort((a, b) => a[1].top - b[1].top)
        .map(([id, box]) => [id, box.top - top]);
      return {
        count: seen.length,
        first: seen[0],
        last: seen.at(-1),
        height: list.scrollHeight,
        top: list.scrollTop,
      };
    };
    g.settle = async (list: any) => {
      for (let same = 0, last = ''; same < 5; await g.frame()) {
        const now = JSON.stringify(g.look(list));
        same = now === last ? same + 1 : 0;
        last = now;
      }
      return g.look(list);
    };
  });
  return page;
}

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let browser: any;
    let page: any;
    const errors: string[] = [];
    beforeAll(async () => {
      browser = await chromium.launch();
      page = await open(browser, name, APPS[name], errors);
    });
    afterAll(() => browser?.close());

    test('3000 rows of 2 px fill the screen', async () => {
      const got = await page.evaluate(async (data: string[]) => {
        const g = globalThis as any;
        const app = g.show({ data, height: 2 });
        const end = await g.settle(app.list);
        app.end();
        return end;
      }, rows(3000));
      assert.deepEqual(errors.splice(0), []);
      assert.deepEqual([got.count, got.first, got.last], [300, ['r0', 0], ['r299', 598]]);
    });

    test('the page hears a click while the rows are still measured', async () => {
      const got = await page.evaluate(async (data: string[]) => {
        const g = globalThis as any;
        const button = document.body.appendChild(document.createElement('button'));
        const app = g.show({ data, height: 1 });
        const atClick = new Promise((done, fail) => {
          button.onclick = () =>
            app.list.isConnected ? done(g.look(app.list).count) : fail(new Error('the List is gone'));
        });
        setTimeout(() => button.click());
        const click = await atClick;
        const end = await g.settle(app.list);
        app.end();
        button.remove();
        return { click, end: end.count };
      }, rows(3000));
      assert.deepEqual(errors.splice(0), []);
      assert.equal(got.end, 600);
      assert.ok(got.click > 0 && got.click < 600, `${got.click} rows at the click`);
    });

    test('rows that come in front while the others are still measured keep every height right', async () => {
      const got = await page.evaluate(
        async ([data, next]: string[][]) => {
          const g = globalThis as any;
          const app = g.show({ data, height: 2 });
          app.data(next);
          const end = await g.settle(app.list);
          app.end();
          return end;
        },
        [rows(3000), [...rows(3, 'n'), ...rows(3000)]],
      );
      assert.deepEqual(errors.splice(0), []);
      assert.deepEqual([got.count, got.first, got.last], [300, ['n0', 0], ['r296', 598]]);
    });

    test('a List that starts at its end stays there in every frame', async () => {
      const got = await page.evaluate(async (data: string[]) => {
        const g = globalThis as any;
        const app = g.show({ data, height: 2, list: { stickyToBottom: true } });
        const off: number[] = [];
        for (let i = 0; i < 40; i++) {
          await new Promise((done) => requestAnimationFrame(done));
          const last = app.list.querySelector('[data-testid=r2999]')?.getBoundingClientRect().bottom;
          const gap = last === undefined ? NaN : last - app.list.getBoundingClientRect().bottom;
          if (!(Math.abs(gap) <= 1)) off.push(gap);
        }
        const end = await g.settle(app.list);
        app.end();
        return { off, end };
      }, rows(3000));
      assert.deepEqual(errors.splice(0), []);
      assert.deepEqual(got.off, []);
      assert.deepEqual([got.end.count, got.end.last[0]], [300, 'r2999']);
    });

    test('a List that goes away while its rows are measured makes no error', async () => {
      const calls = await page.evaluate(async (data: string[]) => {
        const g = globalThis as any;
        const app = g.show({ data, height: 1 });
        app.end();
        for (let i = 0; i < 3; i++) await g.frame();
        return document.querySelectorAll('[role=list]').length;
      }, rows(3000));
      assert.equal(calls, 0);
      assert.deepEqual(errors.splice(0), []);
    });
  });

// React runs the effects of a development build twice under StrictMode: the List stops and starts again.
test('3000 rows of 2 px fill the screen under StrictMode', async () => {
  const browser = await chromium.launch();
  try {
    const errors: string[] = [];
    const strict = `import { StrictMode, useLayoutEffect } from 'react';
globalThis.effects = 0;
const Twice = ({ children }) => { useLayoutEffect(() => { globalThis.effects++; }, []); return children; };
${APPS.react.replace('<App {...props}/>', '<StrictMode><Twice><App {...props}/></Twice></StrictMode>')}`;
    const page = await open(browser, 'react', strict, errors, true);
    const got = await page.evaluate(async (data: string[]) => {
      const g = globalThis as any;
      const app = g.show({ data, height: 2 });
      const end = await g.settle(app.list);
      app.end();
      return { effects: g.effects, end };
    }, rows(3000));
    assert.deepEqual(errors, []);
    assert.equal(got.effects, 2);
    assert.deepEqual([got.end.count, got.end.first, got.end.last], [300, ['r0', 0], ['r299', 598]]);
  } finally {
    await browser.close();
  }
});
