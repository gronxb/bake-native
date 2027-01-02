// A box that blurs in a box that blurs: node nest.ts ; each row: parent, 8cdfe97f, new
import { chromium } from 'playwright'; import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import * as W1 from './web.ts'; import * as W0 from './web.8cdf.ts'; import * as WP from './web.base1720.ts';
import * as C1 from './compare.ts'; import * as CP from './compare.base1720.ts';
const dir = mkdtempSync(`${process.env.TMPDIR}/ne`), face = `@font-face{font-family:B;src:url(data:font/ttf;base64,${readFileSync(new URL('fonts/BakeParitySans-Regular.ttf', import.meta.url)).toString('base64')})}`;
const S = Number(process.env.SCALE ?? 1), browser = await chromium.launch({ args: W1.chromiumArgs(S) }); let n = 0;
const snap = async (W: any, html: string, full: boolean) => { const d = `${dir}/${n++}`; mkdirSync(d); writeFileSync(`${d}/index.html`, `<!doctype html><style>${face}</style><body style="margin:0;background:white"><div id="root"><div style="position:relative;height:240px;overflow:hidden">${html}</div></div></body>`);
  const t = performance.now(), dump = await W.chromiumSnap({ webDir: d, width: 400, height: 240, scale: S, scheme: 'light', png: d + '.png', pngNoText: full ? d + '-n.png' : undefined, json: d + '.json', browser }); return { png: d + '.png', nt: d + '-n.png', dump, ms: performance.now() - t }; };
const judge = (C: any, a: any, web: any) => { const nodes = web.dump.nodes.map((q: any) => ({ ...q, role: q.text || q.ownText ? 'text' : 'view' })), host: any = { source: 'windows', viewport: web.dump.viewport, nodes };
  const r = C.comparePixelsAttributed(a.png, web.png, dir + '/diff.png', S, host, web.dump, [], undefined, C.textAA(a.png, web.png, web.nt, S, host, web.dump, C.TEXT_AA.windows, { platform: 'windows' })); return (r.ok ? 'pass ' : 'FAIL ') + r.diffPixels; };
const rows = (m: number, color: string) => Array.from({ length: 9 }, (_, i) => `<p style="margin:0;position:absolute;left:${16 + m}px;top:${8 + i * 24}px;white-space:nowrap;color:${color};font:17px/22px B;text-rendering:geometricPrecision">Row ${i + 1} of a list with some words in it</p>`).join('');
type P = (b: number, m: number) => string; const shapes: Record<string, P> = {};
const box = (css: string, inner = '') => `<div style="position:absolute;inset:0;${css}">${inner}</div>`, blur = (b: number, r: number) => `backdrop-filter:blur(${b ? r : 0}px);`;
const face2 = 'font:18px/26px B;color:#1d1d1f;white-space:nowrap;text-rendering:geometricPrecision;position:absolute;left:10px;margin:0;';
for (const r of [2, 6, 12]) for (const o of [1, .99, .97, .96, .95, .94, .92, .9]) for (const tint of ['#fff6', '#0001', 'none']) {
  const c = (b: number) => `background:${tint};${blur(b, r)}opacity:${o};`;
  shapes[`between ${tint} blur ${r} opacity ${o}`] = (b, m) => `<p style="${face2}top:38px;margin-left:${m}px">Text behind it</p>` + box(c(b), `<p style="${face2}top:0;line-height:52px">First line of it<br>Second line of it</p>`);
  shapes[`rows bold ${tint} blur ${r} opacity ${o}`] = (b, m) => rows(m, '#1d1d1f').replaceAll('17px/22px', '700 17px/22px') + box(c(b));
}
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number); const bad: any = { same: 0, fewer: 0, more: 0,  worse: 0, lost: 0, rows: 0 };
for (const [k, [name, page]] of Object.entries(shapes).entries()) { if (k % parts !== part) continue;
  const nat = [await snap(WP, page(1, 0), false), await snap(WP, page(1, 0.125 / S), false), await snap(WP, page(1, 0.25 / S), false), await snap(WP, page(0, 0), false)], out: string[][] = [], ms = [];
  for (const [W, C] of [[WP, CP], [W0, C1], [W1, C1]] as any) { const web = await snap(W, page(1, 0), true); ms.push(Math.round(web.ms)); out.push(nat.map((a) => judge(C, a, web))); }
  const ok = (t: number, i: number) => out[t][i].startsWith('pass'); const worse = [0, 1, 2].filter((i) => ok(0, i) && !ok(2, i)).length, lost = ok(2, 3) && !ok(1, 3); bad.rows++; const px = (t: number) => Number(out[t][3].split(' ').pop()); px(1) === px(2) ? bad.same++ : px(2) < px(1) ? bad.fewer++ : bad.more++; bad.worse += worse; bad.lost += +lost;
  if (out[1].join() !== out[2].join() || worse || lost) console.log(`${S}x ${name} | ${out.map((o) => o.join(' , ')).join(' | ')} | ${ms.join(' ')}${worse ? ' WORSE' : ''}${lost ? ' LOST' : ''}`); }
console.log('NEST', S, JSON.stringify(bad)); await browser.close();
