// The dev error overlay in Chromium, with an open <Modal> of the app, which is in the browser's top layer.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createWebDevClientSource } from '../src/dev-web-client.ts';
import { newPage } from './built-app.ts';

test('the error overlay is above a layer of the app that opens before it or after it', async () => {
  const page = await newPage();
  await page.setContent(
    '<div id="root"><div id="a" popover="manual">a</div><div id="b" popover="manual">b</div></div>',
  );
  const show = (id: string) => page.evaluate((name: string) => document.getElementById(name)!.showPopover(), id);
  const at = () => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.localName);
  await page.addStyleTag({ content: '[popover] { position: fixed; inset: 0; width: 100vw; height: 100vh }' });
  await show('a');
  const client = createWebDevClientSource({ react: false, reactRefreshUrl: '/@react-refresh' });
  await page.addScriptTag({ content: client.replaceAll('import.meta.hot', 'undefined'), type: 'module' });
  await page.evaluate(() => (window as any).__bakeErrorOverlay.show({ kind: 'runtime', title: 'Broken' }));
  assert.equal(await at(), 'bake-error-overlay', 'the layer was open before');
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50))));
  await frames();
  await show('b');
  await frames();
  assert.equal(await at(), 'bake-error-overlay', 'the layer opened later');
  const inside = await page.evaluate(() => document.activeElement?.localName);
  assert.equal(inside, 'bake-error-overlay', 'the focus stays in it');
  await page.keyboard.press('Escape');
  assert.equal(await at(), 'div', 'Escape closes it');
});
