// The same paragraphs in Chromium at scale 3: the baseline of each line in device px from the top of its row, and its ink rows.
// Command: PW=<path of playwright> node benchmarks/text-mount/picture/chromium.mjs [folder for the pictures]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { classOf, FONT, heightOf, insideClassOf, PAGES, WIDTH } from './rows.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PW);
const font = readFileSync(new URL('../../../packages/core/fonts/Geist-Variable.ttf', import.meta.url)).toString('base64');
const app = readFileSync(new URL('./App.tsrx', import.meta.url), 'utf8');
const rules = app.slice(app.indexOf('<style>') + 7, app.indexOf('</style>')); // one place for the rules of both sides
const S = 3;

const browser = await chromium.launch({ args: [`--force-device-scale-factor=${S}`] });
console.log(`Chromium ${browser.version()}, scale ${S}, device px from the top of the row`);
for (const [page, rows] of Object.entries(PAGES)) {
  const tab = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: S });
  const html = rows.map((r) => {
    const [before, inner, after] = r.text;
    const inside = r.inside ? `<span class="${insideClassOf(r.inside)}">${inner}</span>${after}` : '';
    return `<div style="height:${heightOf(r)}px"><div class="${classOf(r)}" style="width:${WIDTH}px;font-size:${FONT}px">${before}${inside}</div></div>`;
  });
  await tab.setContent(`<!doctype html><style>@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/ttf;base64,${font})}
body{margin:8px;background:#fff}${rules}#mark{position:absolute;left:0;top:800px}#mark i{display:inline-block;width:0;height:0}</style>
<main>${html.join('')}</main><div id="mark" class="text"></div>`);
  await tab.evaluate(() => Promise.all(['15px Geist', '700 15px Geist'].map((f) => document.fonts.load(f))));
  const seen = await tab.evaluate((S) => {
    const mark = document.querySelector('#mark'), range = document.createRange(), known = {};
    // From the top of a text's rectangle to its baseline: a box of height 0 stands on the baseline.
    const ascent = (size, weight) => (known[size + weight] ??= (() => {
      mark.style.fontSize = size; mark.style.fontWeight = weight; mark.innerHTML = 'x<i></i>';
      range.selectNodeContents(mark.firstChild);
      return mark.lastChild.getBoundingClientRect().bottom - range.getBoundingClientRect().top;
    })());
    const all = [...document.querySelectorAll('main > div')].map((row) => {
      const box = row.getBoundingClientRect(), text = row.firstChild, shown = text.getBoundingClientRect(), found = new Set();
      const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const css = getComputedStyle(walk.currentNode.parentElement), up = ascent(css.fontSize, css.fontWeight);
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects()) if (r.top + up < shown.bottom + 8) found.add(Math.round((r.top + up - box.top) * S * 64) / 64);
      }
      return { top: box.top * S, room: box.height * S, height: +(shown.height * S).toFixed(3), base: [...found].sort((a, b) => a - b) };
    });
    mark.remove();
    return all;
  }, S);
  const shot = await tab.screenshot(process.argv[2] ? { path: join(process.argv[2], `chromium-${page}.png`) } : {});
  const ink = await tab.evaluate(async ([src, rows]) => {
    const image = new Image(); image.src = 'data:image/png;base64,' + src; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const pen = canvas.getContext('2d'); pen.drawImage(image, 0, 0);
    return rows.map(({ top, room }) => {
      const { data } = pen.getImageData(0, top, image.width, room), out = []; let from = -1;
      for (let y = 0; y <= room; y++) {
        let dark = false;
        for (let x = 0; y < room && x < image.width && !dark; x++) dark = data[(y * image.width + x) * 4] < 128;
        if (dark && from < 0) from = y;
        if (!dark && from >= 0) { out.push(`${from}-${y - 1}`); from = -1; }
      }
      return out;
    });
  }, [shot.toString('base64'), seen]);
  rows.forEach((r, i) => console.log(`${page} | ${r.name}${r.wrongUntil ? ` (native is wrong until ${r.wrongUntil})` : ''} | height ${seen[i].height} | baselines ${seen[i].base.slice(0, r.clamp ? 4 : undefined).join(' ')} | ink ${ink[i].join(' ')}`));
}
await browser.close();
