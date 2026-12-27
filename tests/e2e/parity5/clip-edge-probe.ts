// Which device px an `overflow: hidden` box shows of its content in Chromium, when its edges are not on whole device px:
//   node tests/e2e/parity5/clip-edge-probe.ts [scale ...]
// Prints per case the first shown device px and the one after the last, across and down: once for a child that is
// larger than the clip (`clip`), and once for a child with a border that has exactly the size of the clip (`child`).
// Every scale has a browser of its own, as a real display has. Chromium 159.0.8154.6 on Windows 11 made
// native/rust/crates/bake-host-gpui/src/element/clip_edge_chromium.txt.
import { chromium } from 'playwright';

const { PNG } = await import('pngjs');
const scales = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 1.25, 1.5, 2, 2.625, 3];
/** Where the clip starts, in device px. The size is 20 device px and the same part of one more. */
const parts = [0, 0.25, 0.5, 0.75];
type Case = { name: string; clip: string; before?: string; after?: string; scroll?: number };
const cases: Case[] = [
  { name: 'plain', clip: '' },
  { name: 'border', clip: 'border:1px solid blue;box-sizing:content-box' },
  { name: 'round', clip: 'border-radius:var(--radius)' },
  // The outer clip ends in another part of a px than the inner one.
  { name: 'nested', clip: '', before: '<div class="outer">', after: '</div>' },
  {
    name: 'scrolled',
    clip: '',
    before: '<div class="scroller"><div class="long">',
    after: '</div></div>',
    // Whole device px: Chromium moves the content by those only.
    scroll: 3,
  },
];
for (const scale of scales) {
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${scale}`, '--disable-lcd-text'] });
  const context = await browser.newContext({ viewport: { width: 80, height: 80 }, deviceScaleFactor: scale });
  const page = await context.newPage();
  const css = (device: number) => `${device / scale}px`;
  for (const { name, clip, before = '', after = '', scroll = 0 } of cases)
    for (const part of parts) {
      const shown: string[] = [];
      for (const child of ['large', 'same']) {
        const inner =
          child === 'large'
            ? 'inset:-9px;background:red'
            : 'inset:0;background:red;border:1px solid red;border-radius:inherit';
        await page.setContent(`<!doctype html><style>
            * { box-sizing: border-box; margin: 0 }
            body { background: #fff }
            .clip { --radius: ${css(4)}; position: absolute; overflow: hidden; left: ${css(12 + part)}; top: ${css(12 + part)}; width: ${css(20 + part)}; height: ${css(20 + part)} }
            .outer { position: absolute; overflow: hidden; left: 0; top: 0; width: ${css(28.5)}; height: ${css(28.5)} }
            .scroller { position: absolute; overflow: scroll; scrollbar-width: none; inset: 0 }
            .long { position: relative; width: 200px; height: 200px }
            .child { position: absolute; ${inner} }
          </style>${before}<div class="clip" style="${clip}"><div class="child"></div></div>${after}`);
        if (scroll) await page.locator('.scroller').evaluate((box, to) => box.scrollTo(to, to), scroll / scale);
        const image = PNG.sync.read(await page.screenshot());
        const red = (x: number, y: number) => {
          const i = (y * image.width + x) * 4;
          return image.data[i]! > 200 && image.data[i + 1]! < 60 && image.data[i + 2]! < 60;
        };
        const middle = 21;
        const span = (at: (d: number) => boolean) => {
          const hits = Array.from({ length: 60 }, (_, d) => d).filter(at);
          return hits.length === 0 ? 'none' : `${hits[0]}..${hits.at(-1)! + 1}`;
        };
        shown.push(
          `${child === 'large' ? 'clip' : 'child'} ${span((d) => red(d, middle))} ${span((d) => red(middle, d))}`,
        );
      }
      console.log(`${scale} ${name} ${part}: ${shown.join(' ')}`);
    }
  await browser.close();
}
