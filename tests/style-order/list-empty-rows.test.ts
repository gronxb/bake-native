// A <List> in Chromium whose rows render nothing, or stop doing so: closed sections, filtered rows. A row of
// height 0 takes no place, few of them have an element, and one that grows again is seen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');

const INITIAL_COUNT = 24;
// `p.closed` and `p.open` are state outside of the data: the rows of that name render nothing, but for these.
// `p.sections` too: it names the open sections, and the rows of all others (`s2-r5`) render nothing.
const list = `<List {...p.list} data={p.data} keyExtractor={(row) => row.id} estimatedItemHeight={177}
  style={{ height: 600, width: 300, flexShrink: 0 }} renderItem={({ item }) => item.height && (item.id[0] !== p.closed || p.open?.includes(item.id))
    && (!p.sections || item.id[0] !== 's' || p.sections.includes(item.id.split('-')[0]))
    ? <View testID={item.id} style={{ height: item.height, flexShrink: 0 }}/> : null}/>`;
const show = `globalThis.show = (first) => {
  const box = document.body.appendChild(document.createElement('div')), root = createRoot(box);
  let props = first;
  const set = (next) => { props = { ...props, ...next }; flushSync(() => RENDER(props)); };
  set({});
  return { box, list: box.querySelector('[role=list]'), set, end: () => { root.unmount(); box.remove(); } };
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
type Row = { id: string; height: number };
const rows = (name: string, count: number, height: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: name + i, height }));

/** Runs in the page. */
function tools() {
  const g = globalThis as any;
  g.frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  g.look = (list: any) => {
    const { top, bottom } = list.getBoundingClientRect();
    const seen = [...list.querySelectorAll('[data-testid]')]
      .map((row: any) => [row.dataset.testid, row.getBoundingClientRect()])
      .filter(([, box]) => box.bottom > top && box.top < bottom)
      .sort((a, b) => a[1].top - b[1].top)
      .map(([id, box]) => [id, box.top - top]);
    return { seen, height: list.scrollHeight, elements: list.querySelectorAll('[data-bake-slot]').length };
  };
  g.settle = async (list: any) => {
    for (let same = 0, last = ''; same < 4; await g.frame()) {
      const now = JSON.stringify([g.look(list), list.scrollTop]);
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return g.look(list);
  };
  g.scroll = async (list: any, top: number) => {
    list.scrollTop = top;
    return g.settle(list);
  };
  /** Every row that a reader sees from the first offset to the end. */
  g.readAll = async (list: any) => {
    const all: string[] = [];
    await g.scroll(list, 0);
    for (;;) {
      for (const [id] of g.look(list).seen) if (!all.includes(id)) all.push(id);
      const from = list.scrollTop;
      list.scrollTop = from + 500;
      for (let i = 0; i < 3; i++) await g.frame();
      if (list.scrollTop === from) return all;
    }
  };
}

for (const name of ['react', 'octane'] as const)
  describe(name, () => {
    let browser: any;
    let page: any;
    const errors: string[] = [];
    const run = async (body: (g: any, data: any) => Promise<any>, data: any) => {
      const got = await page.evaluate(`(${body})(globalThis, ${JSON.stringify(data)})`);
      assert.deepEqual(errors.splice(0), []);
      return got;
    };
    beforeAll(async () => {
      browser = await chromium.launch();
      page = await browser.newPage();
      page.on('pageerror', (error: Error) => errors.push(error.message));
      const css = readFileSync(join(import.meta.dirname, `../../packages/${name}/src/primitives.css`), 'utf8');
      await page.setContent(`<style>${css} body { margin: 0 }</style><body></body>`);
      await page.addScriptTag({ type: 'module', content: await bundle(name, APPS[name], {}) });
      await page.waitForFunction(() => (globalThis as any).show, null, { timeout: 10_000 });
      await page.evaluate(tools);
    });
    afterAll(() => browser?.close());

    test('a row that becomes empty takes no place, and takes its new height later', async () => {
      const data = rows('r', 6, 200);
      const changed = (height: number) => data.map((row, i) => (i === 1 ? { ...row, height } : row));
      const got = await run(
        async (g, [open, closed, lower]) => {
          const app = g.show({ data: open });
          const out = [await g.settle(app.list)];
          for (const data of [closed, lower]) {
            app.set({ data });
            out.push(await g.settle(app.list));
          }
          app.end();
          return out.map(({ seen, height }: any) => [height, seen]);
        },
        [data, changed(0), changed(90)],
      );
      assert.deepEqual(got, [
        [1200, [['r0', 0], ['r1', 200], ['r2', 400]]], // prettier-ignore
        [1000, [['r0', 0], ['r2', 200], ['r3', 400]]], // prettier-ignore
        [1090, [['r0', 0], ['r1', 200], ['r2', 290], ['r3', 490]]], // prettier-ignore
      ]);
    });

    for (const count of [400, 3000])
      test(`${count} empty rows in front take no place and have few elements`, async () => {
        const got = await run(
          async (g, data) => {
            const app = g.show({ data });
            const end = await g.settle(app.list);
            app.end();
            return end;
          },
          [...rows('e', count, 0), ...rows('r', 5, 300)],
        );
        assert.deepEqual([got.height, got.seen], [1500, [['r0', 0], ['r1', 300]]]); // prettier-ignore
        assert.ok(got.elements <= INITIAL_COUNT + 5, `${got.elements} elements`);
      });

    test('a List that is hidden keeps the heights of its rows', async () => {
      const got = await run(
        async (g, data) => {
          const app = g.show({ data });
          const before = await g.scroll(app.list, 130);
          app.box.style.display = 'none';
          for (let i = 0; i < 4; i++) await g.frame();
          app.box.style.display = '';
          app.list.scrollTop = 130;
          const after = await g.settle(app.list);
          app.end();
          return { before, after };
        },
        rows('r', 40, 60),
      );
      assert.deepEqual(got.after, got.before);
    });

    test('400 rows close and open again without new data: the reader stays, every row can be reached', async () => {
      const data = [...rows('h', 3, 100), ...rows('r', 400, 40), ...rows('t', 30, 100)];
      const got = await run(async (g, data) => {
        const app = g.show({ data });
        const open = await g.readAll(app.list);
        app.set({ closed: 'r' });
        await g.scroll(app.list, 0);
        const closed = await g.readAll(app.list);
        // The reader is just behind the closed rows.
        const at = [await g.scroll(app.list, 350)];
        app.set({ closed: undefined });
        at.push(g.look(app.list), await g.settle(app.list));
        const again = await g.readAll(app.list);
        app.end();
        return { open, closed, at: at.map(({ seen }: any) => seen.find(([id]: any) => id === 't1')), again };
      }, data);
      const all = data.map(({ id }) => id);
      assert.deepEqual(got.open, all);
      assert.deepEqual(
        got.closed,
        all.filter((id) => id[0] !== 'r'),
      );
      assert.deepEqual(got.at, [['t1', 50], ['t1', 50], ['t1', 50]]); // prettier-ignore
      assert.deepEqual(got.again, all);
    });

    test('a few of 400 closed rows open without new data: all of them are found', async () => {
      const open = ['r0', 'r100', 'r250', 'r399'];
      const got = await run(
        async (g, { data, open }) => {
          const app = g.show({ data, closed: 'r' });
          await g.settle(app.list);
          const behind = app.list.querySelector('[data-testid=t0]');
          app.set({ open });
          await g.settle(app.list);
          const kept = behind === app.list.querySelector('[data-testid=t0]');
          const all = await g.readAll(app.list);
          app.end();
          return { kept, all: all.filter((id: string) => id[0] === 'r') };
        },
        { data: [...rows('h', 1, 50), ...rows('r', 400, 40), ...rows('t', 30, 100)], open },
      );
      assert.deepEqual(got, { kept: true, all: open });
    });

    test('one of 400 empty rows gets a height with new data, and all rows are new objects', async () => {
      const data = [...rows('h', 1, 50), ...rows('r', 400, 0), ...rows('t', 30, 100)];
      const got = await run(
        async (g, [data, next]) => {
          const app = g.show({ data });
          await g.settle(app.list);
          const behind = app.list.querySelector('[data-testid=t0]');
          app.set({ data: next });
          const { seen } = await g.settle(app.list);
          const kept = behind === app.list.querySelector('[data-testid=t0]');
          app.end();
          return { kept, seen: seen.slice(0, 3) };
        },
        [data, data.map((row) => (row.id === 'r200' ? { ...row, height: 40 } : { ...row }))],
      );
      assert.deepEqual(got, { kept: true, seen: [['h0', 0], ['r200', 50], ['t0', 90]] }); // prettier-ignore
    });

    // Sections with a header and 100 rows. Which ones are open is state outside of `data`.
    for (const [count, header, order] of [
      [5, 60, ['s1', 's4']],
      [30, 20, ['s29']],
      [30, 20, ['s0', 's29']],
    ] as const)
      test(`${count} closed sections: ${order.join(', then ')} opens and closes again`, async () => {
        const data = Array.from({ length: count }, (_, i) => [
          { id: 'h' + i, height: header },
          ...rows(`s${i}-r`, 100, 40),
        ]).flat();
        const got = await run(
          async (g, { data, size, order }) => {
            const app = g.show({ data, sections: [] });
            const closed = await g.settle(app.list);
            const opened = [];
            for (const section of order) {
              app.set({ sections: [section] });
              const { height } = await g.settle(app.list);
              // The header goes to the top, and the first row of its section is right below.
              const { seen } = await g.scroll(app.list, Number(section.slice(1)) * size);
              opened.push([height > closed.height, ...seen.slice(0, 2).map(([id]: any) => id)]);
              await g.scroll(app.list, 0);
              app.set({ sections: [] });
              await g.settle(app.list);
            }
            const again = await g.settle(app.list);
            app.end();
            return { closed, opened, again };
          },
          { data, size: header, order },
        );
        assert.deepEqual(
          got.opened,
          order.map((section) => [true, 'h' + section.slice(1), section + '-r0']),
        );
        assert.equal(got.closed.height, Math.max(600, count * header));
        assert.deepEqual([got.again.height, got.again.seen], [got.closed.height, got.closed.seen]);
        // The headers, one empty row of each section, and no more than the limit when that is higher.
        const limit = count + Math.max(INITIAL_COUNT, count);
        for (const { elements } of [got.closed, got.again]) assert.ok(elements <= limit, `${elements} elements`);
      });

    test('rows that open while none of them has an element are measured when the reader comes', async () => {
      const data = [...rows('h', 3, 100), ...rows('r', 400, 40), ...rows('t', 40, 100)];
      const got = await run(async (g, data) => {
        const app = g.show({ data, closed: 'r' });
        await g.settle(app.list);
        await g.scroll(app.list, 3000);
        app.set({ closed: undefined });
        await g.settle(app.list);
        const all = await g.readAll(app.list);
        app.end();
        return all;
      }, data);
      assert.deepEqual(
        got,
        data.map(({ id }) => id),
      );
    });
  });
