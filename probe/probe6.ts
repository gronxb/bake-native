// 3,000 random pages: the real base (web + compare of 883f12d4) against the third version.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import * as cb from './compare.base1720.ts';
import * as cn from './compare.ts';
import * as base from './web.base1720.ts';
import * as head from './web.ts';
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
async function work() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { i, html } = job, blur = i % 2 === 1, place = (i >> 1) % 3;
    try {
      const h: any = await shoot(head, html, place), b: any = await shoot(base, html, place);
      if (!blur) { res.plain++; if (JSON.stringify(h.dump) !== JSON.stringify(b.dump) || !same(h.png, b.png) || !same(h.no, b.no)) { res.plainDiffer++; notes.push('PLAIN ' + html); } }
      else {
        res.blur++;
        if (clean(h.dump) !== JSON.stringify(b.dump)) { res.blurDumpDiffers++; notes.push('DUMP ' + html); }
        if (h.dump.nodes.some((n: any) => n.blurred)) res.noted++;
        const eb = judge(cb, b, b, b.dump), eh = judge(cn, h, h, h.dump);
        if (!eb) res.equalFailsBase++; if (!eh) res.equalFailsNew++;
        if (eb && !eh) { res.equalNewlyFails++; notes.push('EQUAL place ' + place + ' ' + html); }
        const none = { site: h.site, png: h.no }, nb = judge(cb, none, h, b.dump), nn = judge(cn, none, h, h.dump);
        if (!nb) res.noLettersFailBase++; if (!nn) res.noLettersFailNew++; if (!nb && nn) { res.noLettersBaseFailsNewPasses++; notes.push('LOST ' + html); }
        const m = await shoot(base, html.replaceAll('blur(2px)', 'blur(0px)'), place, false);
        const mb = judge(cb, m, h, b.dump), mn = judge(cn, m, h, h.dump);
        if (!mb && mn) { res.missingBaseFailsNewPasses++; notes.push('LOST ' + html); }
        if (!judge(cn, m, h, h.dump, false)) { res.missingVisible++; if (mb) res.missedByBase++; if (mn) { res.missedByNew++; notes.push('MISSED place ' + place + ' ' + html); } }
        // Letters that no blur changes, a quarter px aside: what passed has to pass.
        const q = await shoot(base, html.replaceAll('left:10px', `left:${10 + 0.25 / (place === 2 ? 2 : 1)}px`), place, false);
        const [W, M, Q] = [h.png, m.png, q.png].map((f: string) => PNG.sync.read(readFileSync(f)));
        for (let k = 0; k < W.data.length; k += 4) if ([0, 1, 2].every((c) => W.data[k + c] === M.data[k + c])) Q.data.copy(W.data, k, k, k + 4);
        writeFileSync(h.site + '-mix.png', PNG.sync.write(W));
        res.sharpMoved++;
        for (const [key, file] of [['sharpMoved', h.site + '-mix.png'], ['allMoved', q.png]]) {
          const x = { site: h.site, png: file };
          if (judge(cb, x, h, b.dump)) { res[key + 'PassBase']++; if (!judge(cn, x, h, h.dump)) { res[key + 'NewlyFails']++; notes.push(key + ' place ' + place + ' ' + html); } }
        }
        rmSync(q.site, { recursive: true }); rmSync(h.site + '-mix.png');
        rmSync(m.site, { recursive: true });
      }
      for (const x of [h, b]) for (const e of ['.png', '-n.png', '-d.png', '.json']) rmSync(x.site + e, { force: true });
    } catch (e: any) { res.errors++; notes.push('ERROR ' + String(e).slice(0, 300) + html); }
  }
}
const pr: Record<string, number> = { pages: 0, equalPassBase: 0, equalNewlyFails: 0, titleMovedPassBase: 0, titleMovedNewlyFails: 0, allHeadsMissingVisible: 0, missedByBase: 0, missedByNew: 0, oneMissingVisible: 0, oneMissedByBase: 0, oneMissedByNew: 0, baseFailsNewPasses: 0, control: 0 };
const myPartly = partlyJobs.filter((j) => j.i % parts === part);
async function workPartly() {
  for (let j = myPartly.shift(); j; j = myPartly.shift()) {
    const place = j.i % 3, k = place === 2 ? 2 : 1;
    try {
      const h: any = await shoot(head, j.html, place), b: any = await shoot(base, j.html, place);
      pr.pages++;
      const eb = judge(cb, b, b, b.dump), eh = judge(cn, h, h, h.dump);
      if (eb) pr.equalPassBase++; if (eb && !eh) { pr.equalNewlyFails++; notes.push('PARTLY EQUAL place ' + place + ' ' + j.html); }
      // Only the letters of the title that no head reaches, a quarter device px aside.
      const q = await shoot(base, j.html.replace('class="M" style="margin:0;position:absolute;left:10px', `class="M" style="margin:0;position:absolute;left:${10 + 0.25 / k}px`), place, false);
      const W = PNG.sync.read(readFileSync(h.png)), Q = PNG.sync.read(readFileSync(q.png)); let changed = 0;
      for (let y = 0; y < W.height; y++) for (let x = 0; x < W.width; x++) {
        if (j.heads.some((c: string) => { const [l, t, w, e] = covers[c]; return x / k >= l - 8 && x / k < l + w + 8 && y / k >= t - 8 && y / k < t + e + 8; })) continue;
        const o = (y * W.width + x) * 4; if (W.data[o] !== Q.data[o]) changed++; Q.data.copy(W.data, o, o, o + 4);
      }
      writeFileSync(h.site + '-mix.png', PNG.sync.write(W));
      if (changed && judge(cb, { site: h.site, png: h.site + '-mix.png' }, h, b.dump)) { pr.titleMovedPassBase++; if (!judge(cn, { site: h.site, png: h.site + '-mix.png' }, h, h.dump)) { pr.titleMovedNewlyFails++; notes.push('PARTLY MOVED place ' + place + ' ' + j.html); } }
      const last = j.html.lastIndexOf('blur(2px)');
      for (const [key, html] of [['all', j.html.replaceAll('blur(2px)', 'blur(0px)')], ['one', j.html.slice(0, last) + 'blur(0px)' + j.html.slice(last + 9)]]) {
        const m = await shoot(base, html, place, false), mb = judge(cb, m, h, b.dump), mn = judge(cn, m, h, h.dump);
        if (!mb && mn) { pr.baseFailsNewPasses++; notes.push('PARTLY LOST ' + key + ' ' + j.html); }
        if (!judge(cn, m, h, h.dump, false)) { const all = key === 'all'; pr[all ? 'allHeadsMissingVisible' : 'oneMissingVisible']++; if (mb) pr[all ? 'missedByBase' : 'oneMissedByBase']++; if (mn) { pr[all ? 'missedByNew' : 'oneMissedByNew']++; notes.push('PARTLY MISSED ' + key + ' place ' + place + ' ' + j.html); } }
        rmSync(m.site, { recursive: true });
      }
      for (const x of [h, b, q]) { rmSync(x.site, { recursive: true }); for (const e of ['.png', '-n.png', '-d.png', '-mix.png', '.json']) rmSync(x.site + e, { force: true }); }
    } catch (e: any) { res.errors++; notes.push('ERROR ' + String(e).slice(0, 300) + j.html); }
  }
}
if (process.env.ONLY !== 'partly') await Promise.all(Array.from({ length: 3 }, work));
await Promise.all(Array.from({ length: 3 }, workPartly));
console.log('PARTLY', JSON.stringify(pr));

console.log('MEASURE text equal to the base:', String(base.MEASURE) === String(head.MEASURE));
console.log('RANDOM', JSON.stringify(res));
for (const w of notes) console.log('EXAMPLE', w);
await two.close(); await browser.close();
rmSync(dir, { recursive: true, force: true });
