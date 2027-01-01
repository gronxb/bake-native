// Writes Chromium's answers into container-rooms-chromium.txt, which ../container_rooms.rs reads.
//   node container-rooms-chromium.mjs <directory of the playwright-core package>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 480 }, deviceScaleFactor: 1 });
const styles =
  '.c { container-type: inline-size } .block { display: block } .ib { display: inline-block } .flex { display: flex } .if { display: inline-flex } .grid { display: grid } .row { flex-direction: row } .half { width: 160px } .out { position: absolute } .grow { flex-grow: 1 } .nowrap { white-space: nowrap } .mid { justify-items: center } .clip { overflow: hidden } .edge { padding: 0 3px 0 30px } .two { grid-template-columns: 1fr 1fr } .fr { grid-template-columns: 1fr } .zero { grid-template-columns: minmax(0, 1fr) } .least { grid-template-columns: minmax(30px, 1fr) } .autos { grid-template-columns: auto auto } .fill { grid-template-columns: repeat(auto-fill, 40px) } .areas { grid-template: "a b" / auto 60px } .last > :last-child { grid-column: 2 } .across { grid-auto-flow: column }';
// <View>, a <Text> in it and a <Text> in a <Text>.
const base =
  'body { margin: 0; display: flex; flex-direction: column } div { display: flex; flex-direction: column; box-sizing: border-box } span { display: inline } body > span, div > span { display: block }';
const widths = [1, 25, 100, 200];
const asks = widths.map((width, i) => `@container (min-width: ${width}px) { .p${i} { color: red } }`).join(' ');
const outer = ['v', 'v row', 'v half', 'v if', 't', 't flex', 't flex half', 't ib'];
const middle = ['t', 't block', 't ib', 't flex', 't grid', 't if', 't c flex', 't out block', 't out block half', 't block grow'];
const between = ['', 't flex', 't c ib', 't block'];
const boxes = ['block', 'ib', 'flex', 'if'];
// What stands before the container in the second box: a text, or a box with a text.
const texts = ['', 'ends ', 'ends ends ends ends ', 't:ends ends ends ends', 't clip:ends', 't edge:a b', 't half:ends', 't c:ends', 't flex:ends ends'];
// A grid is as wide as its parent says, and its column not narrower than the longest word. So is a box that fits its content.
const columns = ['t grid', 't c grid', 't c grid nowrap', 't c grid mid', 't c grid half', 'v grid', 'v c grid', 't ib', 't if', 't out block'];
// A grid that says its columns.
const tracks = ['t grid two', 't c grid two', 't c grid fr', 't c grid zero', 't c grid least', 't grid autos', 't c grid autos', 't c grid fill', 't c grid areas', 't c grid last', 't grid across', 't c grid across'];
const pages = [
  ...outer.flatMap((a) => middle.flatMap((b) => between.map((c) => [a, b, c, 2]))),
  ...['v', 't', 't flex', 't c flex', 't flex + t c ib', 't flex half + t c block'].flatMap((a) => columns.flatMap((b) => ['', 't grid', 't c grid', 't flex', 't block'].map((c) => [a, b, c, texts.length]))),
  ...['v', 't flex', 't c flex'].flatMap((a) => tracks.flatMap((b) => ['', 't grid', 't block'].map((c) => [a, b, c, texts.length]))),
];
const open = (kind, text = '') => {
  const [tag, ...classes] = kind.split(' ');
  return [`<${tag === 'v' ? 'div' : 'span'} class="${classes.join(' ')}">${text}`, `</${tag === 'v' ? 'div' : 'span'}>`];
};
const parts = widths.map((_, i) => `<span class="p${i}">w</span>`).join('');
const out = [
  `//! Chromium ${browser.version()}, headless, window 320 x 480 at a scale of 1, written by container-rooms-chromium.mjs.`,
  `//! ${styles}`,
  '//! the box in the page, or two (+) | the one in it | another one in that, or none | the widest of 1, 25, 100 and 200px that the container in them has, as',
  '//! a count: for the container as block, ib, flex and if, first alone, then with a text before it in the second box: ends | ends ends ends ends,',
  '//! and for some rows also with a box: t:ends ends ends ends | t clip:ends | t edge:a b | t half:ends | t c:ends | t flex:ends ends',
];
for (const [a, b, c, count] of pages) {
  const counts = texts.slice(0, count).map(() => '');
  for (const [i, text] of texts.slice(0, count).entries()) {
    const [kind, words] = text.includes(':') ? text.split(':') : ['', text];
    const beside = kind ? open(kind, words).join('') : words;
    for (const box of boxes) {
      const around = [...a.split(' + ').map((kind) => open(kind)), open(b, beside), ...(c ? [open(c)] : []), open(`t c ${box}`)];
      const html = around.map(([start]) => start).join('') + parts + around.map(([, end]) => end).reverse().join('');
      await page.setContent(`<!doctype html><style>${base} ${styles} ${asks}</style>${html}`);
      counts[i] += await page.evaluate(() => [0, 1, 2, 3].filter((i) => getComputedStyle(document.querySelector(`.p${i}`)).color === 'rgb(255, 0, 0)').length);
    }
  }
  out.push(`${a} | ${b} | ${c} | ${counts.join(' ')}`);
}
await browser.close();
writeFileSync(new URL('container-rooms-chromium.txt', import.meta.url), `${out.join('\n')}\n`);
