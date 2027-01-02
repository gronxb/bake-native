// Which shapes show sharp letters, and what each tool says: node sp.ts
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import * as W1 from './web.ts'; import * as W0 from './web.head.ts'; import * as WP from './web.base1720.ts';
import { comparePixelsAttributed, TEXT_AA, textAA } from './compare.ts'; import * as CP from './compare.base1720.ts';
const dir = mkdtempSync(`${process.env.TMPDIR}/sp`), data = (w) => readFileSync(new URL(`fonts/BakeParitySans-${w}.ttf`, import.meta.url)).toString('base64');
const face = `@font-face{font-family:B;font-weight:400;src:url(data:font/ttf;base64,${data('Regular')})}@font-face{font-family:B;font-weight:700;src:url(data:font/ttf;base64,${data('Bold')})}`;
const S = Number(process.env.SCALE ?? 1);
const browser = await chromium.launch({ args: W1.chromiumArgs(S) });
let n = 0;
const snap = async (W, html, full) => { const d = `${dir}/${n++}`; mkdirSync(d); writeFileSync(`${d}/index.html`, `<!doctype html><style>${face}</style><body style="margin:0;background:white"><div id="root"><div style="position:relative;height:110px;overflow:hidden">${html}</div></div></body>`);
  const t = performance.now(); const dump = await W.chromiumSnap({ webDir: d, width: 600, height: 110, scale: S, scheme: 'light', png: d + '.png', pngNoText: full ? d + '-n.png' : undefined, json: d + '.json', browser }); return { png: d + '.png', nt: d + '-n.png', dump, ms: performance.now() - t }; };
const judge = (C, a, web) => { const nodes = web.dump.nodes.map((q) => ({ ...q, role: q.text || q.ownText ? 'text' : 'view' })), host = { source: 'windows', viewport: web.dump.viewport, nodes };
  const text = C.textAA(a.png, web.png, web.nt, S, host, web.dump, TEXT_AA.windows, { platform: 'windows' });
  const r = C.comparePixelsAttributed(a.png, web.png, dir + '/diff.png', S, host, web.dump, [], undefined, text); return r.ok ? 'pass' : 'FAIL'; };
const fill = 'position:absolute;inset:0;', t = (m) => `<p style="margin:0;position:absolute;left:10px;top:30px;white-space:nowrap;color:#1d1d1f;font:18px/26px B;text-rendering:geometricPrecision;margin-left:${m}px">Text behind a panel that blurs, and some more words of it</p>`;
const box = (c, i = '') => `<div style="${fill}${c}">${i}</div>`;
const g = (r, o = '') => (b) => `backdrop-filter:blur(${b ? r : 0}px)${o};`;
const shapes: Record<string, (b: boolean, m: number) => string> = {};
for (const r of [2, 6, 12]) {
  const f = g(r);
  for (const o of [1, 0.99, 0.97, 0.95, 0.92, 0.9, 0.8, 0.5]) shapes[`opacity ${o} blur ${r}`] = (b, m) => t(m) + box(`background:#fff6;${f(b)}opacity:${o}`);
  shapes[`group clear, opacity .5, blur ${r}`] = (b, m) => box('opacity:.5', t(m) + box(f(b)));
  shapes[`group clear, opacity .99, blur ${r}`] = (b, m) => box('opacity:.99', t(m) + box(f(b)));
  shapes[`group clear, opacity .99, tint, blur ${r}`] = (b, m) => box('opacity:.99', t(m) + box('background:#fff6;' + f(b)));
  shapes[`group white, opacity .5, blur ${r}`] = (b, m) => box('opacity:.5;background:#fff', t(m) + box(f(b)));
  shapes[`filter opacity .5 blur ${r}`] = (b, m) => t(m) + box(f(b) + 'background:#fff6;filter:opacity(.5)');
  shapes[`list opacity .5 blur ${r}`] = (b, m) => t(m) + box(g(r, ' opacity(.5)')(b) + 'background:#fff6');
  shapes[`mask fade blur ${r}`] = (b, m) => t(m) + box(f(b) + 'mask-image:linear-gradient(90deg,#000,#0000)');
  shapes[`radius 30 blur ${r}`] = (b, m) => t(m) + `<div style="position:absolute;left:30px;top:20px;width:300px;height:46px;border-radius:23px;${f(b)}"></div>`;
  shapes[`clip-path circle blur ${r}`] = (b, m) => t(m) + `<div style="position:absolute;left:30px;top:0;width:300px;height:100px;clip-path:ellipse(50% 30%);${f(b)}"></div>`;
  shapes[`fractional box blur ${r}`] = (b, m) => t(m) + `<div style="position:absolute;left:30.5px;top:39.5px;width:300px;height:46px;${f(b)}"></div>`;
  shapes[`two boxes, .5 below 1, blur ${r}`] = (b, m) => t(m) + box(f(b) + 'opacity:.5') + box(f(b));
  shapes[`two boxes, both .5, blur ${r}`] = (b, m) => t(m) + box(f(b) + 'opacity:.5') + box(f(b) + 'opacity:.5');
}
const q = (x) => x / S; let out = 0;
console.log('shape | parent none 1/8 1/4 | head none 1/8 1/4 | new none 1/8 1/4 | ms head new');
for (const [name, page] of Object.entries(shapes)) {
  const [none, e, f] = [await snap(WP, page(false, 0), false), await snap(WP, page(true, q(1 / 8)), false), await snap(WP, page(true, q(1 / 4)), false)];
  const row = [], ms = [];
  for (const [W, C] of [[WP, CP], [W0, { textAA, comparePixelsAttributed }], [W1, { textAA, comparePixelsAttributed }]] as any) { const web = await snap(W, page(true, 0), true); ms.push(Math.round(web.ms)); row.push([web, none, e, f].map((a) => judge(C, a, web)).join(' ')); }
  const worse = ['', ''].map((_, i) => i).filter((i) => row[0].split(' ')[2 + i] === 'pass' && row[2].split(' ')[2 + i] === 'FAIL').length;
  const lost = row[1].split(' ')[1] === 'FAIL' && row[2].split(' ')[1] === 'pass';
  console.log(`${name} | ${row.join(' | ')} | ${ms.slice(1).join(' ')}${worse ? ' WORSE' : ''}${lost ? ' LOST' : ''}`);
}
await browser.close();
