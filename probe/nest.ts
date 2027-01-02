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
for (const color of ['#1d1d1f', '#808080', '#ffffff']) { const page = color === '#ffffff' ? box('background:#1c1c1e') : '';
  for (const [name, sheet] of [['clear', ''], ['grey', 'background:#8080804d;'], ['dark', 'background:#0006;']]) for (const [tint, r] of [['.72', 20], ['.4', 8], ['.9', 20], ['.4', 2]] as const)
    shapes[`${color} sheet ${name}, header ${tint} blur ${r}`] = (b, m) => page + box(sheet + blur(1, 20), rows(m, color) + `<div style="position:absolute;left:0;top:0;right:0;height:90px;background:rgba(${page ? '0,0,0' : '255,255,255'},${tint});${blur(b, r)}"></div>`); }
shapes['plain page, header .72 blur 20'] = (b, m) => rows(m, '#1d1d1f') + `<div style="position:absolute;left:0;top:0;right:0;height:90px;background:rgba(255,255,255,.72);${blur(b, 20)}"></div>`;
shapes['plain page, header clear blur 2'] = (b, m) => rows(m, '#1d1d1f') + `<div style="position:absolute;left:0;top:0;right:0;height:90px;${blur(b, 2)}"></div>`;
shapes['rows below the sheet, header in it blur 2'] = (b, m) => rows(m, '#1d1d1f') + box(blur(b, 2), `<div style="position:absolute;left:0;top:0;right:0;height:90px;background:#fff6;${blur(1, 2)}"></div>`);
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number); const bad = { worse: 0, lost: 0, rows: 0 };
for (const [k, [name, page]] of Object.entries(shapes).entries()) { if (k % parts !== part) continue;
  const nat = [await snap(WP, page(1, 0), false), await snap(WP, page(1, 0.125 / S), false), await snap(WP, page(1, 0.25 / S), false), await snap(WP, page(0, 0), false)], out: string[][] = [], ms = [];
  for (const [W, C] of [[WP, CP], [W0, C1], [W1, C1]] as any) { const web = await snap(W, page(1, 0), true); ms.push(Math.round(web.ms)); out.push(nat.map((a) => judge(C, a, web))); }
  const ok = (t: number, i: number) => out[t][i].startsWith('pass'); const worse = [0, 1, 2].filter((i) => ok(0, i) && !ok(2, i)).length, lost = ok(2, 3) && !ok(1, 3); bad.rows++; bad.worse += worse; bad.lost += +lost;
  console.log(`${S}x ${name} | ${out.map((o) => o.join(' , ')).join(' | ')} | ${ms.join(' ')}${worse ? ' WORSE' : ''}${lost ? ' LOST' : ''}`); }
console.log('NEST', S, JSON.stringify(bad)); await browser.close();
