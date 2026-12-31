// Tab through a scrolled list when no row moves: the core focuses a control only between the two runs of
// rows, and `inert` hides one run for a moment when Tab enters or leaves the list.
//   node tests/e2e/list-order/probe-still.ts [--browser chromium|webkit|firefox]
// Every case runs on three pages: `today` (rows 8 to 11, then 0 to 7), `still` (the same with the proposal)
// and `sorted` (rows 0 to 11 with the browser's own Tab). `still` has to look like `sorted` to the page:
// the focus, all events, the selections, `:focus-visible` and the scroll position. Each difference is printed.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import * as playwright from 'playwright';

const { values } = parseArgs({ options: { browser: { type: 'string', default: 'chromium' } } });
const URL_ = 'http://list-still.test/';
const SORTED = Array.from({ length: 12 }, (_, i) => i);
const TURNED = [8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7];
const SCRIPT = stripTypeScriptTypes(readFileSync(join(import.meta.dirname, 'probe-still-page.ts'), 'utf8')).replace(
  /^export \{\};$/m,
  '',
);
const HTML = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 14px sans-serif }
  #list { position: relative; height: 1200px }
  .row { position: absolute; left: 0; right: 0; height: 100px }
  iframe { width: 300px; height: 40px }
  .flow { reading-flow: source-order }
</style><button id="before">before</button><p id="text">Text of the page</p><div id="root"></div>
<button id="after">after</button><script>${SCRIPT}</script>`;

type Page = playwright.Page;
type Mode = 'today' | 'still' | 'sorted' | 'flow' | 'no select()';
type Seen = Record<string, unknown>;
interface Case {
  name: string;
  /** What a row holds when it is not one text field. */
  kinds?: Record<number, string>;
  rest?: string;
  alone?: boolean;
  from: (page: Page) => Promise<unknown>;
  key: 'Tab' | 'Shift+Tab';
  /** After the key, before the page is read. */
  afterKey?: (page: Page) => Promise<unknown>;
}

const browser = await playwright[values.browser as 'chromium' | 'webkit' | 'firefox'].launch();
const chromium = values.browser === 'chromium';
const context = await browser.newContext({ viewport: { width: 700, height: 500 } });
await context.route(`${URL_}**`, (route) => route.fulfill({ contentType: 'text/html', body: HTML }));
const out: string[] = [`${values.browser} ${browser.version()}`];

async function open(mode: Mode, { kinds = {}, rest, alone = false }: Partial<Case> = {}): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    out.push(`PAGE ERROR ${error.message}`);
    process.exitCode = 1;
  });
  await page.goto(URL_);
  await page.evaluate(
    ([order, what, only, other, how]) => {
      const w = window as any;
      w.mount(order, what, only, other ?? undefined);
      if (how === 'still' || how === 'no select()') w.still({ select: how === 'still' });
      if (how === 'flow') {
        document.getElementById('list')!.className = 'flow';
        for (const el of document.querySelectorAll<HTMLElement>('.row'))
          el.style.setProperty('reading-order', el.dataset.row!);
      }
    },
    [mode === 'sorted' ? SORTED : TURNED, kinds, alone, rest ?? null, mode] as const,
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll('iframe')].every((f) => f.contentDocument?.querySelector('input')),
  );
  return page;
}
const settle = (page: Page) => page.waitForTimeout(80);
const seen = (page: Page) => page.evaluate(() => (window as any).seen() as Record<string, unknown>);
const row = (page: Page, label: string | number) =>
  page.locator(`[aria-label="${typeof label === 'number' ? `Row ${label}` : label}"]`);
const click = (label: string | number) => (page: Page) => row(page, label).click();
const edit = (label: number) => async (page: Page) => {
  await row(page, label).click();
  await page.keyboard.type('x');
};
const focus = (selector: string) => (page: Page) => page.locator(selector).focus();
const clickText = (of: number) => (page: Page) => page.locator(`[data-row="${of}"] p`).click();
const ime = (label: number) => async (page: Page) => {
  const client = await context.newCDPSession(page);
  await row(page, label).click();
  await client.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
};
/** The focus is on a control, and text somewhere else is selected. */
const selected = (label: string, text?: number) => async (page: Page) => {
  await page.locator(label).focus();
  await page.evaluate((of) => (window as any).selectText(of), text === undefined ? undefined : String(text));
};

const show = (value: unknown) => (value === '' ? 'none' : String(value));
async function press(mode: Mode, test: Case): Promise<Seen & { marks: number; left: number }> {
  const page = await open(mode, test);
  await test.from(page);
  await settle(page);
  await page.evaluate(() => (window as any).reset());
  await page.keyboard.press(test.key);
  await settle(page);
  await test.afterKey?.(page);
  const result = await seen(page);
  const [marks, left] = await page.evaluate(() => {
    const w = window as any;
    return [w.marks() as number, document.querySelectorAll('.row[inert]').length] as const;
  });
  await page.close();
  return { ...result, marks, left };
}

/** `still` against the browser's own Tab in a sorted list. */
async function compare(test: Case, modes: Mode[] = ['still']) {
  const [today, sorted, ...others] = await Promise.all(
    (['today', 'sorted', ...modes] as Mode[]).map((m) => press(m, test)),
  );
  const lines: string[] = [];
  for (const [i, mode] of modes.entries()) {
    const { marks, left, ...now } = others[i]!;
    const { marks: _, left: __, ...want } = sorted! as Seen & { marks: number; left: number };
    const off = Object.keys(want).filter((key) => !isDeepStrictEqual(now[key], want[key]));
    lines.push(
      `  ${test.name}${mode === 'still' ? '' : ` [${mode}]`}: ${off.length ? 'DIFFERS' : 'same'}; focus ${show(now.focus)}, today ${show(today!.focus)}; inert set and removed ${marks / 2} times${left ? `; ${left} ROWS LEFT INERT` : ''}`,
    );
    for (const key of off) lines.push(`      ${key}: ${show(now[key])}\n        the browser: ${show(want[key])}`);
  }
  out.push(...lines);
}

/** Runs the cases a few at a time: each one opens three or four pages. */
async function all(cases: (() => Promise<void>)[], atOnce = 3) {
  const queue = [...cases];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        await next().catch((error: Error) => {
          out.push(`  FAILED ${error.stack}`);
          process.exitCode = 1;
        });
      }
    }),
  );
}
/** Each part is printed when it has ended. */
const print = () => console.log(out.splice(0).join('\n'));
async function section(title: string, cases: (() => Promise<void>)[]) {
  out.push(`\n${title}`);
  await all(cases);
  print();
}

const TABS: Case[] = [
  { name: 'between the runs, 7 Tab', from: edit(7), key: 'Tab' },
  { name: 'between the runs, 8 Shift+Tab', from: edit(8), key: 'Shift+Tab' },
  { name: 'leaving, 11 Tab', from: edit(11), key: 'Tab' },
  { name: 'leaving, 0 Shift+Tab', from: edit(0), key: 'Shift+Tab' },
  { name: 'entering, before Tab', from: focus('#before'), key: 'Tab' },
  { name: 'entering, after Shift+Tab', from: focus('#after'), key: 'Shift+Tab' },
  { name: 'inside a run, 3 Shift+Tab', from: edit(3), key: 'Shift+Tab' },
  { name: 'inside a run, 9 Tab', from: edit(9), key: 'Tab' },
  { name: 'inside a run, 3 Tab', from: edit(3), key: 'Tab' },
  { name: 'inside a run, 9 Shift+Tab', from: edit(9), key: 'Shift+Tab' },
  { name: 'several controls, 7 a Tab', kinds: { 7: 'two' }, from: click('Row 7 a'), key: 'Tab' },
  { name: 'several controls, 7 b Tab', kinds: { 7: 'two', 8: 'two' }, from: click('Row 7 b'), key: 'Tab' },
  {
    name: 'rows 5 to 7 without a control, 4 Tab',
    kinds: { 5: 'none', 6: 'none', 7: 'none' },
    from: edit(4),
    key: 'Tab',
  },
  { name: 'a click on the text of row 7, Tab', from: clickText(7), key: 'Tab' },
  { name: 'a click on the text of row 11, Tab', from: clickText(11), key: 'Tab' },
  { name: 'nothing focused yet, Tab', alone: true, from: async () => {}, key: 'Tab' },
];
await section(
  'Tab',
  TABS.map((test) => () => compare(test)),
);

await section(
  'The control between the runs (7 Tab, row 8)',
  ['field', 'area', 'number', 'editable', 'button', 'link', 'radio', 'scroller', 'summary'].map(
    (kind) => () =>
      compare(
        { name: kind, kinds: { 8: kind }, from: click(7), key: 'Tab' },
        kind === 'field' || kind === 'number' ? ['still', 'no select()'] : ['still'],
      ),
  ),
);
await section('Rows of buttons and links, focus by a click', [
  () => compare({ name: 'buttons, 7 Tab', rest: 'button', from: click(7), key: 'Tab' }),
  () => compare({ name: 'links, 7 Tab', rest: 'link', from: focus('[aria-label="Row 7"]'), key: 'Tab' }),
  () => compare({ name: 'fields, then a button, 7 Tab', kinds: { 8: 'button' }, from: click(7), key: 'Tab' }),
]);

await section(
  'A frame or shadow root as the next stop',
  ['iframe', 'open', 'closed'].flatMap((kind) => [
    () => compare({ name: `${kind}, between, 7 Tab`, kinds: { 8: kind }, from: click(7), key: 'Tab' }),
    () => compare({ name: `${kind}, between, 8 Shift+Tab`, kinds: { 7: kind }, from: click(8), key: 'Shift+Tab' }),
    () => compare({ name: `${kind}, entering, before Tab`, kinds: { 0: kind }, from: focus('#before'), key: 'Tab' }),
    () =>
      compare({
        name: `${kind}, entering, after Shift+Tab`,
        kinds: { 11: kind },
        from: focus('#after'),
        key: 'Shift+Tab',
      }),
  ]),
);

await section('A selection or an open syllable somewhere else', [
  () => compare({ name: 'text of the page, before Tab', from: selected('#before'), key: 'Tab' }),
  () => compare({ name: 'text in the hidden run, before Tab', from: selected('#before', 9), key: 'Tab' }),
  () => compare({ name: 'text in the shown run, before Tab', from: selected('#before', 3), key: 'Tab' }),
  () => compare({ name: 'text in the hidden run, after Shift+Tab', from: selected('#after', 3), key: 'Shift+Tab' }),
  ...(chromium
    ? [
        () => compare({ name: 'open syllable, 11 Tab', from: ime(11), key: 'Tab' }),
        () => compare({ name: 'open syllable, 0 Shift+Tab', from: ime(0), key: 'Shift+Tab' }),
        () => compare({ name: 'open syllable, 7 Tab (the core does nothing)', from: ime(7), key: 'Tab' }),
      ]
    : []),
]);

/** The mouse goes to row `of`; `down` also presses there without taking the focus. */
const pointer = (from: string, of: number, down: boolean) => async (page: Page) => {
  // Everything is in view: a scroll would take the row away from the mouse.
  await page.setViewportSize({ width: 700, height: 1400 });
  await page.locator(from).focus();
  await page.evaluate(() => {
    document.getElementById('list')!.addEventListener('mousedown', (e) => e.preventDefault());
  });
  const box = (await row(page, of).boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  if (down) await page.mouse.down();
};
const release = async (page: Page) => {
  await page.mouse.up();
  await settle(page);
};
/** `owner` has the focus and names row `of` as its active descendant. */
const descendant = (owner: string, of: number) => (page: Page) =>
  page.evaluate(
    ([selector, id]) => {
      const el = document.querySelector<HTMLElement>(selector)!;
      if (selector === '#list') el.tabIndex = 0;
      document.querySelector(`[data-row="${id}"]`)!.id = 'active';
      el.setAttribute('aria-activedescendant', 'active');
      el.focus();
    },
    [owner, of] as const,
  );
const HIGH = { 9: 'button' };
await section('A pointer or an active descendant in the hidden run', [
  () =>
    compare({
      name: 'pressed row 9, before Tab',
      kinds: HIGH,
      from: pointer('#before', 9, true),
      key: 'Tab',
      afterKey: release,
    }),
  () => compare({ name: 'hovered row 9, before Tab', kinds: HIGH, from: pointer('#before', 9, false), key: 'Tab' }),
  () =>
    compare({
      name: 'pressed row 7, after Shift+Tab',
      from: pointer('#after', 7, true),
      key: 'Shift+Tab',
      afterKey: release,
    }),
  () => compare({ name: 'active descendant row 9, before Tab', from: descendant('#before', 9), key: 'Tab' }),
  () =>
    compare({ name: 'active descendant row 9, the list has the focus, Tab', from: descendant('#list', 9), key: 'Tab' }),
  () =>
    compare({
      name: 'active descendant row 3, the list has the focus, Shift+Tab',
      from: descendant('#list', 3),
      key: 'Shift+Tab',
    }),
]);

// `inert` has to be gone in every end. The rows are held here, also when the page removed them.
async function gone(
  name: string,
  prepare: (page: Page) => Promise<unknown>,
  { alone = false, back = false, own = 0 } = {},
) {
  const [now, want] = await Promise.all((['still', 'sorted'] as const).map((mode) => end(mode, prepare, alone, back)));
  if (now!.left !== own) process.exitCode = 1;
  const rows = now!.left === own ? (own ? `only the app's own ${own} left` : 'gone') : `${now!.left} ROWS LEFT INERT`;
  const same = now!.focus === want!.focus && now!.events === want!.events;
  out.push(`  ${name}: ${rows}; ${same ? 'same' : 'DIFFERS'}; focus ${now!.focus}; ${now!.events}`);
  if (!same) out.push(`      the browser: focus ${want!.focus}; ${want!.events}`);
}
async function end(mode: Mode, prepare: (page: Page) => Promise<unknown>, alone: boolean, back: boolean) {
  const page = await open(mode, { alone });
  await page.evaluate(() => {
    const slots = [...document.querySelectorAll('.row')];
    (window as any).markedNow = () => slots.filter((el) => el.hasAttribute('inert')).length;
  });
  await row(page, back ? 0 : 11).click();
  await prepare(page);
  await page.evaluate(() => (window as any).reset());
  await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  await settle(page);
  const left = await page.evaluate(() => (window as any).markedNow() as number);
  const { focus, events } = await seen(page);
  await page.close();
  return { left, focus: show(focus), events: show(events) };
}
await section('Is `inert` gone? (11 Tab)', [
  () => gone('nothing else in the page to focus', async () => {}, { alone: true }),
  () => gone('the same with Shift+Tab', async () => {}, { alone: true, back: true }),
  () =>
    gone(
      'a row the app made inert itself',
      (page) => page.evaluate(() => document.querySelector('[data-row="2"]')!.setAttribute('inert', '')),
      { own: 1 },
    ),
  () =>
    gone(
      'the app prevents the default after us, Shift+Tab',
      (page) => page.evaluate(() => window.addEventListener('keydown', (e) => e.preventDefault())),
      { back: true },
    ),
  () =>
    gone('a new window takes the focus, on the keydown', (page) =>
      page.evaluate(() => window.addEventListener('keydown', (e) => e.key === 'Tab' && window.open('about:blank'))),
    ),
  () =>
    gone('the app prevents the default before us', (page) =>
      page.evaluate(() => document.getElementById('list')!.addEventListener('keydown', (e) => e.preventDefault())),
    ),
  () =>
    gone('the app prevents the default after us', (page) =>
      page.evaluate(() => window.addEventListener('keydown', (e) => e.preventDefault())),
    ),
  () =>
    gone('the page removes the list after us, on the keydown', (page) =>
      page.evaluate(() => window.addEventListener('keydown', () => document.getElementById('list')!.remove())),
    ),
  () =>
    gone('the page removes the list when the focus arrives', (page) =>
      page.evaluate(() =>
        document.getElementById('after')!.addEventListener('focus', () => document.getElementById('list')?.remove()),
      ),
    ),
  () =>
    gone('the page removes the focused row, on the keydown', (page) =>
      page.evaluate(() =>
        window.addEventListener('keydown', () => document.querySelector('[data-row="11"]')!.remove()),
      ),
    ),
]);

/** A held key: 13 keydowns, all but the first with `repeat`. `burst` does not wait between them. */
async function held(mode: Mode, back: boolean, burst: boolean, rest?: string): Promise<string> {
  const page = await open(mode, { rest });
  await page.locator(back ? '#after' : '#before').focus();
  await page.evaluate(() => {
    const w = window as any;
    w.path = [];
    document.addEventListener('focusin', () => w.path.push(w.where()), true);
  });
  if (back) await page.keyboard.down('Shift');
  const downs = [];
  for (let i = 0; i < 13; i++) {
    const down = page.keyboard.down('Tab');
    if (burst) downs.push(down);
    else await down;
  }
  await Promise.all(downs);
  await page.keyboard.up('Tab');
  if (back) await page.keyboard.up('Shift');
  await settle(page);
  const [path, left] = await page.evaluate(
    () => [(window as any).path.join(', ') as string, document.querySelectorAll('.row[inert]').length] as const,
  );
  await page.close();
  return left ? `${path}; ${left} ROWS LEFT INERT` : path;
}
await section(
  'A held key, 13 times',
  [false, true].flatMap((back) =>
    [false, true].map((burst) => async () => {
      const [still, sorted] = await Promise.all([held('still', back, burst), held('sorted', back, burst)]);
      out.push(
        `  ${back ? 'Shift+Tab' : 'Tab'}${burst ? ', without waiting' : ''}: ${still === sorted ? 'same' : 'DIFFERS'}; ${still}`,
      );
      if (still !== sorted) out.push(`      the browser: ${sorted}`);
    }),
  ),
);

// The browser itself in the order of the rows, with CSS.
if (await (await open('today')).evaluate(() => CSS.supports('reading-flow', 'source-order'))) {
  await section(
    'CSS `reading-flow: source-order`, absolutely placed rows',
    TABS.map((test) => () => compare(test, ['flow'])),
  );
  for (const mode of ['today', 'still', 'flow', 'sorted'] as const) {
    const page = await open(mode);
    const { nodes } = await (await context.newCDPSession(page)).send('Accessibility.getFullAXTree');
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    const names: string[] = [];
    const walk = (id: string) => {
      const node = byId.get(id);
      if (node?.role?.value === 'textbox') names.push(String(node.name?.value).slice(4));
      node?.childIds?.forEach(walk);
    };
    walk(nodes[0]!.nodeId);
    out.push(`  accessibility tree, ${mode}: ${names.join(' ')}`);
  }
} else out.push('\nCSS `reading-flow`: this browser does not have it');

print();
// WebKit can hang here after everything is measured.
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 3000))]);
process.exit();
