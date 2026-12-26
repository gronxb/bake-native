// Chromium's side: does the declaration change a pixel, a box, or the scroll range? node list.mjs <playwright-core> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { pages, all } = JSON.parse(readFileSync(new URL('list-in.json', import.meta.url), 'utf8'));
const { chromium } = await import(pathToFileURL(`${process.argv[2]}/index.mjs`).href);
const browser = await chromium.launch({ headless: true });
const view = '.v { display: flex; flex-direction: column; box-sizing: border-box } @keyframes zz { from { opacity: 0 } to { opacity: 1 } }';
const body = (text) => `<div id="root"><div class="v k first" style="background-color: #dddddd">${text}</div><div class="v k busy" style="flex: 1; min-height: 10px; background-color: #00aa00"></div><div class="v k busy" style="height: 25%; background-color: #aa00aa"></div><div class="v k" style="position: absolute; right: 0; bottom: 0; width: 10px; height: 10px; background-color: #0000aa"></div><div class="v k tall" style="background-color: #aaaa00"></div></div>`;
const look = async (page, base, rule) => {
  await page.setContent(`<!doctype html><html><head><style>${view}</style><style>${base}</style><style>${rule}</style></head><body>${body(base.includes('.busy') ? 'Two words' : 'Two words and 0123456789 of text that wraps into lines')}</body></html>`);
  const geo = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.k')].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(2)).join(' '); });
    const s = document.scrollingElement; s.scrollTop = 1e5; const range = `${s.scrollWidth}x${s.scrollHeight}@${s.scrollTop}`; s.scrollTop = 0; return { boxes: boxes.join(' / '), range };
  });
  return { ...geo, pixels: createHash('sha1').update(await page.screenshot({ animations: 'allow' })).digest('hex') };
};
const run = async (jobs) => {
  const page = await (await browser.newContext({ viewport: { width: 280, height: 160 }, deviceScaleFactor: 1 })).newPage();
  const bases = {}; for (const [name, base] of Object.entries(pages)) bases[name] = await look(page, base, '');
  const out = [];
  for (const j of jobs) { const now = await look(page, j.base, `${j.el} { ${j.decl} }`), was = bases[j.page]; out.push({ page: j.page, el: j.el, decl: j.decl, boxes: now.boxes !== was.boxes, pixels: now.pixels !== was.pixels, range: now.range !== was.range, now: now.boxes, to: now.range }); }
  return out;
};
const n = 4, parts = await Promise.all(Array.from({ length: n }, (_, i) => run(all.filter((_, k) => k % n === i))));
writeFileSync(process.argv[3], JSON.stringify({ chromium: browser.version(), rows: parts.flat() }));
console.log('Chromium', browser.version(), parts.flat().length, 'rows');
await browser.close();
