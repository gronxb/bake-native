// Tab in an open Modal and in a scrolled List without a renderer, in Chromium: where it goes on when the control that
// had the focus is gone, and which listeners stay behind. A `<dialog>` with the same HTML has the answer.
// Run: pnpm exec vitest run tests/e2e/layers-web/tab-core.test.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, test } from 'vitest';
import { build } from 'vite';

const core = join(import.meta.dirname, '../../../packages/core/src').replaceAll('\\', '/');
const ENTRY = `
export { keepTabOrder } from '${core}/web-tab-order.js';
export { syncOverlay } from '${core}/web-overlay.js';
`;

/** Runs in the page. `T` opens and closes what a test needs, and counts the keydown listeners. */
const SETUP = `(() => {
  const live = new Set(), ids = new WeakMap();
  let last = 0, removed = 0, ends = [];
  const id = (x) => (ids.has(x) || ids.set(x, ++last), ids.get(x));
  for (const name of ['addEventListener', 'removeEventListener']) {
    const real = EventTarget.prototype[name];
    EventTarget.prototype[name] = function (type, fn, options) {
      if (type === 'keydown') {
        const key = [id(this ?? window), id(fn), (options?.capture ?? options) === true].join();
        if (name === 'addEventListener') live.add(key), options?.signal?.addEventListener('abort', () => live.delete(key));
        else removed++, live.delete(key);
      }
      return real.call(this ?? window, type, fn, options);
    };
  }
  const close = () => { for (const end of ends.splice(0).reverse()) end(); };
  globalThis.T = {
    live: () => live.size,
    removed: () => removed,
    close,
    at: () => document.activeElement.id || document.activeElement.localName,
    /** What a handler does to the control that has the focus. */
    act: { nothing() {}, remove: (el) => el.remove(), blur: (el) => el.blur(), hide: (el) => (el.style.display = 'none'), disable: (el) => (el.disabled = true) },
    open(kind, html, from) {
      close();
      document.body.innerHTML = '<div data-bake-root></div>';
      const el = document.createElement(kind === 'dialog' ? 'dialog' : 'div');
      if (kind === 'modal') Object.assign(el, { className: 'bake-modal', tabIndex: -1 });
      el.innerHTML = html;
      document.body.firstChild.append(el);
      if (kind === 'dialog') { el.showModal(); ends.push(() => el.close()); }
      else for (const list of el.querySelectorAll('[data-bake-virtual]')) ends.push(core.keepTabOrder(list));
      if (kind === 'modal') {
        core.syncOverlay(el, { level: 0, trapFocus: true, passThrough: false });
        ends.push(() => core.syncOverlay(el, null));
      }
      document.getElementById(from).focus();
    },
    /** An Overlay above the Modal, before it in the document. */
    above(html) {
      const el = Object.assign(document.createElement('div'), { id: 'above', className: 'bake-modal', tabIndex: -1, innerHTML: html });
      document.body.firstChild.prepend(el);
      core.syncOverlay(el, { level: 1, trapFocus: false, passThrough: true });
      ends.push(() => core.syncOverlay(el, null));
    },
    keep(list) { ends.push(core.keepTabOrder(list)); },
    /** Counts the calls of a method until counted tells how many. */
    count(owner, name) {
      const real = owner[name];
      let n = 0;
      owner[name] = function (...args) { n++; return real.apply(this, args); };
      this.counted = () => ((owner[name] = real), n);
    },
    // Gives the next Tab on the target to a handler, once.
    once(target, run, capture = false) {
      const fn = (e) => { if (e.key === 'Tab') { target.removeEventListener('keydown', fn, capture); run(e); } };
      target.addEventListener('keydown', fn, capture);
    },
  };
})()`;

const button = (id: string, rank = 0) => `<button id="${id}"${rank ? ` tabindex="${rank}"` : ''}>${id}</button>`;
/** A List of `n` rows after a scroll: the rows from `cut` on are first in the document. */
const list = (n: number, cut: number) => {
  const slot = (i: number) => `<div data-bake-slot style="position:absolute;top:${i * 30}px">${button(`r${i}`)}</div>`;
  const slots = Array.from({ length: n }, (_, i) => slot(i));
  const inOrder = [...slots.slice(cut), ...slots.slice(0, cut)].join('');
  return `<div data-bake-virtual style="position:relative;height:${n * 30}px">${inOrder}</div>`;
};

let browser: Browser;
let page: Page;
const errors: string[] = [];

beforeAll(async () => {
  const id = join(import.meta.dirname, 'tab-core-entry.js').replaceAll('\\', '/');
  const result = await build({
    configFile: false,
    root: import.meta.dirname,
    logLevel: 'error',
    plugins: [
      {
        name: 'entry',
        enforce: 'pre',
        resolveId: (source) => (source.replaceAll('\\', '/') === id ? id : null),
        load: (path) => (path === id ? ENTRY : null),
      },
    ],
    build: { write: false, minify: false, lib: { entry: id, formats: ['iife'], name: 'core' } },
  });
  const [output] = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addScriptTag({ content: SETUP });
  await page.addScriptTag({ content: output.output.find((x) => x.type === 'chunk')!.code! });
}, 60_000);

afterAll(() => browser?.close());
// A listener that throws leaves Tab to the browser, which often goes to the same place.
afterEach(() => assert.deepEqual(errors.splice(0), []));

type Kind = 'modal' | 'dialog' | 'page';
const open = (kind: Kind, html: string, from: string) =>
  page.evaluate(([k, h, f]) => (globalThis as any).T.open(k, h, f), [kind, html, from] as const);
/** Runs `code` in the page. `el` is the control that has the focus. */
const run = (code: string) => page.evaluate(`(() => { const el = document.activeElement; return (${code}); })()`);
async function press(key: string) {
  await page.keyboard.press(key);
  return run('T.at()');
}
const act = (name: string) => run(`T.once(document, () => T.act['${name}'](el))`);

/** A box that Tab stops at, with a control as its first child, as a row with a button in it. */
const BOX = `${button('a')}<div id="g" tabindex="0">${button('x')}row</div>${button('b')}`;
const WHERE: [name: string, html: string, from: string, act: string, key: string, want: string][] = [
  ...['remove', 'disable', 'hide', 'blur'].map((x): [string, string, string, string, string, string] => [
    'in a box',
    BOX,
    'x',
    x,
    'Tab',
    'b',
  ]),
  ...['remove', 'disable', 'hide', 'blur'].map((x): [string, string, string, string, string, string] => [
    'in a box',
    BOX,
    'x',
    x,
    'Shift+Tab',
    'g',
  ]),
  ...['remove', 'disable', 'hide'].map((x): [string, string, string, string, string, string] => [
    'before a tabIndex of 2',
    button('a') + button('b') + button('c') + button('d', 2),
    'b',
    x,
    'Tab',
    'c',
  ]),
  [
    'alone in a box',
    `${button('a')}<div id="g" tabindex="0">${button('x')}</div>${button('b')}`,
    'x',
    'remove',
    'Shift+Tab',
    'a',
  ],
  [
    'alone in a box',
    `${button('a')}<div id="g" tabindex="0">${button('x')}</div>${button('b')}`,
    'x',
    'remove',
    'Tab',
    'b',
  ],
  ['with a tabIndex of 2', button('a') + button('b', 2) + button('c'), 'b', 'nothing', 'Tab', 'a'],
];

describe('the focus goes on from where the control was', () => {
  test.each(WHERE)('%s', async (_, html, from, name, key, want) => {
    for (const kind of ['dialog', 'modal'] as const) {
      await open(kind, html, from);
      await act(name);
      assert.equal(await press(key), want, `${kind}: ${name}, ${key}`);
    }
  });

  const ranks = [
    [0, 0, 0, 2, 0],
    [0, 2, 0, 0, 0],
    [2, 0, 0, 0, 1],
    [0, 2, 0, 2, 0],
    [3, 0, 2, 0, 1],
    [0, 2, 1, 2, 0],
  ];
  const shapes: Record<string, (control: string, i: number) => string> = {
    'side by side': (control) => control,
    'each control in a box': (control) => `<p>${control}</p>`,
    'each control after a text in a box': (control) => `<p>text${control}</p>`,
    'every other control in a box': (control, i) => (i % 2 ? control : `<p>${control}</p>`),
  };
  for (const [name, shape] of Object.entries(shapes))
    test(`with several positive tabIndex, ${name}`, async () => {
      const wrong: string[] = [];
      for (const rank of ranks)
        for (const name of ['nothing', 'remove', 'disable', 'hide', 'blur'])
          for (const key of ['Tab', 'Shift+Tab'])
            for (const from of 'abcde') {
              const html = [...'abcde'].map((id, i) => shape(button(id, rank[i]), i));
              const at: unknown[] = [];
              for (const kind of ['dialog', 'modal'] as const) {
                await open(kind, html.join(''), from);
                await act(name);
                at.push(await press(key));
              }
              // At its end a `<dialog>` gives the focus to the browser, and a Modal goes round.
              if (at[0] !== 'body' && at[0] !== at[1]) wrong.push(`${rank} ${name} ${key} ${from}: ${at}`);
            }
      assert.deepEqual(wrong, []);
    });
});

/** What a handler does around the control `el`. `p()` makes a new box. */
const AROUND: Record<string, string> = {
  'a box before it': 'el.before(p())',
  'a text before it': "el.before('error')",
  'two boxes before it': 'el.before(p(), p())',
  'a control before it': "el.before(Object.assign(document.createElement('button'), { id: 'new' }))",
  'a box after it': 'el.after(p())',
  'a box on each side': '(el.before(p()), el.after(p()))',
  'a box before it, which is taken away again': '((box) => (el.before(box), box.remove()))(p())',
  'a box before it, then it is removed': '(el.before(p()), el.remove())',
  'a control before it, then it is removed':
    "(el.before(Object.assign(document.createElement('button'), { id: 'new' })), el.remove())",
  'a box before it, then it is the last one': '(el.before(p()), el.parentElement.append(el))',
  'a text before it, then it is the first one': "(el.before('error'), el.parentElement.prepend(el))",
  'texts around it, then it is removed and the texts are one':
    "((box) => (el.before('one'), el.after('two'), el.remove(), box.normalize()))(el.parentElement)",
  'a text in its place, and the texts are one':
    "((box) => (el.before('one'), el.replaceWith('saved'), box.normalize()))(el.parentElement)",
  'texts around it, then it is removed, and the texts are one that changes':
    "((text, box) => (el.before(text), el.after('two'), el.remove(), box.normalize(), (text.data = 'new')))(new Text('one'), el.parentElement)",
  'a text in its place': "el.replaceWith('saved')",
  'a text in its place, before a control':
    "el.replaceWith('saved', Object.assign(document.createElement('button'), { id: 'new', tabIndex: 2 }))",
  'a box in its place': 'el.replaceWith(p())',
  'a box around it': '((box) => (el.before(box), box.append(el)))(p())',
  'the one before it is removed': 'el.previousElementSibling?.remove()',
  'other content in it': "(el.textContent = 'new')",
  'other content in it, and takes its tabIndex': "((el.textContent = 'new'), el.removeAttribute('tabindex'))",
  'no content in it': "(el.textContent = '')",
};
test.each(Object.entries(AROUND))('a handler takes the focus away and puts %s', async (_, code) => {
  const wrong: string[] = [];
  for (const ranks of [
    [0, 0, 0],
    [0, 2, 0],
    [2, 0, 0],
    [0, 0, 2],
    [0, 2, 2],
    [0, 2, 1],
  ])
    for (const after of ['nothing', 'blur', 'disable', 'hide'])
      for (const key of ['Tab', 'Shift+Tab'])
        for (const from of ['a', 'x']) {
          // Chromium goes back to the control itself when its content is new. A Modal goes on to the one before it.
          if (code.includes("textContent = 'new'") && after === 'blur' && key === 'Shift+Tab') continue;
          const at: unknown[] = [];
          for (const kind of ['dialog', 'modal'] as const) {
            await open(kind, ['a', 'x', 'b'].map((id, i) => button(id, ranks[i])).join(''), from);
            const acts = [`T.act['${after}'](el)`, code];
            await run(`T.once(document, () => { const p = () => document.createElement('p'); ${acts.join(';')} })`);
            at.push(await press(key));
          }
          // At its end a `<dialog>` gives the focus to the browser, and a Modal goes round.
          if (at[0] !== 'body' && at[0] !== at[1]) wrong.push(`${ranks} ${after} ${key} ${from}: ${at}`);
        }
  assert.deepEqual(wrong, []);
});

test.each([
  ['Tab', 'b'],
  ['Shift+Tab', 'a'],
])('%s goes on from a <textarea> that got its first content while the user typed, after blur()', async (key, want) => {
  // A `<dialog>` loses the place here: Tab starts from its first control, and Shift+Tab from its last.
  await open('modal', button('a') + '<textarea id="x"></textarea>' + button('b'), 'x');
  await run('(el.oninput = () => (el.defaultValue = el.value))');
  await page.keyboard.type('new');
  await act('blur');
  assert.equal(await press(key), want);
});

test.each([
  ['disables', '<input id="x">', 'el.disabled = true'],
  ['removes', '<select id="x"><option>1</select>', 'el.remove()'],
])('a handler gives the focus away, %s the control and prevents the Tab', async (_, x, code) => {
  for (const kind of ['dialog', 'modal'] as const)
    for (const key of ['Tab', 'Shift+Tab']) {
      await open(kind, button('a') + x + button('b') + button('c') + button('d'), 'x');
      await run(`T.once(el, (e) => { e.preventDefault(); document.getElementById('c').focus(); ${code}; })`);
      assert.equal(await press(key), 'c', `${kind}, ${key}`);
    }
});

test('a Tab from a control that is still there compares no places', async () => {
  await open('modal', button('a') + button('b', 2) + button('c'), 'b');
  await run('T.count(Range.prototype, "comparePoint")');
  assert.equal(await press('Tab'), 'a');
  assert.equal(await press('Tab'), 'c');
  assert.equal(await run('T.counted()'), 0);
});

describe('a Modal and an Overlay above it', () => {
  const both = async () => {
    await open('modal', button('a') + button('b'), 'a');
    await run(`T.above('${button('x') + button('y')}')`);
  };

  test.each([
    ['b', 'Tab', 'x'],
    ['x', 'Shift+Tab', 'b'],
    ['y', 'Tab', 'a'],
    ['a', 'Shift+Tab', 'y'],
  ])('%s loses the focus, %s', async (from, key, want) => {
    await both();
    await run(`document.getElementById('${from}').focus()`);
    await act('blur');
    assert.equal(await press(key), want);
  });

  test('Tab from the Overlay itself goes to its first control', async () => {
    await both();
    await run("document.getElementById('above').focus()");
    assert.equal(await press('Tab'), 'x');
  });
});

describe('a scrolled List', () => {
  test('a control that is all there is in its slot goes, and Tab finds the next row', async () => {
    await open('modal', list(4, 2) + button('b'), 'r0');
    await act('remove');
    assert.equal(await press('Tab'), 'r1');
  });

  test('the last control of a List in a row goes, and Tab finds the next row', async () => {
    const inner = list(2, 0).replaceAll('"r', '"i');
    await open('modal', list(4, 2).replace(button('r1'), inner) + button('b'), 'i1');
    await act('remove');
    assert.equal(await press('Tab'), 'r2');
  });

  test('before a scroll, Tab goes to the next row', async () => {
    await open('page', list(4, 0), 'r1');
    assert.equal(await press('Tab'), 'r2');
  });

  test('in a shadow root, Shift+Tab from behind the List goes to its last row', async () => {
    await open('page', '<div id="host"></div>' + button('b'), 'b');
    await run(`(() => {
      const root = document.getElementById('host').attachShadow({ mode: 'open' });
      root.innerHTML = ${JSON.stringify(list(10, 6))};
      T.keep(root.firstChild);
    })()`);
    await press('Shift+Tab');
    assert.equal(await run('el.shadowRoot.activeElement.id'), 'r9');
  });

  test('without a Modal, Tab goes on from a row that has gone', async () => {
    await open('page', list(10, 6), 'r6');
    await act('remove');
    assert.equal(await press('Tab'), 'r7');
  });

  test('a handler that stops Tab on its way down leaves the last row before what follows the List', async () => {
    await open('page', list(10, 6) + button('b'), 'r9');
    await run('T.once(document, (e) => e.stopPropagation(), true)');
    assert.equal(await press('Tab'), 'b');
  });

  // A List counts on the browser between its rows, so a stopped Tab needs nobody there, however deep the List is.
  test.each([1, 30])('Tab from row to row takes two listeners, in %i boxes', async (depth) => {
    await open('page', '<div>'.repeat(depth) + list(10, 6) + '</div>'.repeat(depth), 'r1');
    const before = (await run('T.removed()')) as number;
    assert.equal(await press('Tab'), 'r2');
    assert.equal(await run('T.removed()'), before + 2);
  });

  test.each([
    ['Tab', 'b', 'c'],
    ['Shift+Tab', 'a', 'z'],
  ])('%s away from a List takes two listeners', async (key, from, want) => {
    await open('page', button('z') + button('a') + list(10, 6) + button('b') + button('c'), from);
    const before = (await run('T.removed()')) as number;
    assert.equal(await press(key), want);
    assert.equal(await run('T.removed()'), before + 2);
  });

  test('Tab takes two listeners where the rows after the turn have no control', async () => {
    await open('page', list(10, 6) + button('b'), 'r5');
    await run("['r6', 'r7', 'r8', 'r9'].forEach((id) => document.getElementById(id).remove())");
    const before = (await run('T.removed()')) as number;
    assert.equal(await press('Tab'), 'b');
    assert.equal(await run('T.removed()'), before + 2);
  });

  // A limit: nobody hears the end of a Tab that had nothing to do in the List when it came. The rows lead to
  // r6, r0 and b.
  test.each([
    ['the row before the turn', 'r5', 'b'],
    ['the control before the List', 'a', 'r6'],
    ['the last row', 'r9', 'r0'],
  ])('a handler focuses %s and stops Tab: the browser follows the document', async (_, to, want) => {
    await open('modal', button('a') + list(10, 6) + button('b'), 'r1');
    await run(`T.once(document, (e) => { document.getElementById('${to}').focus(); e.stopPropagation(); })`);
    assert.equal(await press('Tab'), want);
  });

  test.each(['modal', 'page'] as const)(
    'a handler that focuses a control and cancels Tab keeps it there: %s',
    async (kind) => {
      for (const to of ['a', 'r5', 'r6', 'r9', 'b'])
        for (const stop of ['', 'e.stopPropagation()']) {
          await open(kind, button('a') + list(10, 6) + button('b'), 'r1');
          await run(
            `T.once(document, (e) => { document.getElementById('${to}').focus(); e.preventDefault(); ${stop} })`,
          );
          assert.equal(await press('Tab'), to, `${to} ${stop}`);
        }
    },
  );

  test('a handler on the document cancels Tab', async () => {
    await open('modal', button('a') + list(10, 6) + button('b'), 'r5');
    await run('T.once(document, (e) => e.preventDefault())');
    assert.equal(await press('Tab'), 'r5');
  });
});

test.each([
  ['a control', button('a') + button('b'), 'b'],
  ['a control after a List', button('a') + list(4, 2) + button('b'), 'b'],
  ['the last row of a scrolled List', button('a') + list(4, 2), 'r3'],
])('%s at the end of the Modal stops Tab and leaves it to the browser', async (_, html, from) => {
  await open('modal', html, from);
  await run('T.once(el, (e) => e.stopPropagation())');
  assert.equal(await press('Tab'), 'body');
});

describe('no listener stays behind', () => {
  const modal = () => open('modal', button('a') + list(4, 2) + button('b'), 'a');
  const end = 'e.stopImmediatePropagation()';
  const tab = "new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })";
  /** What a page without a Modal and a List has. */
  const none = async () => (await run('(T.close(), T.live())')) as number;

  test('a key after many Tabs takes nothing away', async () => {
    await modal();
    for (let i = 0; i < 30; i++) await press('Tab');
    const before = await run('T.removed()');
    await press('x');
    assert.equal(await run('T.removed()'), before);
  });

  test.each([
    ['the Modal closes after a Tab that a handler has ended', `T.once(document, (e) => ${end})`],
    ['a handler closes the Modal and ends Tab', `T.once(document, (e) => { T.close(); ${end}; })`],
    [
      'the Modal closes after a Tab in a Tab, both ended',
      `T.once(document, (e) => { T.once(document, (e) => ${end}); el.dispatchEvent(${tab}); ${end}; })`,
    ],
  ])('%s', async (_, code) => {
    const before = await none();
    await modal();
    await run(code);
    await page.keyboard.press('Tab');
    assert.equal(await none(), before);
  });

  test('the same Tab is sent twice, and a handler ends it both times', async () => {
    await modal();
    const before = await run('T.live()');
    await run(`(() => {
      const tab = ${tab};
      const fn = (e) => ${end};
      document.addEventListener('keydown', fn);
      el.dispatchEvent(tab);
      el.dispatchEvent(tab);
      document.removeEventListener('keydown', fn);
    })()`);
    await press('x');
    assert.equal(await run('T.live()'), before);
  });
});
