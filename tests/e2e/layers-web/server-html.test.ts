// A layer in the HTML of a server: seen before any script runs, and the same picture after hydration (#892).
// Run: pnpm --filter @bake-native/e2e-tests exec vitest run layers-web/server-html.test.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { bundle } from '../../style-order/bundle.ts';
import { renderers } from './support.ts';

const body = `<View testID="page" style={{ width: 300, height: 300, backgroundColor: '#ff0000' }}>
  <Modal visible={true} testID="layer" style={{ padding: 20 }}>
    <View testID="content" style={{ width: 100, height: 100, backgroundColor: '#0000ff' }} />
  </Modal>
</View>`;
const sources = {
  react: {
    server: `import { renderToString } from 'react-dom/server'; import { Modal, View } from '@bake-native/react';
export const html = () => renderToString(${body});`,
    client: `import { hydrateRoot } from 'react-dom/client'; import { flushSync } from 'react-dom'; import { Modal, View } from '@bake-native/react';
globalThis.start = (box) => flushSync(() => hydrateRoot(box, ${body}));`,
  },
  octane: {
    server: `import { renderToString } from 'octane/server'; import { Modal, View } from '@bake-native/octane';
function App() @{ ${body} }
export const html = () => { const out = renderToString(App, {}); return out.html ?? out; };`,
    client: `import { flushSync, hydrateRoot } from 'octane'; import { Modal, View } from '@bake-native/octane';
function App() @{ ${body} }
globalThis.start = (box) => flushSync(() => hydrateRoot(box, App, {}));`,
  },
};

const folder = mkdtempSync(join(tmpdir(), 'layers-html-'));
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
}, 60_000);

describe.each(renderers)('%s', (renderer) => {
  let document: string;
  let client: string;
  beforeAll(async () => {
    const file = join(folder, renderer + '.mjs');
    writeFileSync(file, await bundle(renderer, sources[renderer].server, { server: true }));
    const { html } = await import(/* @vite-ignore */ pathToFileURL(file).href);
    const css = [`core/src/controls.css`, `${renderer}/src/primitives.css`]
      .map((file) => readFileSync(join(import.meta.dirname, '../../../packages', file), 'utf8'))
      .join('\n');
    client = await bundle(renderer, sources[renderer].client, {});
    document = `<!doctype html><style>${css}</style><div id="root">${html()}</div>`;
  }, 60_000);

  test('the layer is on the screen with JavaScript off', async () => {
    const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 400, height: 400 } });
    try {
      await page.setContent(document);
      assert.deepEqual(await page.getByTestId('content').boundingBox(), { x: 20, y: 20, width: 100, height: 100 });
      assert.equal(await page.getByTestId('content').isVisible(), true);
      assert.equal(await page.getByTestId('layer').getAttribute('popover'), null);
    } finally {
      await page.close();
    }
  });

  test('hydration moves it to the top layer with no change on the screen', async () => {
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    const messages: string[] = [];
    page.on('console', (message) => messages.push(message.text()));
    page.on('pageerror', (error) => messages.push(error.message));
    try {
      await page.setContent(document);
      await page.addScriptTag({ type: 'module', content: client });
      await page.waitForFunction(() => (globalThis as any).start);
      const before = await page.screenshot();
      // The places in every frame from before the hydration to after it.
      const places = await page.evaluate(async () => {
        const seen = new Set<string>();
        const layer = window.document.querySelector('[data-testid=layer]')!;
        const look = () =>
          seen.add(
            ['layer', 'content']
              .map((id) => window.document.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect())
              .map((r) => [r.x, r.y, r.width, r.height].join(' '))
              .join(', '),
          );
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        look();
        await frame();
        (globalThis as any).start(window.document.querySelector('#root'));
        const open = layer.isConnected && layer.matches(':popover-open');
        for (let i = 0; i < 4; i++) {
          look();
          await frame();
        }
        return { seen: [...seen], open };
      });
      assert.deepEqual(places, { seen: ['0 0 400 400, 20 20 100 100'], open: true });
      assert.ok(before.equals(await page.screenshot()), 'the same picture');
      assert.deepEqual(messages, []);
    } finally {
      await page.close();
    }
  });
});
