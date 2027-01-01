// node chrome-page.mjs <out>: pages with each pair of `overflow` on html and body. One line for each page, in the order of rv_page.rs.
import { createRequire } from 'node:module'; import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(process.env.PWREQ)('playwright');
const b = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) }); console.log('Chromium', b.version());
const page = await b.newPage({ viewport: { width: 280, height: 160 } });
await page.setContent('<!doctype html><style>*{scrollbar-width:none}</style><style id=s></style><body><div id=root><div id=k></div></div></body>');
const out = await page.evaluate(() => {
  const W = ['visible', 'clip', 'hidden', 'auto', 'scroll'], base = 'body{margin:0}#root{display:flex;flex-direction:column}';
  const P = { growing: '', full: 'html,body,#root{height:100%}', 'flex column': 'html{display:flex;flex-direction:column;height:100%}', 'flex row': 'html{display:flex;height:100%}', grid: 'html{display:grid;height:100%;grid-template-rows:minmax(auto,1fr)}', 'short body': 'body{height:100px}', margins: 'html{height:100%}#root{margin:20px 0}' };
  const K = { tall: 'height:500px;flex-shrink:0', wide: 'width:600px;height:500px;flex-shrink:0', placed: 'position:absolute;top:0;left:0;width:9px;height:450px' };
  const s = document.getElementById('s'), k = document.getElementById('k'), out = [];
  for (const on of ['html', '#root']) for (const dir of ['ltr', 'rtl']) for (const [pn, p] of Object.entries(P)) for (const [kn, kc] of Object.entries(K)) { k.style.cssText = kc; for (let h = 0; h < 25; h++) for (let o = 0; o < 25; o++) {
    const hw = [W[h / 5 | 0], W[h % 5]], bw = [W[o / 5 | 0], W[o % 5]];
    s.textContent = `${base}${p} html{direction:${dir}} ${on}{overflow:${hw.join(' ')}} body{overflow:${bw.join(' ')}}`;
    const e = document.scrollingElement, to = on !== 'html' || hw.join() === 'visible,visible' ? bw : hw; const scr = w => !['visible', 'clip'].includes(w); // The window: `visible` is `auto` there and `clip` is `hidden`.
    const lock = w => w === 'hidden' || w === 'clip'; const r = k.getBoundingClientRect(), q = document.body.getBoundingClientRect();
    out.push([dir, `${pn} ${on}`, kn, hw.join(' '), bw.join(' '), e.scrollHeight, e.scrollWidth, +(!lock(to[1]) && e.scrollHeight > 160.5), +(!lock(to[0]) && e.scrollWidth > 280.5), r.x, r.y, r.width, r.height, q.height, getComputedStyle(document.body).overflow].join(' | ')); } }
  return out;
});
writeFileSync(process.argv[2], out.join('\n') + '\n'); console.log('pages', out.length);
// The rule above about the finger, with a real wheel: 2 kinds of pages.
if (process.argv[3]) { let bad = 0, n = 0; for (const css of ['', 'html{display:flex;flex-direction:column;height:100%}']) for (const h of ['visible', 'auto', 'auto clip', 'clip auto', 'hidden clip']) for (const o of ['visible', 'auto clip', 'clip auto', 'hidden clip', 'clip hidden', 'scroll clip', 'clip']) {
  await page.setContent(`<!doctype html><style>*{scrollbar-width:none}body{margin:0}#root{display:flex;flex-direction:column}${css} html{overflow:${h}}body{overflow:${o}}</style><body><div id=root><div style="height:500px;width:600px;flex-shrink:0"></div></div></body>`);
  await page.mouse.move(100, 60); await page.mouse.wheel(0, 40); await page.waitForTimeout(60); const y = await page.evaluate(() => [scrollY, document.body.scrollTop, document.scrollingElement.scrollHeight, document.body.getBoundingClientRect().height]); n++; console.log(`wheel ${css ? 'flex' : 'growing'} html ${h} body ${o}: page ${y[0] > 0} body ${y[1] > 0} height ${y[2]} body ${y[3]}`); } }
await b.close();
