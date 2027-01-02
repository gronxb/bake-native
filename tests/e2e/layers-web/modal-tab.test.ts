// Tab in an open Modal when a handler of the app takes the focused field away, or stops the event, in Chromium.
// A `<dialog>` with the same fields has the answer: Tab goes on from where the field was.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run layers-web/modal-tab.test.ts
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { type Apps, type Renderer, renderers, serveApps } from './support.ts';

const IDS = ['a', 'b', 'c', 'd', 'e'];
// `act` is what the handler of the focused field does with the first Tab. `b` is a button: in Chromium a text field that
// is disabled keeps the focus, and then loses it to the page.
const app = (renderer: Renderer) => {
  const react = renderer === 'react';
  const when = (test: string, yes: string) => (react ? `{${test} ? ${yes} : null}` : `@if (${test}) {${yes}}`);
  const field = (id: string) =>
    when(
      `gone !== '${id} field' && gone !== '${id} box'`,
      id === 'b'
        ? `<Pressable nativeID="b" disabled={off} onKeyDown={(e) => heard('b', e)}><Text>{'b'}</Text></Pressable>`
        : `<TextInput nativeID="${id}" accessibilityLabel="${id}" onKeyDown={(e) => heard('${id}', e)} onBlur={() => left('${id}')} style={hidden === '${id}' ? { display: 'none' } : {}} />`,
    );
  const box = (id: string) =>
    when(
      `gone !== '${id} box'`,
      `<View>${when(`error === '${id}'`, `<Text>{'error'}</Text>`)}${field(id)}${when(`gone === '${id} field'`, `<Text>{'saved'}</Text>`)}</View>`,
    );
  const rows = `<List data={rows} itemHeight={40} keyExtractor={(row) => 'r' + row} style={{ height: 200 }}
        renderItem={({ item }) => <TextInput nativeID={'r' + item} accessibilityLabel={'r' + item} style={{ height: 30 }} />} />`;
  const body = `<View>
    <Modal visible={show === 'fields'} transparent={true}>${IDS.map(box).join('\n')}</Modal>
    <Modal visible={show === 'group'} transparent={true}>
      <TextInput nativeID="g0" accessibilityLabel="g0" />
      <View nativeID="g" tabIndex={0}><TextInput nativeID="g1" accessibilityLabel="g1" /></View>
      <TextInput nativeID="g2" accessibilityLabel="g2" />
    </Modal>
    <Modal visible={show === 'notes'} transparent={true}>
      <TextInput nativeID="n0" accessibilityLabel="n0" />
      <TextInput nativeID="n1" accessibilityLabel="n1" multiline={true} value={note} onChangeText={setNote} onKeyDown={(e) => heard('n1', e)} />
      <TextInput nativeID="n2" accessibilityLabel="n2" />
    </Modal>
    <Modal visible={show === 'list'} transparent={true} onKeyDown={(e) => { if (globalThis.stop) e.stopPropagation(); }}>${rows}</Modal>
    <Modal visible={show === 'around'} transparent={true} onKeyDown={(e) => { if (globalThis.stop) e.stopPropagation(); }}>
      <TextInput nativeID="before" accessibilityLabel="before" />
      ${rows}
      <TextInput nativeID="after" accessibilityLabel="after" />
    </Modal>
    ${when("show === 'page'", rows)}
    <Overlay visible={over}><View style={{ position: 'absolute', top: 400 }}><Text>over</Text></View></Overlay>
  </View>`;
  const state = `const [show, setShow] = useState('');
  const [over, setOver] = useState(false);
  const [gone, setGone] = useState('');
  const [hidden, setHidden] = useState('');
  const [off, setOff] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const left = (id) => { if (globalThis.check) setError(id); };
  const heard = (id, e) => {
    if (e.key !== 'Tab' || !globalThis.act) return;
    const act = globalThis.act;
    globalThis.act = '';
    if (act === 'field' || act === 'box') setGone(id + ' ' + act);
    else if (act === 'hide') setHidden(id);
    else if (act === 'disable') setOff(true);
    else if (act === 'move') document.getElementById('e').after(document.getElementById(id));
    else if (act === 'blur') document.getElementById(id).blur();
    else if (act === 'error') { document.getElementById(id).blur(); setError(id); }
    else if (act === 'error on blur') { globalThis.check = true; document.getElementById(id).blur(); globalThis.check = false; }
    else if (act === 'focus d') document.getElementById('d').focus();
  };
  useEffect(() => { Object.assign(globalThis, { setShow, setOver }); }, []);`;
  const typed = react ? '// @ts-nocheck\n' : '';
  return `${typed}import { List, Modal, Overlay, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
const rows = Array.from({ length: 200 }, (_, i) => i);
export function App() ${react ? `{${state}\n  return (${body});\n}` : `@{${state}\n${body}\n}`}
`;
};

let apps: Apps;
let browser: Browser;

beforeAll(async () => {
  apps = await serveApps(app);
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  apps?.close();
}, 60_000);

const focused = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.localName);
/** Where the focus is after each key. */
async function walk(page: Page, ...keys: string[]) {
  const at: unknown[] = [];
  for (const key of keys) {
    await page.keyboard.press(key);
    at.push(await focused(page));
  }
  return at;
}
const show = (page: Page, what: string) => page.evaluate((x) => (globalThis as any).setShow(x), what);

/** The same fields in a `<dialog>`, and what the handlers of the app do, without a renderer. */
const DIALOG = `<dialog>${IDS.map((id) => `<div>${id === 'b' ? '<button id="b">b</button>' : `<input id="${id}">`}</div>`).join('')}</dialog><script>
  const dialog = document.querySelector('dialog');
  globalThis.setShow = () => dialog.showModal();
  dialog.addEventListener('keydown', ({ key, target }) => {
    if (key !== 'Tab' || !globalThis.act) return;
    const { act } = globalThis;
    globalThis.act = '';
    if (act === 'field') target.replaceWith('saved');
    if (act === 'box') target.parentElement.remove();
    if (act === 'hide') target.style.display = 'none';
    if (act === 'disable') target.disabled = true;
    if (act === 'move') document.getElementById('e').after(target);
    if (act === 'blur' || act.startsWith('error')) target.blur();
    if (act.startsWith('error')) target.before('error');
    if (act === 'focus d') document.getElementById('d').focus();
  });
</script>`;

/** Where the focus is after the key, and after one more press of it. */
const ACTS: [act: string, from: string, key: string, want: string[]][] = [
  ...['field', 'box', 'hide', 'move', 'blur', 'error', 'error on blur'].flatMap(
    (act): [string, string, string, string[]][] => [
      [act, 'c', 'Tab', ['d', 'e']],
      [act, 'c', 'Shift+Tab', ['b', 'a']],
      [act, 'a', 'Tab', ['b', 'c']],
    ],
  ),
  ['disable', 'b', 'Tab', ['c', 'd']],
  ['disable', 'b', 'Shift+Tab', ['a']],
  ['focus d', 'b', 'Tab', ['e']],
  ['focus d', 'b', 'Shift+Tab', ['c', 'b']],
];

describe.each(['dialog', ...renderers])('%s', (where) => {
  test.each(ACTS)('%s in the handler of %s, %s', async (act, from, key, want) => {
    const page = await browser.newPage();
    try {
      if (where === 'dialog') await page.setContent(DIALOG);
      else await page.goto(apps.url(where as Renderer));
      await page.waitForFunction(() => 'setShow' in globalThis);
      await show(page, 'fields');
      await page.locator(`#${from}`).focus();
      await page.evaluate((x) => ((globalThis as any).act = x), act);
      assert.deepEqual(await walk(page, ...want.map(() => key)), want);
    } finally {
      await page.close();
    }
  });
});

describe.each(renderers)('%s', (renderer) => {
  const modal = (name: string, run: (page: Page) => Promise<void>) =>
    test(name, async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      await page.addInitScript(() => {
        const keys = ((globalThis as any).keys = new Set());
        // Every keydown listener of the page: its target, function and phase.
        const live = ((globalThis as any).live = new Set<string>());
        const ids = new WeakMap<object, number>();
        let last = 0;
        const id = (x: object) => (ids.has(x) || ids.set(x, ++last), ids.get(x));
        for (const [name, change] of [
          ['addEventListener', 'add'],
          ['removeEventListener', 'delete'],
        ] as const) {
          const real = window[name];
          window[name] = function (this: unknown, type: string, fn: any, options: any) {
            if (type === 'keydown' && (this ?? window) === window) keys[change](fn);
            const capture = (options?.capture ?? options) === true;
            if (type === 'keydown') live[change](`${id((this ?? window) as object)} ${id(fn)} ${capture}`);
            return real.call(this as Window, type, fn, options);
          } as any;
        }
      });
      try {
        await page.goto(apps.url(renderer));
        await page.waitForFunction(() => 'setShow' in globalThis);
        await run(page);
      } finally {
        await page.close();
      }
    });
  /** Opens the list with the rows turned round in the document: the slots of the first rows show later ones. */
  const scrolled = async (page: Page, what: string, stop: boolean) => {
    await page.evaluate((x) => ((globalThis as any).stop = x), stop);
    await show(page, what);
    await page.locator('#r0').waitFor();
    await page.evaluate(() => (document.querySelector('[data-bake-virtual]')!.scrollTop = 1600));
    await page.locator('#r40').waitFor();
    await page.waitForTimeout(100);
  };
  const rows = (from: number, to: number) =>
    Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => `r${from < to ? from + i : from - i}`);

  for (const stop of [false, true])
    modal(
      `Tab meets the rows of a scrolled List in their order${stop ? ', also after stopPropagation()' : ''}`,
      async (page) => {
        await scrolled(page, 'around', stop);
        await page.locator('#r40').focus();
        assert.deepEqual(await walk(page, ...Array(8).fill('Tab')), rows(41, 48));
        assert.deepEqual(await walk(page, ...Array(8).fill('Shift+Tab')), rows(47, 40));
      },
    );

  modal('Tab goes on from a row of a scrolled List that loses the focus in the handler', async (page) => {
    await scrolled(page, 'around', false);
    await page.evaluate(() =>
      document.addEventListener('keydown', ({ key, target }) => key === 'Tab' && (target as HTMLElement).blur(), true),
    );
    await page.locator('#r40').focus();
    assert.deepEqual(await walk(page, ...Array(8).fill('Tab')), rows(41, 48));
    assert.deepEqual(await walk(page, ...Array(8).fill('Shift+Tab')), rows(47, 40));
  });

  // The renderer writes `defaultValue` while the user types, and a `<textarea>` keeps that as nodes in it.
  for (const [key, want] of [
    ['Tab', 'n2'],
    ['Shift+Tab', 'n0'],
  ])
    modal(
      `${key} goes on from a field of several lines with new text that loses the focus in the handler`,
      async (page) => {
        await show(page, 'notes');
        await page.locator('#n1').focus();
        await page.keyboard.type('one');
        await page.keyboard.press('Enter');
        await page.keyboard.type('two');
        assert.equal(await page.locator('#n1').inputValue(), 'one\ntwo');
        await page.evaluate(() => ((globalThis as any).act = 'blur'));
        assert.deepEqual(await walk(page, key), [want]);
      },
    );

  modal('Tab goes on into a group that loses the focus in the handler', async (page) => {
    await page.evaluate(() =>
      document.addEventListener('keydown', (e) => e.key === 'Tab' && (e.target as HTMLElement).blur(), true),
    );
    await show(page, 'group');
    await page.locator('#g').focus();
    assert.deepEqual(await walk(page, 'Tab'), ['g1']);
    await page.locator('#g').focus();
    assert.deepEqual(await walk(page, 'Shift+Tab'), ['g0']);
  });

  modal('a handler of the app on the window that stops the event leaves Tab in the Modal', async (page) => {
    await page.evaluate(() => window.addEventListener('keydown', (e) => e.stopPropagation()));
    await show(page, 'fields');
    await page.locator('#e').focus();
    assert.deepEqual(await walk(page, 'Tab', 'Shift+Tab'), ['a', 'e']);
  });

  modal('Shift+Tab on the first row of a Modal with nothing but a scrolled List goes to the last one', async (page) => {
    await scrolled(page, 'list', false);
    const ends = await page.evaluate(() => {
      const all = [...document.querySelectorAll('[data-bake-slot] input')].map((el) => Number(el.id.slice(1)));
      return [Math.min(...all), Math.max(...all)];
    });
    await page.evaluate((row) => document.getElementById(`r${row}`)!.focus({ preventScroll: true }), ends[0]);
    assert.deepEqual(await walk(page, 'Shift+Tab'), [`r${ends[1]}`]);
  });

  // A handler that sends a key event of its own while Tab is on its way, as some libraries for shortcuts do.
  for (const [name, events] of Object.entries({
    Enter: [['keydown', 'Enter', true]],
    'the end of a key': [['keyup', 'Tab', true]],
    'a Tab that does not bubble': [['keydown', 'Tab', false]],
    'two keys in each other': [
      ['keydown', 'Enter', true],
      ['keydown', 'Escape', true],
    ],
  } as Record<string, [string, string, boolean][]>)) {
    const send = (page: Page) =>
      page.evaluate((events) => {
        const fire = (depth: number) => {
          const [type, key, bubbles] = events[depth];
          document.activeElement!.dispatchEvent(new KeyboardEvent(type, { key, bubbles, cancelable: true }));
        };
        let depth = 0;
        for (const type of ['keydown', 'keyup'])
          document.addEventListener(type, (e) => {
            if (
              depth ? depth >= events.length : !e.isTrusted || type !== 'keydown' || (e as KeyboardEvent).key !== 'Tab'
            )
              return;
            depth++;
            fire(depth - 1);
            depth--;
          });
      }, events);

    modal(`a handler that sends ${name} during Tab leaves Tab in the Modal`, async (page) => {
      await send(page);
      await show(page, 'fields');
      await page.locator('#d').focus();
      assert.deepEqual(await walk(page, 'Tab', 'Tab', 'Shift+Tab'), ['e', 'a', 'e']);
    });

    modal(`a handler that sends ${name} during Tab leaves the rows of a scrolled List in their order`, async (page) => {
      await send(page);
      await scrolled(page, 'around', false);
      await page.locator('#r40').focus();
      assert.deepEqual(await walk(page, ...Array(9).fill('Tab')), rows(41, 49));
      assert.deepEqual(await walk(page, ...Array(9).fill('Shift+Tab')), rows(48, 40));
    });
  }

  modal('a Tab that a handler sends during Tab moves the focus too, and each of them once', async (page) => {
    await page.evaluate(() =>
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || !e.isTrusted) return;
        const inner = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        document.activeElement!.dispatchEvent(inner);
      }),
    );
    await show(page, 'fields');
    await page.locator('#d').focus();
    assert.deepEqual(await walk(page, 'Tab', 'Tab'), ['a', 'c']);
  });

  modal('a Tab that never comes to its end leaves no listener after the next key', async (page) => {
    await scrolled(page, 'around', false);
    await page.locator('#r40').focus();
    await page.keyboard.press('Tab'); // the lazy parts are there
    const count = () => page.evaluate(() => (globalThis as any).live.size);
    const before = await count();
    await page.evaluate(() => {
      const end = (e: Event) => e.stopImmediatePropagation();
      Object.assign(globalThis, { end });
      document.addEventListener('keydown', end, true);
    });
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    await page.evaluate(() => document.removeEventListener('keydown', (globalThis as any).end, true));
    await page.keyboard.press('x');
    assert.equal(await count(), before);
    await page.locator('#r40').focus();
    assert.deepEqual(await walk(page, 'Tab', 'Tab'), ['r41', 'r42']);
  });

  modal('a Tab that is sent again after a handler has ended it moves the focus once', async (page) => {
    await show(page, 'fields');
    await page.locator('#b').focus();
    const at = await page.evaluate(() => {
      const from = document.activeElement!;
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      from.addEventListener('keydown', (e) => e.stopImmediatePropagation(), { once: true });
      from.dispatchEvent(tab);
      const first = document.activeElement!.id;
      from.dispatchEvent(tab);
      return [first, document.activeElement!.id];
    });
    assert.deepEqual(at, ['b', 'c']);
  });

  modal('Ctrl+Tab is the browser’s', async (page) => {
    await show(page, 'fields');
    await page.locator('#b').focus();
    const canceled = await page.evaluate(() =>
      ['ctrlKey', 'metaKey'].map(
        (modifier) =>
          !document.activeElement!.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', [modifier]: true, bubbles: true, cancelable: true }),
          ),
      ),
    );
    assert.deepEqual([canceled, await focused(page)], [[false, false], 'b']);
  });

  modal('a Modal that closes and opens again beside an open Overlay keeps Tab each time', async (page) => {
    await page.evaluate(() => (globalThis as any).setOver(true));
    for (let i = 0; i < 2; i++) {
      await show(page, 'fields');
      await page.locator('#e').focus();
      assert.deepEqual(await walk(page, 'Tab', 'Shift+Tab'), ['a', 'e']);
      await show(page, '');
      await page.locator('#a').waitFor({ state: 'detached' });
    }
  });

  modal('the window hears no key when no Modal and no List is there', async (page) => {
    const keys = () => page.evaluate(() => (globalThis as any).keys.size);
    const before = await keys();
    for (const what of ['page', 'fields', 'around']) {
      await show(page, what);
      // Without this it is the `window.stop` of the browser.
      await page.evaluate(() => ((globalThis as any).stop = false));
      await page.locator(what === 'fields' ? '#a' : '#r0').focus();
      await page.keyboard.press('Tab');
      assert.equal(await keys(), before + 1, what);
      // A stopped Tab can leave its listener on the window until the next key.
      await page.evaluate(() => ((globalThis as any).stop = true));
      await page.keyboard.press('Tab');
      await page.keyboard.press('x');
      assert.equal(await keys(), before + 1, `${what}, stopped`);
      await show(page, '');
      await page.locator('input').first().waitFor({ state: 'detached' });
      assert.equal(await keys(), before, `${what} has gone`);
    }
  });
});
