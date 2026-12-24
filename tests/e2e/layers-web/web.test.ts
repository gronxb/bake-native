// The keyboard focus in and after a stack of <Modal> and <Overlay> layers, in Chromium (#870).
// The laws are in packages/core/src/overlay.oracle.test.ts; this checks them with real focus, keys and removal.
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run layers-web/web.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const renderers = ['react', 'octane'] as const;

// `beside` and `second` are outside the first modal, `beside` in a part of the page with a button of its own.
// `inside` is a child of the first modal. `field` is the first
// control of the page: a layer that forgets its opener would leave the focus there.
const app = (renderer: (typeof renderers)[number]) => {
  const body = `
    <View style={{ gap: 8, padding: 12 }}>
      <TextInput testID="field" accessibilityLabel="field" />
      <Pressable testID="open" onPress={() => set({ first: true })}><Text>open</Text></Pressable>
      <Modal visible={s.first} transparent={true}>
        <TextInput testID="first-field" accessibilityLabel="first field" />
        <Pressable testID="open-beside" onPress={() => set({ beside: true })}><Text>beside</Text></Pressable>
        <Pressable testID="open-inside" onPress={() => set({ inside: true })}><Text>inside</Text></Pressable>
        <Pressable testID="open-second" onPress={() => set({ second: true })}><Text>second</Text></Pressable>
        <Overlay visible={s.inside}>
          <View style={{ position: 'absolute', top: 300 }}>
            <TextInput testID="inside-field" accessibilityLabel="inside field" />
          </View>
        </Overlay>
      </Modal>
      <View>
        <Pressable testID="page-button" onPress={() => {}}><Text>page</Text></Pressable>
        <Overlay visible={s.beside}>
          <View style={{ position: 'absolute', top: 400 }}>
            <TextInput testID="beside-field" accessibilityLabel="beside field" />
          </View>
        </Overlay>
      </View>
      <Modal visible={s.second}>
        <TextInput testID="second-field" accessibilityLabel="second field" />
      </Modal>
    </View>`;
  const state = `
  const [s, setS] = useState({ first: false, beside: false, inside: false, second: false });
  const set = (next) => setS((now) => ({ ...now, ...next }));
  useEffect(() => { globalThis.setLayers = set; }, []);`;
  return `import { Modal, Overlay, Pressable, Text, TextInput, View } from '@bake-native/${renderer}';
import { useEffect, useState } from '${renderer}';
export function App() ${renderer === 'react' ? `{${state}\n  return (${body}\n  );\n}` : `@{${state}\n${body}\n}`}
`;
};

let dir: string;
let server: Server;
let browser: Browser;

beforeAll(async () => {
  const out = join(repo, 'tests/e2e/.out');
  mkdirSync(out, { recursive: true });
  dir = mkdtempSync(join(out, 'layers-web-'));
  const build = async (renderer: (typeof renderers)[number]) => {
    const root = join(dir, renderer);
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), app(renderer));
    const dependencies = { [`@bake-native/${renderer}`]: 'workspace:*' };
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: `layers-web-${renderer}`, private: true, type: 'module', dependencies }),
    );
    const bake = join(repo, 'packages/cli/dist/bake.js');
    await promisify(execFile)(process.execPath, [bake, 'build', '--root', root, '--target', 'web'], { cwd: repo });
  };
  await Promise.all(renderers.map(build));
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const file = resolve(dir, `.${path.endsWith('/') ? path + 'index.html' : path}`);
    try {
      if (!file.startsWith(dir + sep)) throw new Error('outside the build');
      const content = readFileSync(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
}, 60_000);

/** Changes the layers from outside, as a timer or a reply does: the focus is not touched. */
const setLayers = (page: Page, next: Record<string, boolean>) =>
  page.evaluate((layers) => (globalThis as any).setLayers(layers), next);
/** Waits until the focus is on `id` ("" is the body), and still is after the page has settled. */
async function focusIs(page: Page, id: string) {
  const at = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
  await page
    .waitForFunction((want) => (document.activeElement?.getAttribute('data-testid') ?? '') === want, id, {
      timeout: 3000,
    })
    .catch(async () => assert.equal(await at(), id));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await at(), id);
}

/** The names of the controls that assistive technology finds. */
async function readable(page: Page) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  return nodes
    .filter((node) => !node.ignored && ['button', 'textbox'].includes(node.role?.value))
    .map((node) => node.name?.value)
    .sort();
}

describe.each(renderers)('%s', (renderer) => {
  const layers = (name: string, run: (page: Page) => Promise<void>) =>
    test(name, async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      try {
        await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${renderer}/dist/web/`);
        await page.getByTestId('open').click();
        await focusIs(page, 'first-field');
        await run(page);
      } finally {
        await page.close();
      }
    });

  layers('a field in an overlay beside an open modal takes the text', async (page) => {
    await page.getByTestId('open-beside').click();
    await page.getByTestId('beside-field').click();
    await page.keyboard.type('abc');
    assert.equal(await page.getByTestId('beside-field').inputValue(), 'abc');
    assert.equal(await page.getByTestId('first-field').inputValue(), '');
  });

  layers('Tab goes from the modal into the overlay above it and back, and never to the page', async (page) => {
    await setLayers(page, { beside: true });
    const ring = ['open-beside', 'open-inside', 'open-second', 'beside-field', 'first-field'];
    for (const id of ring) {
      await page.keyboard.press('Tab');
      await focusIs(page, id);
    }
    for (const id of [...ring].reverse().slice(1)) {
      await page.keyboard.press('Shift+Tab');
      await focusIs(page, id);
    }
  });

  for (const [name, steps] of [
    ['in one change', [{ first: false, second: false }]],
    ['the first one first', [{ first: false }, { second: false }]],
    ['the second one first', [{ second: false }, { first: false }]],
  ] as const) {
    layers(`two modals that close ${name} give the focus back to the first opener`, async (page) => {
      await page.getByTestId('open-second').click();
      await focusIs(page, 'second-field');
      for (const step of steps) await setLayers(page, step);
      await focusIs(page, 'open');
    });
  }

  layers('an overlay in a modal that closes with the focus in it gives it back to its opener', async (page) => {
    await page.getByTestId('open-inside').click();
    await page.getByTestId('inside-field').click();
    await setLayers(page, { inside: false });
    await focusIs(page, 'open-inside');
  });

  layers('the focus in an overlay does not move when the modal beside it closes', async (page) => {
    await page.getByTestId('open-beside').click();
    await page.getByTestId('beside-field').click();
    await setLayers(page, { first: false });
    await focusIs(page, 'beside-field');
    await setLayers(page, { beside: false });
    await focusIs(page, 'open');
  });

  for (const [property, value] of [
    ['display', 'none'],
    ['visibility', 'hidden'],
  ])
    layers(`an overlay that ${property} hides before it closes gives the focus back to its opener`, async (page) => {
      await setLayers(page, { first: false });
      await focusIs(page, 'open');
      await setLayers(page, { beside: true });
      await page.getByTestId('beside-field').click();
      await page
        .getByTestId('beside-field')
        .evaluate(
          (el, [name, value]) => (el.closest('.bake-modal') as HTMLElement).style.setProperty(name, value),
          [property, value],
        );
      await focusIs(page, '');
      await setLayers(page, { beside: false });
      await focusIs(page, 'open');
    });

  layers('a render that changes no layer writes nothing to the page', async (page) => {
    await setLayers(page, { beside: true });
    await page.getByTestId('beside-field').waitFor();
    const written = await page.evaluate(async () => {
      const observer = new MutationObserver(() => {});
      observer.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      (globalThis as any).setLayers({});
      await frame();
      await frame();
      return observer.takeRecords().length;
    });
    assert.equal(written, 0);
  });

  layers('an overlay that closes after a click beside every control leaves the focus nowhere', async (page) => {
    await setLayers(page, { first: false });
    await focusIs(page, 'open');
    await setLayers(page, { beside: true });
    await page.getByTestId('beside-field').click();
    await page.mouse.click(700, 550);
    await focusIs(page, '');
    await setLayers(page, { beside: false });
    await page.getByTestId('beside-field').waitFor({ state: 'detached' });
    await focusIs(page, '');
  });

  layers(
    'assistive technology finds the modal and the overlay above it, and not the page around them',
    async (page) => {
      const modal = ['beside', 'first field', 'inside', 'second'];
      assert.deepEqual(await readable(page), modal);
      await setLayers(page, { beside: true });
      await page.getByTestId('beside-field').waitFor();
      assert.deepEqual(await readable(page), [...modal, 'beside field'].sort());
      await setLayers(page, { first: false });
      await page.getByTestId('first-field').waitFor({ state: 'detached' });
      assert.deepEqual(await readable(page), ['beside field', 'field', 'open', 'page']);
    },
  );
});
