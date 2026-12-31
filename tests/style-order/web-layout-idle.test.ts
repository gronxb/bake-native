import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import { bundle } from './bundle.ts';

const { chromium } = createRequire(join(import.meta.dirname, '../e2e/package.json'))('playwright');
let browser: any;
let script: string;

beforeAll(async () => {
  script = await bundle(
    'react',
    `
    import { createRoot } from 'react-dom/client';
    import { View } from '@bake-native/react';
    const root = createRoot(document.querySelector('main'));
    const layouts = [];
    let reads = 0;
    if (window.ViewTimeline) window.ViewTimeline = new Proxy(window.ViewTimeline, {
      construct(target, args) {
        reads++;
        return Reflect.construct(target, args);
      }
    });
    root.render(<>
      <View id="spacer" />
      {Array.from({ length: 60 }, (_, i) =>
        <View key={i} style={{ width: 20, height: 5 }} onLayout={event => layouts.push(event.nativeEvent.layout)}/>
      )}
    </>);
    const frames = async n => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    window.probe = {
      layouts, frames,
      unmount: () => root.unmount(),
      async sample() {
        await frames(6);
        const start = reads, events = layouts.length;
        await frames(10);
        return { reads: reads - start, events: layouts.length - events };
      }
    };
  `,
    {},
  );
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

async function mount(fallback = false) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent(`<style>
    #spinner { position: fixed; width: 12px; height: 12px }
    @keyframes spin { to { transform: rotate(1turn) } }
    #spacer { height: 10vh }
    @keyframes grow { from { height: 10px } to { height: 410px } }
  </style><div id="spinner"></div><main></main>`);
  if (fallback) await page.evaluate(() => Reflect.deleteProperty(window, 'ViewTimeline'));
  await page.addScriptTag({ type: 'module', content: script });
  await page.waitForFunction(() => (window as any).probe?.layouts.length >= 60);
  return page;
}

test('a fixed spinner does not keep measuring 60 static views', async () => {
  const page = await mount();
  const samples = await page.evaluate(async () => {
    const probe = (window as any).probe;
    const spinner = document.querySelector<HTMLElement>('#spinner')!;
    const idle = await probe.sample();
    spinner.style.animation = 'spin 1s linear infinite';
    const spinning = await probe.sample();
    const running = spinner.getAnimations()[0].playState;
    spinner.style.animation = 'none';
    const stopped = await probe.sample();
    return { idle, spinning, stopped, running, callbacks: probe.layouts.length };
  });
  const quiet = { reads: 0, events: 0 };
  assert.deepEqual(samples, { idle: quiet, spinning: quiet, stopped: quiet, running: 'running', callbacks: 60 });
  await page.close();
});

for (const fallback of [false, true]) {
  test(`a sibling moves fixed-size views on resize and during animation (fallback: ${fallback})`, async () => {
    const page = await mount(fallback);
    await page.setViewportSize({ width: 800, height: 700 });
    const result = await page.evaluate(async () => {
      const probe = (window as any).probe;
      await probe.frames(6);
      const initial = probe.layouts[0];
      const resized = probe.layouts[60];
      const spacer = document.querySelector<HTMLElement>('#spacer')!;
      spacer.style.animation = 'grow 2s linear infinite';
      const moving = await probe.sample();
      probe.unmount();
      window.dispatchEvent(new Event('resize'));
      const removed = await probe.sample();
      return { initial, resized, moving, removed };
    });
    assert.deepEqual(result.initial, { x: 0, y: 60, width: 20, height: 5 });
    assert.deepEqual(result.resized, { ...result.initial, y: 70 });
    assert.ok(result.moving.events > 60);
    if (!fallback) assert.ok(result.moving.reads > 0);
    assert.deepEqual(result.removed, { reads: 0, events: 0 });
    await page.close();
  });
}
