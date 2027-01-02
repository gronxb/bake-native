// 3,000 random pages: the real base (web + compare of 883f12d4) against the third version.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import * as cb from './compare.base1720.ts';
import * as cn from './compare.ts';
import * as base from './web.base1720.ts';
import * as head from './web.ts';
import * as prev from './web.head.ts';
const dir = mkdtempSync('/w1720/tmp/p6-');
const browser = await chromium.launch({ args: head.chromiumArgs(1) });
const fill = 'position:absolute;inset:0';
const B = 'backdrop-filter:blur(2px)';
const p = 'margin:0;position:absolute;left:10px;color:#1d1d1f;white-space:nowrap;font:18px/26px Arial;top:10px';
const T = (m = '', extra = '', words = 'Text behind a panel that blurs') => `<p id="t" style="${p};${m}${extra}">${words}</p>`;
const open = (tag: string, css: string, style = 'inset:auto 0 0 auto;margin:0;padding:0;border:0;width:20px;height:10px;background:white', inner = '') =>
  `<style>${tag}::backdrop{${css}}</style><${tag === 'dialog' ? 'dialog' : 'div popover="manual"'} class="L" style="${style}">${inner}</${tag === 'dialog' ? 'dialog' : 'div'}><script>document.currentScript.previousElementSibling.${tag === 'dialog' ? 'showModal' : 'showPopover'}()</script>`;
let id = 0;
// Random pages. Without any blur both dumps must be equal. With blur head may only add cuts / drop overlays.
let seed = Number(process.env.SEED ?? 1720);
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
function page(blur: boolean) {
  const styles: string[] = [];
  let n = 0;
  const el = (d: number): string => {
    const c = 'e' + n++;
    const css = [
      `position:absolute;left:${pick([0, 0, 20, 150])}px;top:${pick([0, 0, 5, 40])}px;width:${pick([600, 600, 300, 40])}px;height:${pick([100, 100, 50])}px`,
      pick(['', 'background:rgba(0,0,0,.1)', 'background:rgba(255,255,255,.4)', 'background:#fff', 'background:rgba(0,90,200,.5)']),
      pick(['', '', 'pointer-events:none', 'pointer-events:auto']), pick(['', '', '', 'opacity:.5', 'border:1px solid red', 'border-radius:8px', 'z-index:1', 'overflow:hidden', 'visibility:hidden']),
      blur && rnd() < 0.35 ? 'backdrop-filter:blur(2px)' : '',
    ].join(';');
    if (rnd() < 0.25) styles.push(`.${c}::${pick(['before', 'after'])}{content:${pick(['""', '""', 'none'])};${fill};${blur && rnd() < 0.6 ? B : 'background:rgba(0,0,0,.05)'}}`);
    const kids = d < 2 ? Array.from({ length: Math.floor(rnd() * 3) }, () => (rnd() < 0.3 ? T('', `;top:${pick([10, 60])}px`, 'On it') : el(d + 1))).join('') : '';
    return `<div class="${c}" style="${css}">${kids}</div>`;
  };
  // Sometimes a text that draws nothing lies over the letters, in a smaller box.
  const unseen = () => (rnd() < 0.3 ? T('', `;top:${pick([12, 14])}px;line-height:${pick([18, 20])}px;${pick(['opacity:0', 'visibility:hidden', 'color:transparent'])}`).replace('id="t" ', '') : '');
  let html = T() + unseen() + Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => el(0)).join('');
  if (rnd() < 0.3) html += open(pick(['dialog', '[popover]']), `background:rgba(0,0,0,${pick(['0', '.1', '.5'])});${blur && rnd() < 0.5 ? B : ''}`);
  return `<style>${styles.join('')}</style><div style="position:relative;height:100px">${html}</div>`;
}

// A text on one or two cards that blur a text behind, with other blurs over parts of it: left, right, top, middle, bottom.
const covers: Record<string, number[]> = { left: [0, 0, 90, 100], right: [300, 0, 300, 100], top: [0, 0, 600, 22], middle: [110, 0, 60, 100], bottom: [0, 60, 600, 40], corner: [0, 0, 120, 34] };
function partly() {
  const at = [0, 1, 2].filter(() => rnd() < 0.45).map(() => pick(Object.keys(covers))), heads = [...new Set(at.length ? at : [pick(Object.keys(covers))])];
  const far = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => T('', `;left:${pick([30, 64, 150, 220])}px;top:${pick([4, 12, 24, 50, 66])}px`, pick(['Words far behind', 'Other words far behind it']))).join('');
  const card = (css: string, inner: string) => `<div style="position:absolute;${css};background:${pick(['rgba(255,255,255,.4)', 'rgba(0,0,0,.1)', 'none'])};${B}">${inner}</div>`;
  const lines = pick([1, 1, 2, 3]);
  const title = `<p class="M" style="${p};top:${pick([2, 10, 20])}px;font-weight:${pick([400, 700])}">${Array.from({ length: lines }, () => 'A title on the card, long enough').join('<br>')}</p>`;
  const cards = pick([() => card('inset:0', title), () => card('left:0;top:0;width:200px;height:100px', '') + card('left:120px;top:0;width:480px;height:100px', '') + title, () => card('inset:0', '') + card('left:0;top:10px;width:400px;height:60px', title), () => far && title])();
  return { html: `<div style="position:relative;height:100px">${far}${cards}${rnd() < 0.3 ? `<p style="${p};top:${pick([6, 14, 26])}px;line-height:16px;${pick(['opacity:0', 'visibility:hidden'])}">A title that nobody sees here</p>` : ''}${heads.map((h) => { const [x, y, w, t] = covers[h]; return `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${t}px;${B}"></div>`; }).join('')}</div>`, heads };
}
const partlyJobs = Array.from({ length: Number(process.env.N ?? 1500) / 2 }, (_, i) => ({ i, ...partly() }));
const N = Number(process.env.N ?? 1500);
const two = await chromium.launch({ args: head.chromiumArgs(2) });
const wrap = (html: string, tall: boolean) => `<!doctype html><body style="margin:0;background:white"><div id="root">${tall ? '<div style="height:300px"></div>' : ''}${html}${tall ? '<div style="height:300px"></div>' : ''}</div></body>`;
async function shoot(web: any, html: string, place: number, noText = true) {
  const site = join(dir, 's' + id++);
  mkdirSync(site);
  writeFileSync(join(site, 'index.html'), wrap(html, place === 1));
  const f = (e: string) => site + e;
  const dump = await web.chromiumSnap({ webDir: site, width: 600, height: 100, scale: place === 2 ? 2 : 1, scheme: 'light', json: f('.json'), png: f('.png'), ...(noText ? { pngNoText: f('-n.png') } : {}), browser: place === 2 ? two : browser, ...(place === 1 ? { innerScroll: { root: [0, 300] } } : {}) });
  return { site, png: f('.png'), no: f('-n.png'), dump };
}
const judge = (c: any, n: any, w: any, dump: any, allow = true) => {
  const host: any = { source: 'windows', viewport: [600, 100], nodes: dump.nodes.map((q: any) => ({ ...q, role: q.text ? 'text' : 'view' })) };
  const t = allow ? c.textAA(n.png, w.png, w.no, dump.scale, host, dump, c.TEXT_AA.windows, { platform: 'windows' }) : undefined;
  return c.comparePixelsAttributed(n.png, w.png, n.site + '-d.png', dump.scale, host, dump, [], undefined, t).ok;
};
const res: Record<string, number> = { plain: 0, plainDiffer: 0, blur: 0, blurDumpDiffers: 0, noted: 0, equalFailsBase: 0, equalFailsNew: 0, equalNewlyFails: 0, missingVisible: 0, missedByBase: 0, missedByNew: 0, missingBaseFailsNewPasses: 0, noLettersFailBase: 0, noLettersFailNew: 0, noLettersBaseFailsNewPasses: 0, sharpMoved: 0, sharpMovedPassBase: 0, sharpMovedNewlyFails: 0, allMovedPassBase: 0, allMovedNewlyFails: 0, errors: 0 };
const notes: string[] = [];
const all = Array.from({ length: 2 * N }, (_, i) => ({ i, html: page(i % 2 === 1) }));
console.log('distinct pages', new Set(all.map((j) => j.html)).size);
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number), jobs = all.filter((j) => (j.i >> 1) % parts === part);
const clean = (d: any) => JSON.stringify({ ...d, nodes: d.nodes.map(({ blurred: _, letters: __, ...n }: any) => n) });
const same = (a: string, b: string) => readFileSync(a).equals(readFileSync(b));
const num = (c: any, n: any, w: any, dump: any) => { const host: any = { source: 'windows', viewport: [600, 100], nodes: dump.nodes.map((q: any) => ({ ...q, role: q.text ? 'text' : 'view' })) }; const t = c.textAA(n.png, w.png, w.no, dump.scale, host, dump, c.TEXT_AA.windows, { platform: 'windows' }); const r = c.comparePixelsAttributed(n.png, w.png, n.site + '-d.png', dump.scale, host, dump, [], undefined, t); return String(JSON.stringify(r, (k, v) => k && typeof v === 'object' && v && Object.keys(v).length > 12 ? undefined : Array.isArray(v) && v.length > 3 ? v.length + ' items' : v)).slice(0, 500); };
const sum = { blur: 0, missing: 0, baseMisses: 0, newMisses: 0, prevMisses: 0, movedFailsNew: 0, movedFailsPrev: 0, caughtWithoutOpacity: 0 };
async function work() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { i, html } = job, place = (i >> 1) % 3; if (i % 2 === 0) continue;
    sum.blur++;
    const h: any = await shoot(head, html, place), b: any = await shoot(base, html, place), v: any = await shoot(prev, html, place);
    const m = await shoot(base, html.replaceAll('blur(2px)', 'blur(0px)'), place, false), q = await shoot(base, html.replaceAll('left:10px', `left:${10 + 0.25 / (place === 2 ? 2 : 1)}px`), place, false);
    const at = `seed ${process.env.SEED} page ${i} place ${place} scale ${place === 2 ? 2 : 1}`, op = [...html.matchAll(/opacity:([.\d]+)/g)].map((x) => x[1]).join(',');
    if (!judge(cn, m, h, h.dump, false)) {
      sum.missing++; if (judge(cb, m, h, b.dump)) sum.baseMisses++; const pv = judge(cn, m, v, v.dump); if (pv) sum.prevMisses++;
      if (judge(cn, m, h, h.dump)) { sum.newMisses++; const full = html.replace(/opacity:\.\d+/g, 'opacity:1'), fh: any = await shoot(head, full, place), fm = await shoot(base, full.replaceAll('blur(2px)', 'blur(0px)'), place, false); const caught = !judge(cn, fm, fh, fh.dump), seen = !judge(cn, fm, fh, fh.dump, false); if (caught) sum.caughtWithoutOpacity++;
        console.log('MISSED', at, '| prev', pv ? 'misses' : 'catches', '| parent', judge(cb, m, h, b.dump) ? 'misses' : 'catches', '| opacities', op || 'none', '| with opacity 1', !seen ? 'no difference' : caught ? 'caught' : 'missed', '\n  new', num(cn, m, h, h.dump), '\n  prev', num(cn, m, v, v.dump), '\n  HTML', html); } }
    if (judge(cb, q, h, b.dump)) { const nf = !judge(cn, q, h, h.dump), pf = !judge(cn, q, v, v.dump); if (nf) sum.movedFailsNew++; if (pf) sum.movedFailsPrev++;
      if (nf) console.log('MOVED', at, '| prev', pf ? 'fails' : 'passes', '| opacities', op || 'none', '\n  parent', num(cb, q, h, b.dump), '\n  new', num(cn, q, h, h.dump), '\n  prev', num(cn, q, v, v.dump), '\n  HTML', html); }
    for (const x of [h, b, v, m, q]) { rmSync(x.site, { recursive: true, force: true }); for (const e of ['.png', '-n.png', '-d.png', '.json']) rmSync(x.site + e, { force: true }); }
  }
}
await Promise.all([work(), work()]);
console.log('SUM15', process.env.SEED, process.env.PART, JSON.stringify(sum)); await browser.close(); await two.close();
