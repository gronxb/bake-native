// Writes Chromium's answers into container-rooms-chromium.txt, which ../container_rooms.rs reads.
//   node container-rooms-chromium.mjs <directory of the playwright-core package>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 480 }, deviceScaleFactor: 1 });
const styles =
  '.c { container-type: inline-size } .block { display: block } .ib { display: inline-block } .flex { display: flex } .if { display: inline-flex } .grid { display: grid } .row { flex-direction: row } .half { width: 160px } .out { position: absolute } .grow { flex-grow: 1 }';
// <View>, a <Text> in it and a <Text> in a <Text>.
const base =
  'body { margin: 0; display: flex; flex-direction: column } div { display: flex; flex-direction: column; box-sizing: border-box } span { display: inline } body > span, div > span { display: block }';
const widths = [1, 25, 100, 200];
const asks = widths.map((width, i) => `@container (min-width: ${width}px) { .p${i} { color: red } }`).join(' ');
const outer = ['v', 'v row', 'v half', 'v if', 't', 't flex', 't flex half', 't ib'];
const middle = ['t', 't block', 't ib', 't flex', 't grid', 't if', 't c flex', 't out block', 't out block half', 't block grow'];
const between = ['', 't flex', 't c ib', 't block'];
const boxes = ['block', 'ib', 'flex', 'if'];
const open = (kind, text = '') => {
  const [tag, ...classes] = kind.split(' ');
  return [`<${tag === 'v' ? 'div' : 'span'} class="${classes.join(' ')}">${text}`, `</${tag === 'v' ? 'div' : 'span'}>`];
};
const parts = widths.map((_, i) => `<span class="p${i}">w</span>`).join('');
const out = [
  `//! Chromium ${browser.version()}, headless, window 320 x 480 at a scale of 1, written by container-rooms-chromium.mjs.`,
  `//! ${styles}`,
  '//! the box in the page | the one in it | another one in that, or none | the widest of 1, 25, 100 and 200px that the container in them has, as',
  '//! a count: for the container as block, ib, flex and if, first alone, then with the word "ends" before it in the second box',
];
for (const a of outer) {
  for (const b of middle) {
    for (const c of between) {
      const counts = [];
      for (const text of ['', 'ends ']) {
        for (const box of boxes) {
          const around = [open(a), open(b, text), ...(c ? [open(c)] : []), open(`t c ${box}`)];
          const html = around.map(([start]) => start).join('') + parts + around.map(([, end]) => end).reverse().join('');
          await page.setContent(`<!doctype html><style>${base} ${styles} ${asks}</style>${html}`);
          const holds = await page.evaluate(() => [0, 1, 2, 3].filter((i) => getComputedStyle(document.querySelector(`.p${i}`)).color === 'rgb(255, 0, 0)').length);
          counts.push(holds);
        }
      }
      out.push(`${a} | ${b} | ${c} | ${counts.slice(0, 4).join('')} ${counts.slice(4).join('')}`);
    }
  }
}
await browser.close();
writeFileSync(new URL('container-rooms-chromium.txt', import.meta.url), `${out.join('\n')}\n`);
