// node --test tests/e2e/element-api    (pnpm --filter @bake-native/e2e-tests element-api)
//
// examples/element-api on the web (the E2E suite checks the same on every host:
// scenarios/element-api, scenarios/catalog and platform/element-api):
// - the Dialog moves focus to its first button, keeps Tab inside (the page behind is inert, Tab
//   loops at the ends), returns focus to the trigger on close and unmounts after its exit animation;
// - a key handler of the app decides about Tab before an open Modal does, as in a `<dialog>`;
// - @floating-ui/core popovers: below the anchor where they fit, flipped above at the bottom
//   edge, shifted inside the screen at the right edge, positioned before their first frame.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll as after, beforeAll as before, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from '../../parity/lib/serve.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const app = join(repo, 'examples/element-api');
const VIEW = { width: 390, height: 844 };
const renderers = ['octane', 'react'];

// A Modal with three buttons, or three text fields, and a second Modal in it. `heard` is a handler of the test.
const tabApp = (renderer) => {
  const controls = (ids, field = false) =>
    [...ids]
      .map((id) =>
        field
          ? `<TextInput nativeID="${id}" accessibilityLabel="${id}" />`
          : `<Pressable nativeID="${id}"><Text>{'${id}'}</Text></Pressable>`,
      )
      .join('\n');
  const modal = (test, inside) =>
    `<Modal visible={${test}} transparent={true} onKeyDown={(e) => globalThis.heard('modal', e)}>${inside}</Modal>`;
  const body = `<View>
    <Pressable nativeID="open"><Text>{'open'}</Text></Pressable>
    ${modal("show === 'buttons' || show === 'two'", controls('abc') + modal("show === 'two'", controls('xyz')))}
    ${modal("show === 'fields'", controls('def', true))}
  </View>`;
  const state = `const [show, setShow] = useState('');
  useEffect(() => { globalThis.setShow = setShow; }, []);`;
  return `import { Modal, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
export function App() ${renderer === 'react' ? `{\n${state}\nreturn (${body});\n}` : `@{\n${state}\n${body}\n}`}
`;
};
const DIALOG = `<!doctype html><button id="open">open</button>
<dialog onkeydown="heard('modal', event)"><button id="a">a</button><button id="b">b</button><button id="c">c</button></dialog>`;

let out, browser;
const servers: Record<string, { url: string; close: () => Promise<unknown> }> = {};

before(async () => {
  mkdirSync(join(repo, 'tests/e2e/.out'), { recursive: true });
  out = mkdtempSync(join(repo, 'tests/e2e/.out/element-api-web-'));
  const roots = { 'example octane': app, 'example react': join(app, 'react') };
  for (const renderer of renderers) {
    const root = (roots[`tab ${renderer}`] = join(out, `tab-${renderer}`));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), tabApp(renderer));
    const dependencies = { [`@bake-native/${renderer}`]: 'workspace:*' };
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: `tab-${renderer}`, private: true, type: 'module', dependencies }),
    );
  }
  // All end before the folder may go, also when one fails.
  const builds = await Promise.allSettled(
    Object.entries(roots).map(async ([name, root]) => {
      const to = join(out, name.replace(' ', '-') + '-dist');
      const bake = join(repo, 'packages/cli/dist/bake.js');
      await promisify(execFile)(process.execPath, [bake, 'build', '--root', root, '--target', 'web', '--out', to], {
        cwd: repo,
      });
      servers[name] = await serve(join(to, 'web'));
    }),
  );
  for (const build of builds) if (build.status === 'rejected') throw build.reason;
  browser = await chromium.launch();
}, 120_000);

after(async () => {
  await browser?.close();
  for (const server of Object.values(servers)) await server.close();
  if (out) rmSync(out, { recursive: true, force: true });
});

async function page(renderer = 'octane') {
  const p = await browser.newPage({ viewport: VIEW });
  await p.goto(servers[`example ${renderer}`].url);
  await p.getByTestId('open-dialog').waitFor();
  return p;
}
const focused = (p) => p.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);

test.each(renderers)(
  '%s: the dialog moves focus in, keeps it in, returns it and unmounts after its exit animation',
  async (renderer) => {
    const p = await page(renderer);
    await p.getByTestId('open-dialog').click();
    await p.getByTestId('dialog').waitFor();
    assert.equal(await focused(p), 'dialog-first');
    await p.keyboard.press('Tab');
    assert.equal(await focused(p), 'dialog-middle');
    await p.keyboard.press('Tab');
    assert.equal(await focused(p), 'dialog-last');
    await p.keyboard.press('Tab');
    assert.equal(await focused(p), 'dialog-first', 'Tab loops inside');
    await p.keyboard.press('Shift+Tab');
    assert.equal(await focused(p), 'dialog-last', 'Shift+Tab loops back');
    assert.equal(await p.evaluate(() => document.querySelector('.page').inert), true);
    await p.getByTestId('dialog-last').click();
    // Still open while the exit animation runs, with the page behind it inert. So the focus is inside.
    const closing = await p.evaluate(() => {
      const dialog = document.querySelector('[data-testid=dialog]');
      return {
        inside: dialog?.contains(document.activeElement),
        inert: document.querySelector<HTMLElement>('.page').inert,
      };
    });
    assert.deepEqual(closing, { inside: true, inert: true });
    await p.getByTestId('dialog').waitFor({ state: 'detached', timeout: 2000 });
    await p.waitForFunction(() => document.activeElement.getAttribute('data-testid') === 'open-dialog', null, {
      timeout: 2000,
    });
    assert.match(await p.getByTestId('log').textContent(), /^dialog unmounted after exit, focus: open-dialog$/);
    await p.close();
  },
);

/** What the app does with Tab in a handler. Each runs in the page. */
const ACTS = {
  nothing: () => {},
  prevents: (e) => e.preventDefault(),
  'prevents and focuses c': (e) => {
    e.preventDefault();
    document.getElementById('c').focus();
  },
  'focuses b': () => document.getElementById('b').focus(),
  'stops the event': (e) => e.stopPropagation(),
  'goes from c to a': (e) => {
    if (document.activeElement.id !== 'c') return;
    e.preventDefault();
    document.getElementById('a').focus();
  },
};

/** Opens `show` with the focus on `from`. The handler is the prop of the Modal, or a listener on `document` or a button. */
async function openModal(where, show, from, act = 'nothing', at = 'modal') {
  const p = await browser.newPage({ viewport: VIEW });
  if (where === 'dialog') await p.setContent(DIALOG);
  else await p.goto(servers[`tab ${where}`].url);
  if (where === 'dialog') await p.evaluate(() => document.querySelector('dialog').showModal());
  else {
    await p.waitForFunction(() => 'setShow' in globalThis);
    await p.evaluate((what) => globalThis.setShow(what), show);
  }
  await p.locator('#' + from).focus();
  await p.evaluate(`globalThis.act = ${ACTS[act]}`);
  await p.evaluate((at) => {
    globalThis.said = [];
    globalThis.heard = (place, e) => {
      if (place !== at || e.key !== 'Tab') return;
      globalThis.said.push(`Tab at ${document.activeElement.id}${e.defaultPrevented ? ', canceled' : ''}`);
      globalThis.act(e);
    };
    const target = at === 'document' ? document : document.getElementById(at);
    if (at !== 'modal') target.addEventListener('keydown', (e) => globalThis.heard(at, e));
    addEventListener('focusin', (e) => globalThis.said.push((e.target as Element).id), true);
  }, at);
  const press = async (key) => {
    await p.keyboard.press(key);
    return p.evaluate(() => document.activeElement.id || document.activeElement.localName);
  };
  return { p, press, said: () => p.evaluate(() => globalThis.said.splice(0)) };
}

// The handler, where it listens, the focused button, the key, and what happens then. Chromium's own `<dialog>` is the
// reference: each row runs on it too.
const TAB_ROWS: [string, string, string, string, string[]][] = [
  ['nothing', 'modal', 'a', 'Tab', ['Tab at a', 'b']],
  ['nothing', 'modal', 'b', 'Shift+Tab', ['Tab at b', 'a']],
  ['prevents', 'modal', 'a', 'Tab', ['Tab at a']],
  ['prevents', 'modal', 'b', 'Shift+Tab', ['Tab at b']],
  ['prevents', 'modal', 'c', 'Tab', ['Tab at c']],
  ['prevents and focuses c', 'modal', 'a', 'Tab', ['Tab at a', 'c']],
  ['focuses b', 'modal', 'a', 'Tab', ['Tab at a', 'b', 'c']],
  ['stops the event', 'modal', 'a', 'Tab', ['Tab at a', 'b']],
  ['stops the event', 'modal', 'c', 'Shift+Tab', ['Tab at c', 'b']],
  ['prevents', 'a', 'a', 'Tab', ['Tab at a']],
  ['stops the event', 'a', 'a', 'Tab', ['Tab at a', 'b']],
  ['prevents', 'document', 'a', 'Tab', ['Tab at a']],
  ['goes from c to a', 'document', 'b', 'Tab', ['Tab at b', 'c']],
  ['goes from c to a', 'document', 'c', 'Tab', ['Tab at c', 'a']],
];

test.each(['dialog', ...renderers])('%s: the key handler of the app decides about Tab first', async (where) => {
  const rows = [];
  for (const [act, at, from, key] of TAB_ROWS) {
    const { p, press, said } = await openModal(where, 'buttons', from, act, at);
    await press(key);
    rows.push([act, at, from, key, await said()]);
    await p.close();
  }
  assert.deepEqual(rows, TAB_ROWS);
});

test.each(renderers)(
  '%s: Tab and Shift+Tab loop in the top Modal of two, and in the other one after it',
  async (where) => {
    const { p, press } = await openModal(where, 'two', 'y');
    const walk = async (keys) => {
      const at = [];
      for (const key of keys) at.push(await press(key));
      return at.join('');
    };
    assert.equal(await walk(['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']), 'zxyxzy');
    await p.evaluate(() => globalThis.setShow('buttons'));
    await p.locator('#x').waitFor({ state: 'detached' });
    await p.locator('#b').focus();
    assert.equal(await walk(['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']), 'cabacb');
    // Closed, the Modal leaves Tab to the browser.
    await p.evaluate(() => globalThis.setShow(''));
    await p.locator('#a').waitFor({ state: 'detached' });
    await p.locator('#open').focus();
    assert.equal(await press('Tab'), 'body');
    await p.close();
  },
);

test.each(renderers)('%s: Tab in a Modal while an input method composes', async (where) => {
  for (const [act, want] of [
    ['nothing', 'e'],
    ['prevents', 'd'],
  ]) {
    const { p, press } = await openModal(where, 'fields', 'd', act);
    const input = await p.context().newCDPSession(p);
    await input.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    assert.equal(await press('Tab'), want, act);
    assert.equal(await p.locator('#d').inputValue(), 'ㅎ');
    await p.close();
  }
});

test('popovers flip above at the bottom edge and shift inside at the right edge', async () => {
  const p = await page();
  const box = async (id) => p.getByTestId(id).boundingBox();
  const cases = [
    ['tl', 'bottom-start'],
    ['tr', 'bottom-start'],
    ['bl', 'top-start'],
    ['br', 'top-start'],
  ];
  for (const [id, placement] of cases) {
    await p.getByTestId(`anchor-${id}`).click();
    await p.getByTestId('popover').waitFor();
    await p.waitForFunction(() => document.querySelector('[data-testid=popover]').classList.contains('placed'));
    const a = await box(`anchor-${id}`);
    const m = await box('popover');
    assert.match(await p.getByTestId('log').textContent(), new RegExp(`^${id}: ${placement} at `));
    assert.ok(m.x >= 8 - 0.5 && m.x + m.width <= VIEW.width - 8 + 0.5, `${id}: inside the screen ${JSON.stringify(m)}`);
    // Shifted: the right anchors' popovers end 8px inside the screen (bottom-start would overflow).
    if (id.endsWith('r')) assert.ok(Math.abs(m.x + m.width - (VIEW.width - 8)) < 1, `${id}: shifted to the edge`);
    else assert.ok(Math.abs(m.x - a.x) < 1, `${id}: aligned with the anchor's start`);
    if (placement.startsWith('bottom'))
      assert.ok(Math.abs(m.y - (a.y + a.height + 6)) < 1, `${id}: 6px below the anchor`);
    else assert.ok(Math.abs(m.y + m.height - (a.y - 6)) < 1, `${id}: 6px above the anchor`);
    await p.getByTestId('popover-close').click();
  }
  await p.close();
});
