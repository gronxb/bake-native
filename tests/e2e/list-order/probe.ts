// What React and Octane do to the rows of a list when their order in the document changes, in Chromium:
//   node tests/e2e/list-order/probe.ts [--browser chromium|webkit|firefox] [--channel chrome]
// The page is a keyed list of 12 absolutely placed rows, as `List` renders them, without `List` itself.
// The order starts as scrolling leaves it, with one break, and becomes the order on the screen. It prints:
//   moved   what a moved row that is on the screen loses: a playing video, an iframe, a CSS animation,
//           the position of a horizontal scroller, a text selection
//   tab     where a real Tab and Shift+Tab go when the order changes on the keydown, and the events that
//           the page (`blur 8`) and the renderer's own handlers (`app:blur 8`) see
//   ime     the same for a field with an open Korean syllable
//   tree    the order of the rows in the accessibility tree
//   press   whether a pressed row still gets its click, and the events when a click takes the focus away
// Everything runs twice: with `Element.moveBefore`, and without it as in a browser that lacks it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { compile } from 'octane/compiler';
import * as playwright from 'playwright';
import { build } from 'vite';

const { values } = parseArgs({
  options: { browser: { type: 'string', default: 'chromium' }, channel: { type: 'string' } },
});
const here = import.meta.dirname;
const URL_ = 'http://list-order.test/';
const SORTED = Array.from({ length: 12 }, (_, i) => i);
/** The document starts with row `lead`, as after scrolling. */
const turned = (lead: number) => [...SORTED.slice(lead), ...SORTED.slice(0, lead)];
const [FIRST, LAST] = [0, 11];
const LEAD = 8; // rows 8 to 11 are before the break

const REACT = `
import { createElement as h, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './probe-page.ts';
function App({ first }) {
  const [order, setOrder] = useState(first);
  useLayoutEffect(() => { window.reorder = setOrder; }, []);
  return h('div', { id: 'list' }, order.map((row) =>
    h('div', { key: row, className: 'row', 'data-row': row, style: { top: row * window.rowHeight + 'px' } },
      h('input', { 'aria-label': 'Row ' + row,
        onFocus: () => window.app('focus', row), onBlur: () => window.app('blur', row) }),
      h('div', { className: 'content', ref: (el) => { if (el) window.fill(el, row); } }))));
}
window.mount = (first) => createRoot(document.getElementById('root')).render(h(App, { first }));
`;
const OCTANE = `
import { createRoot, useLayoutEffect, useState } from 'octane';
import './probe-page.ts';
function App(props) @{
  const [order, setOrder] = useState(props.first);
  useLayoutEffect(() => { window.reorder = setOrder; }, []);
  <div id="list">
    @for (const row of order; key row) {
      <div class="row" data-row={row} style={{ top: row * window.rowHeight + 'px' }}>
        <input aria-label={'Row ' + row}
          onFocus={() => window.app('focus', row)} onBlur={() => window.app('blur', row)} />
        <div class="content" ref={(el) => { if (el) window.fill(el, row); }} />
      </div>
    }
  </div>
}
window.mount = (first) => createRoot(document.getElementById('root')).render(App, { first });
`;
const HTML = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 14px sans-serif }
  #list { position: relative }
  .row { position: absolute; left: 0; right: 0; height: 30px }
  .content { display: flex; gap: 8px }
  video, iframe { width: 60px; height: 40px; border: 0 }
  .spin { width: 30px; height: 30px; background: teal; animation: spin 20s linear infinite }
  @keyframes spin { to { transform: rotate(360deg) } }
  .scroller { width: 80px; height: 30px; overflow-x: auto }
  .scroller div { width: 400px; height: 10px; background: orange }
</style><button id="before">before</button><div id="root"></div>
<button id="after" style="position:absolute;top:1230px">after</button><script src="/page.js"></script>`;

async function bundle(name: 'react' | 'octane'): Promise<string> {
  const id = join(here, `probe-${name}.js`).replaceAll('\\', '/');
  const code = name === 'react' ? REACT : compile(OCTANE, 'probe.tsrx', { mode: 'client', hmr: false }).code;
  const result = await build({
    configFile: false,
    root: here,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'probe-entry',
        enforce: 'pre',
        resolveId: (source) => (source.replaceAll('\\', '/') === id ? id : null),
        load: (path) => (path === id ? code : null),
      },
    ],
    build: { write: false, lib: { entry: id, formats: ['iife'], name: 'probe' } },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  return outputs[0]!.output.find((item) => item.type === 'chunk')!.code!;
}

type Page = playwright.Page;
const js = <T>(page: Page, run: (w: any) => T | Promise<T>) =>
  page.evaluate(`(${run.toString()})(window)`) as Promise<T>;

const type = playwright[values.browser as 'chromium' | 'webkit' | 'firefox'];
const browser = await type.launch({ channel: values.channel });
const chromium = values.browser === 'chromium';
const clip = readFileSync(join(here, '../video/clip.mp4'));
const blank = await browser.newPage();
const hasMove = await blank.evaluate(() => 'moveBefore' in Element.prototype);
await blank.close();
console.log(
  `${values.browser}${values.channel ? ` (${values.channel})` : ''} ${browser.version()}, ${hasMove ? 'has' : 'has no'} moveBefore`,
);

async function probe(name: 'react' | 'octane', code: string, native: boolean): Promise<string[]> {
  const out: string[] = [];
  const context = await browser.newContext({ viewport: { width: 700, height: 1260 } });
  if (!native) {
    await context.addInitScript(() => {
      for (const type of [Element, Document, DocumentFragment]) delete (type.prototype as any).moveBefore;
    });
  }
  await context.route(`${URL_}**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body: code });
    if (pathname === '/clip.mp4') return route.fulfill({ contentType: 'video/mp4', body: clip });
    return route.fulfill({ contentType: 'text/html', body: HTML });
  });

  let video = '';
  async function open(order: number[], rich = false) {
    const page = await context.newPage();
    page.on('pageerror', (error) => out.push(`  PAGE ERROR ${error.message}`));
    await page.goto(URL_);
    video = (await page.evaluate(
      ([first, full]) => {
        const w = window as any;
        w.rowHeight = 100;
        const kind = w.prepare(full, '/clip.mp4');
        w.mount(first);
        return kind;
      },
      [order, rich] as const,
    )) as string;
    await page.locator('.row').nth(LAST).waitFor();
    return page;
  }
  const settle = (page: Page, ms = 100) => page.waitForTimeout(ms);
  const field = (page: Page, row: number) => page.locator(`input[aria-label="Row ${row}"]`);
  const events = (page: Page) => js(page, (w) => w.takeLog().join(', ') as string);

  // 1. What a moved row loses. `short`: the part before the break is the smaller one; `long`: the larger.
  for (const [label, lead] of [
    ['short', LEAD],
    ['long', 4],
  ] as const) {
    const page = await open(turned(lead), true);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('iframe')].every((f) => f.contentDocument?.body?.firstChild),
    );
    if (!(await js(page, (w) => w.start() as Promise<boolean>))) video = 'nothing: this browser does not play it';
    await settle(page, 700);
    await js(page, (w) => w.watch());
    await js(page, (w) => w.reorder(w.screen));
    await settle(page, 600);
    const { moved, lost } = await js(page, (w) => w.lost());
    out.push(`  moved ${label}: rows ${moved.join(' ') || 'none'}; video from ${video}`);
    const same = new Map<string, string[]>();
    for (const [row, what] of Object.entries(lost as Record<string, string[]>)) {
      same.set(what.join(', '), [...(same.get(what.join(', ')) ?? []), row]);
    }
    for (const [what, at] of same) out.push(`    rows ${at.join(' ')} lost: ${what}`);
    if (!same.size) out.push('    nothing lost');
    if (!(await js(page, (w) => w.sorted()))) out.push('    FAULT: the order did not change');
    await page.close();
  }
  for (const [label, from, to] of [
    ['in a row before the break', '8', '8'],
    ['in a row after it', '3', '3'],
    ['across the break', '11', '0'],
  ] as const) {
    const page = await open(turned(LEAD), true);
    const was = await page.evaluate(([a, b]) => (window as any).select(a, b) as string, [from, to] as const);
    await js(page, (w) => w.reorder(w.screen));
    await settle(page);
    const now = await js(page, (w) => w.selected() as string);
    out.push(
      `  moved selection ${label}: ${was && now === was ? 'kept' : `lost (${JSON.stringify(was)} -> ${JSON.stringify(now)})`}`,
    );
    await page.close();
  }

  // 2. Tab. Without the reorder first, to show the fault.
  const tab = async (from: number | 'before' | 'after', key: 'Tab' | 'Shift+Tab', want: string, reorder = true) => {
    const page = await open(turned(LEAD));
    if (typeof from === 'number') {
      await field(page, from).click();
      await page.keyboard.type('ab');
    } else await page.locator(`#${from}`).focus();
    if (reorder) await js(page, (w) => w.reorderOnTab(w.screen));
    await js(page, (w) => w.takeLog());
    await page.keyboard.press(key);
    await settle(page);
    const at = await page.evaluate(
      () => document.activeElement?.closest<HTMLElement>('.row')?.dataset.row ?? document.activeElement?.id ?? '',
    );
    const text = typeof from === 'number' && (await field(page, from).inputValue()) !== 'ab' ? ' TEXT LOST' : '';
    const verdict = at === want ? 'ok' : reorder ? 'WRONG' : 'wrong, as today';
    out.push(
      `  tab ${from} ${key}${reorder ? '' : ' (no reorder)'}: to ${at || 'the page'} (want ${want}) ${verdict}${text}`,
    );
    out.push(`    ${await events(page)}`);
    await page.close();
  };
  await tab(7, 'Tab', '8', false);
  await tab(7, 'Tab', '8');
  await tab(8, 'Shift+Tab', '7');
  await tab(8, 'Tab', '9');
  await tab(3, 'Tab', '4');
  await tab(FIRST, 'Shift+Tab', 'before');
  await tab(FIRST, 'Tab', '1');
  await tab(LAST, 'Tab', 'after');
  await tab(LAST, 'Shift+Tab', '10');
  await tab('before', 'Tab', '0');
  await tab('after', 'Shift+Tab', '11');

  // 3. An open syllable: 하, which the next key can turn into 한.
  if (chromium) {
    for (const row of [8, 3]) {
      for (const how of ['by itself', 'on Tab', 'no reorder, Tab'] as const) {
        const page = await open(turned(LEAD));
        const client = await context.newCDPSession(page);
        await field(page, row).click();
        await client.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
        if (how === 'on Tab') await js(page, (w) => w.reorderOnTab(w.screen));
        await js(page, (w) => w.takeLog());
        if (how === 'by itself') {
          await js(page, (w) => w.reorder(w.screen));
          await settle(page);
          await client.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
        } else await page.keyboard.press('Tab');
        await settle(page);
        const at = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? 'nothing');
        out.push(`  ime ${row}, ${how}: text ${JSON.stringify(await field(page, row).inputValue())}, focus on ${at}`);
        out.push(`    ${await events(page)}`);
        await page.close();
      }
    }

    // 4. The accessibility tree.
    const page = await open(turned(LEAD));
    const client = await context.newCDPSession(page);
    const tree = async () => {
      const { nodes } = await client.send('Accessibility.getFullAXTree');
      const byId = new Map(nodes.map((node) => [node.nodeId, node]));
      const found: string[] = [];
      const walk = (id: string) => {
        const node = byId.get(id);
        if (node?.role?.value === 'textbox') found.push(String(node.name?.value).slice(4));
        node?.childIds?.forEach(walk);
      };
      walk(nodes[0]!.nodeId);
      return found.join(' ');
    };
    out.push(`  tree before: ${await tree()}`);
    await js(page, (w) => w.reorder(w.screen));
    await settle(page);
    out.push(`  tree after:  ${await tree()}`);
    await page.close();
  }

  // 5. The pointer.
  for (const row of [8, 3]) {
    const page = await open(turned(LEAD));
    const box = (await field(page, row).boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await js(page, (w) => w.reorder(w.screen));
    await settle(page);
    await page.mouse.up();
    await settle(page);
    const seen = await events(page);
    out.push(
      `  press ${row}, reorder while it is down: ${seen.includes(`click ${row}`) ? 'click kept' : 'CLICK LOST'}`,
    );
    out.push(`    ${seen}`);
    await page.close();
  }
  const page = await open(turned(LEAD));
  await field(page, 8).click();
  await page.evaluate((order) => {
    document.addEventListener('click', () => setTimeout(() => (window as any).reorder(order)), true);
  }, SORTED);
  await js(page, (w) => w.takeLog());
  await field(page, 2).click();
  await settle(page);
  out.push(`  press: focus goes from 8 to 2 by a click, reorder after it: ${await events(page)}`);
  await page.close();
  await context.close();
  return out;
}

try {
  const names = ['react', 'octane'] as const;
  const code = await Promise.all(names.map(bundle));
  const variants = names.flatMap((name, i) => [true, false].map((native) => ({ name, code: code[i]!, native })));
  const results = await Promise.all(
    variants.map(({ name, code, native }) =>
      probe(name, code, native).catch((error: Error) => [`  FAILED ${error.stack}`]),
    ),
  );
  for (const [i, { name, native }] of variants.entries()) {
    console.log(`\n${name}, ${native ? 'as the browser is' : 'without moveBefore'}`);
    console.log(results[i]!.join('\n'));
    if (results[i]!.some((line) => /FAILED|PAGE ERROR|FAULT/.test(line))) process.exitCode = 1;
  }
} finally {
  await browser.close();
}
