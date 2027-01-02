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
let seed = Number(process.env.SEED ?? 1720); const N = Number(process.env.N ?? 200);
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
// Random pages: boxes that blur, one to three deep, with rows of text in each of them and behind them. `b` = 0 takes one blur away; `m` moves all letters.
for (let i = 0; i < N; i++) {
  const dark = rnd() < 0.3, one = (dark ? pick(['#ffffff', '#cccccc', '#80d0ff']) : pick(['#1d1d1f', '#808080', '#c00020', '#0060d0'])), ink = () => (rnd() < 0.95 ? one : '#808080'); let blurs = 0;
  const text = (): string => { const size = pick([13, 17, 22]), left = pick([8, 16, 60, 140]), top = pick([0, 6, 12]), step = pick([24, 28]), n = pick([1, 5, 9]), weight = pick([400, 400, 700]), color = ink();
    return Array.from({ length: n }, (_, k) => `<p style="margin:0;position:absolute;left:${left}px;top:${top + k * step}px;margin-left:MOVEpx;white-space:nowrap;color:${color};font:${weight} ${size}px/${size + 5}px B;text-rendering:geometricPrecision">${pick(['Row of a list with some words in it', 'A title', 'More words, and some more of them'])}</p>`).join(''); };
  const layer = (d: number): string => { const own = rnd() < (d ? 0.85 : 0.95);
    const css = [`position:absolute;left:${pick([0, 0, 20])}px;top:${pick([0, 0, 30])}px;width:${pick([400, 400, 260])}px;height:${d ? pick([60, 90, 140]) : pick([240, 240, 180])}px`, pick(['', 'background:#ffffffb8', 'background:#fff6', 'background:#0006', 'background:#8080804d', 'background:#000000b8']),
      own ? `backdrop-filter:blur(@${blurs++}:${pick([2, 2, 4, 8, 20])}@)${pick(['', '', '', ' saturate(1.8)', ' brightness(.9)'])}` : '', pick(['', '', '', '', 'opacity:.9', 'opacity:.6', 'border-radius:16px', 'overflow:hidden', 'will-change:transform', 'filter:saturate(1.2)'])].join(';');
    return `<div style="${css}">${rnd() < 0.35 || !d ? text() : ''}${d < 2 && rnd() < (d ? 0.4 : 1) ? layer(d + 1) : ''}${d === 0 && rnd() < 0.3 ? layer(1) : ''}</div>`; };
  const html = (dark ? box('background:#1c1c1e') : '') + (rnd() < 0.6 ? text() : '') + layer(0), gone = Math.floor(rnd() * blurs);
  shapes[`${process.env.SEED ?? 1720}/${i}`] = (b, m) => html.replaceAll('MOVE', String(m)).replace(/@(\d+):(\d+)@/g, (_, k, r) => `${!b && +k === gone ? 0 : r}px`);
}
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number); const bad: any = { errors: 0, parentFailsEqual: 0, equalFails: 0, movedOkParent: 0, movedNeeds: 0, movedFailsOld: 0, movedFailsNew: 0, seen: 0, missParent: 0, missOld: 0, missNew: 0,  worse: 0, lost: 0, rows: 0 };
for (const [k, [name, page]] of Object.entries(shapes).entries()) { if (k % parts !== part) continue;
  const nat = [await snap(WP, page(1, 0), false), await snap(WP, page(1, 0.125 / S), false), await snap(WP, page(1, 0.25 / S), false), await snap(WP, page(0, 0), false)], out: string[][] = [], ms: number[] = []; let last: any;
  for (const [W, C] of [[WP, CP], [W0, C1], [W1, C1]] as any) { const web = await snap(W, page(1, 0), true); last = web; ms.push(Math.round(web.ms)); out.push(nat.map((a) => judge(C, a, web))); }
  const ok = (t: number, i: number) => out[t][i].startsWith('pass'); const worse = [0, 1, 2].filter((i) => ok(0, i) && !ok(2, i)).length, lost = ok(2, 3) && !ok(1, 3); bad.rows++; if (!ok(0, 0)) bad.parentFailsEqual++; if (!ok(2, 0)) bad.equalFails++; for (const i of [1, 2]) if (ok(0, i)) { bad.movedOkParent++; if (judge({ ...C1, textAA: () => undefined }, nat[i], last).startsWith('FAIL')) bad.movedNeeds++; if (!ok(1, i)) bad.movedFailsOld++; if (!ok(2, i)) bad.movedFailsNew++; }
  const strict = judge({ ...C1, textAA: () => undefined }, nat[3], last); if (strict.startsWith('FAIL')) { bad.seen++; if (ok(0, 3)) bad.missParent++; if (ok(1, 3)) bad.missOld++; if (ok(2, 3)) bad.missNew++; } bad.worse += worse; bad.lost += +lost;
  if (worse || lost || (strict.startsWith('FAIL') && ok(2, 3))) console.log(`${S}x ${name} strict ${strict} | ${out.map((o) => o.join(' , ')).join(' | ')} | ${ms.join(' ')}${worse ? ' WORSE' : ''}${lost ? ' LOST' : ''}${ok(2, 3) ? ' MISSED' : ''}${process.env.HTML ? '\n' + page(1, 0) : ''}`); }
console.log('NEST', S, JSON.stringify(bad)); await browser.close();
