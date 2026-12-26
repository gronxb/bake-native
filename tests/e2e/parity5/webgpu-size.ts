#!/usr/bin/env node
// Not for main. When does the canvas of the `webgpu` page get its size? The size when the page is first there, and the
// size when the page's own ready text is visible, with a mouse and with a finger, ten new pages each.
import { join } from 'node:path';
import { serve } from '../../parity/lib/serve.ts';
import { launchReference } from '../support/reference-browser.ts';
import { variantOf } from './cell.ts';
import { out } from './variants.ts';
import { chromiumArgs } from './web.ts';

const { readyText } = variantOf('webgpu');
if (!readyText) throw new Error('webgpu has no ready text');
const server = await serve(join(out, 'variants/webgpu/dist/web'));
const settled: Record<string, Set<string>> = {};
try {
  for (const pointer of ['mouse', 'finger'] as const) {
    const browser = await launchReference({ args: chromiumArgs(1) }, pointer);
    try {
      for (const colorScheme of ['dark', 'light'] as const) {
        for (let round = 1; round <= 10; round++) {
          const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            colorScheme,
            reducedMotion: 'reduce',
          });
          const size = () =>
            page.evaluate(() => {
              const canvas = document.querySelector('canvas');
              return canvas ? `${canvas.width}x${canvas.height}` : 'no canvas';
            });
          await page.goto(`${server.url}index.html`, { waitUntil: 'load' });
          await page.waitForFunction(() => (document.getElementById('root')?.children.length ?? 0) > 0);
          const first = await size();
          await page.getByText(readyText, { exact: true }).waitFor({ state: 'visible', timeout: 30_000 });
          const ready = await size();
          const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
          if (coarse !== (pointer === 'finger')) throw new Error(`${pointer}: pointer: coarse is ${coarse}`);
          console.log(`${pointer} ${colorScheme} ${round}: first ${first}, ready ${ready}`);
          (settled[`${pointer} ${colorScheme}`] ??= new Set()).add(ready);
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
const all = new Set(Object.values(settled).flatMap((sizes) => [...sizes]));
console.log(`40 pages, sizes at the ready text: ${[...all].join(', ')}`);
if (all.size !== 1) process.exitCode = 1;
