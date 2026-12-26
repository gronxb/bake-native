// Writes Chromium's answers into page-root-chromium.txt, which ../page_root.rs reads.
//   node page-root-chromium.mjs <directory of the playwright-core package>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const file = new URL('page-root-chromium.txt', import.meta.url);
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 280, height: 160 }, deviceScaleFactor: 1 });
const page = await context.newPage();
// The three declarations of <View>, on a div.
const view = '.v { display: flex; flex-direction: column; box-sizing: border-box }';
const lines = readFileSync(file, 'utf8').split('\n').filter((line) => !line.startsWith('//!'));
const out = [
  `//! Chromium ${browser.version()}, headless, window 280 x 160 at a scale of 1, written by page-root-chromium.mjs.`,
  '//! page rules | styles of the children of #root, > of the child in one | x y width height of each child | height the page scrolls over',
];
for (const line of lines) {
  if (!line || line.startsWith('//')) {
    out.push(line);
    continue;
  }
  const [css, kids] = line.split(' | ');
  const divs = kids.split(' / ').map((kid) => {
    const [style, inner] = kid.split(' > ');
    return `<div class="v k" style="${style}">${inner ? `<div class="v" style="${inner}"></div>` : ''}</div>`;
  });
  await page.setContent(
    `<!doctype html><html><head><style>${view}</style><style>${css}</style></head><body><div id="root">${divs.join('')}</div></body></html>`,
  );
  const [rects, height] = await page.evaluate(() => [
    [...document.querySelectorAll('.k')].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(3)).join(' ');
    }),
    document.documentElement.scrollHeight,
  ]);
  out.push([css, kids, rects.join(' / '), height].join(' | '));
}
await browser.close();
writeFileSync(file, out.join('\n'));
