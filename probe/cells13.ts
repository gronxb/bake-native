// Draws every parity5 cell in Chromium as the target's leg does. Counts the captures of the base and of 25bfcfd3 and the boxes that blur.
// PART=k/n; MODE=count (new only) or time (base and new by turns, only the cells of app-backdrop-text and those that blur).
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { referenceCSS, variantOf, WEB_PLATFORM_CSS } from './cell.ts';
import { actionCells, ALL, ANDROID_NOT_APPLICABLE, MAC_NOT_APPLICABLE, MUTATIONS, onTarget, out, scrollCells, VARIANTS, WINDOWS_VARIANTS } from './variants.ts';
import * as head from './web.ts';
import * as base from './web.base1720.ts';
import * as cb from './compare.base1720.ts';
import * as cn from './compare.ts';
import { serve } from '../../parity/lib/serve.ts';
const V: any = VARIANTS, M = Object.keys(MUTATIONS);
const S: any = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800], 'phone-native': [392, 784] };
type Cell = { t: string; v: string; size: string; w: number; h: number; scale: number; scheme: string; innerScroll?: any; actions?: any; launches: number; font?: number };
const cells: Cell[] = [];
// ios: the screen of an iPhone 17 Pro (402x874 at 3x), whole window; desktop hosts at 2x (mac) and 1x (windows)
for (const t of ['web', 'ios', 'mac', 'android', 'windows']) {
  const list = t === 'web' ? ALL : t === 'windows' ? [...WINDOWS_VARIANTS, ...M] : [...ALL.filter((v) => onTarget(v, t) && !(t === 'mac' ? MAC_NOT_APPLICABLE : t === 'android' ? ANDROID_NOT_APPLICABLE : []).includes(v)), ...M];
  for (const v of list) {
    const mut = M.includes(v), one = mut || V[v]?.oneCell, schemes = V[v]?.oneCell ? ['light'] : ['light', 'dark'];
    const put = (size: string, scheme: string, scale: number, more: any = {}) => { const [w, h] = t === 'ios' ? [402, 874] : S[size]; cells.push({ t, v, size, w, h, scale, scheme, launches: t === 'web' ? 2 : 1, ...more }); };
    if (t === 'ios') {
      for (const scheme of schemes) for (const font of one ? [1] : [1, 2]) { put('phone', scheme, 3, { font }); if (scheme === 'light') for (const s of scrollCells(v)) put('phone', 'light', 3, { font, innerScroll: s.innerScroll }); }
      for (const a of actionCells(v)) put('phone', 'light', 3, { actions: a.actions });
      continue;
    }
    for (const scale0 of t === 'web' ? [1, 2, 3] : [t === 'windows' ? 1 : 2]) {
      const sizes = one ? ['phone'] : t === 'android' ? Object.keys(S) : ['phone', 'tablet', 'desktop'];
      const sc = (size: string) => (size === 'phone-native' ? 2.625 : scale0);
      for (const scheme of schemes) for (const size of sizes) put(size, scheme, sc(size));
      for (const s of scrollCells(v)) for (const size of sizes) put(size, 'light', sc(size), { innerScroll: s.innerScroll });
      for (const a of actionCells(v)) put('phone', 'light', scale0, { actions: a.actions });
    }
  }
}
if (process.env.LIST) { const n: any = {}; for (const c of cells) { n[c.t] ??= { cells: 0, variants: new Set() }; n[c.t].cells++; n[c.t].variants.add(c.v); } for (const t in n) console.log(t, n[t].cells, 'cells', n[t].variants.size, 'variants'); process.exit(); }
let shots = 0;
const browsers = new Map<number, any>();
const browserAt = async (s: number) => { if (!browsers.has(s)) { const b = await chromium.launch({ args: head.chromiumArgs(s) }); const c = await b.newContext(), p = await c.newPage(); if (!(globalThis as any).patched) { const proto = Object.getPrototypeOf(p), f = proto.screenshot; proto.screenshot = function (...a: any[]) { shots++; return f.apply(this, a); }; (globalThis as any).patched = true; } await c.close(); browsers.set(s, b); } return browsers.get(s); };
const D = `/w1720/tmp/cells-${process.env.PART?.replace('/', '-')}-${process.env.MODE}`; rmSync(D, { recursive: true, force: true }); mkdirSync(D);
const snap = async (web: any, c: Cell) => {
  const v: any = variantOf(c.v), native = c.t !== 'web';
  shots = 0; const a = performance.now();
  const dump = await web.chromiumSnap({ webDir: join(out, 'variants', v.base, 'dist/web'), width: c.w, height: c.h, scale: c.scale, scheme: c.scheme, json: D + '/j', png: D + '/a.png', ...(native ? { pngNoText: D + '/n.png', target: c.t } : {}), injectCSS: native ? referenceCSS(c.t, { fontScale: c.font === 2 ? 1.786 : 1 }, v.platformUI) : WEB_PLATFORM_CSS[v.platformUI], readyText: v.readyText, innerScroll: c.innerScroll, actions: c.actions, browser: await browserAt(c.scale) });
  return { ms: performance.now() - a, shots, noted: dump.nodes.filter((n: any) => n.blurred).length, letters: dump.nodes.filter((n: any) => n.letters).length };
};
// every box of the page with a blur that is not 0, counted in the page after the capture
const PROBE = `(() => { const r = []; for (const el of document.querySelectorAll('*')) for (const b of ['', '::before', '::after', '::backdrop']) { const f = getComputedStyle(el, b).backdropFilter; if (f && f !== 'none') r.push(b + ' ' + f); } return r; })()`;
const log: any = (globalThis as any).boxes = [];
const rows: any[] = [];
const [k, n] = (process.env.PART ?? '0/1').split('/').map(Number);
if (process.env.MODE === 'boxes') {
  // Opens each cell's page as chromiumSnap does and reads every backdrop filter, without a capture. Scale does not change it: web at 1x only.
  let b = await chromium.launch({ args: head.chromiumArgs(1) });
  const only = process.env.ONLYV?.split(','), todo = cells.filter((c) => !(c.t === 'web' && c.scale > 1) && (!only || only.includes(c.v)));
  for (const v of new Set(todo.map((c) => c.v))) {
    const d: any = variantOf(v), server = await serve(join(out, 'variants', d.base, 'dist/web'));
    for (const c of todo.filter((x) => x.v === v)) {
      const key = { t: c.t, v: c.v, size: c.size, scheme: c.scheme, scroll: !!c.innerScroll, act: !!c.actions, font: c.font };
      if (!b.isConnected()) { console.log('relaunch', c.v); b = await chromium.launch({ args: head.chromiumArgs(1) }); }
      const ctx = await b.newContext({ viewport: { width: c.w, height: c.h }, colorScheme: c.scheme as any, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC' });
      try {
        if (c.t !== 'web') await ctx.addInitScript((t) => ((globalThis as any).__parity5Target = t), c.t);
        const p = await ctx.newPage(); await p.goto(server.url + 'index.html', { waitUntil: 'load' });
        await p.waitForFunction(() => document.getElementById('root')?.children.length! > 0, null, { timeout: 15000 });
        const css = c.t !== 'web' ? referenceCSS(c.t, { fontScale: c.font === 2 ? 1.786 : 1 }, d.platformUI) : WEB_PLATFORM_CSS[d.platformUI]; if (css) await p.addStyleTag({ content: css });
        if (d.readyText) await p.getByText(d.readyText, { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
        await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
        for (const a of c.actions ?? []) { const l = a.tap ?? a.focus ?? a.fill; if (l) { const q = l.startsWith('text:') ? p.getByText(l.slice(5), { exact: true }).first() : p.locator(`[data-testid="${l}"], #${l}`).first(); a.fill ? await q.fill(a.value ?? '') : a.focus ? await q.focus() : await q.click(); } else if (a.key) await p.keyboard.press(a.key); await p.waitForTimeout(300); }
        rows.push({ ...key, els: await p.evaluate(() => document.querySelectorAll('#root *').length), boxes: await p.evaluate(PROBE) });
      } catch (e: any) { rows.push({ ...key, error: String(e.message ?? e).split('\n')[0] }); }
      await ctx.close().catch(() => {});
    }
    await server.close();
  }
  await b.close(); writeFileSync('/w1720/tmp/rows-boxes.json', JSON.stringify(rows));
  const bad = rows.filter((r) => r.error); console.log('opened', rows.length, 'errors', bad.length, [...new Set(bad.map((r) => r.v + ': ' + r.error))].slice(0, 5));
  for (const t of ['web', 'ios', 'mac', 'android', 'windows']) { const a = rows.filter((r) => r.t === t), q = a.filter((r) => r.boxes?.length); console.log(t, a.length, 'cells opened; with a backdrop filter', q.length, 'cells of', [...new Set(q.map((r) => r.v))].join(), [...new Set(q.map((r) => r.boxes.join(' | ')))].join(' ## ')); }
  process.exit();
}

if (process.env.MODE === 'judge') {
  // "Host" pictures made with Chromium: the same page, its letters a part of a device px aside, or without a blur. Both tools judge each.
  const todo = cells.filter((c) => c.t !== 'web' && process.env.ONLYV!.split(',').includes(c.v)).filter((_, i) => i % n === k);
  const shoot = async (c: Cell, name: string, css: string, noText: boolean) => { const v: any = variantOf(c.v), png = `${D}/${name}.png`, no = `${D}/${name}-n.png`;
    const dump = await head.chromiumSnap({ webDir: join(out, 'variants', v.base, 'dist/web'), width: c.w, height: c.h, scale: c.scale, scheme: c.scheme, json: `${D}/${name}.json`, png, ...(noText ? { pngNoText: no } : {}), target: c.t, injectCSS: (referenceCSS(c.t, { fontScale: c.font === 2 ? 1.786 : 1 }, v.platformUI) ?? '') + css, readyText: v.readyText, innerScroll: c.innerScroll, actions: c.actions, browser: await browserAt(c.scale) } as any);
    return { png, no, dump }; };
  const judge = (c: any, host: any, ref: any, cell: Cell) => { const h: any = { source: cell.t, viewport: ref.dump.viewport, scroll: ref.dump.scroll, nodes: ref.dump.nodes.map((q: any) => ({ ...q, role: q.text || q.ownText ? 'text' : 'view' })) };
    const t = c.textAA(host.png, ref.png, ref.no, cell.scale, h, ref.dump, c.TEXT_AA[cell.t], { platform: cell.t });
    const r = c.comparePixelsAttributed(host.png, ref.png, D + '/d.png', cell.scale, h, ref.dump, [], undefined, t); return { ok: r.ok, px: { ratio: r.diffRatio, tile: r.worstTile?.ratio, tileAt: [r.worstTile?.x, r.worstTile?.y], diff: r.diffPixels ?? r.diff, texts: r.text?.failures?.map((q: any) => [q.text, q.why]).slice(0, 2), hit: r.nodesHit?.slice(0, 3).map((q: any) => [q.sel, q.text, q.px]) } }; };
  const B = '#root .bd-tile:has(.bd-blur-2,.bd-blur-4) .bd-behind'; // the texts under a blur
  const at = (p: string) => PNG.sync.read(readFileSync(p));
  const changed = (x: string, y: string, r: any, k: number) => { const a = at(x), b = at(y), [l, t, w, h] = r ? (Array.isArray(r) ? r : [r.x, r.y, r.width ?? r.w, r.height ?? r.h]).map((v: number) => v * k) : [0, 0, a.width, a.height]; if (![l, t, w, h].every(Number.isFinite)) throw Error('no box ' + JSON.stringify(r)); let n = 0, most = 0; for (let j = Math.max(0, Math.floor(t)); j < Math.min(a.height, t + h); j++) for (let i = Math.max(0, Math.floor(l)); i < Math.min(a.width, l + w); i++) { const o = (j * a.width + i) * 4; if (a.data[o] !== b.data[o] || a.data[o + 1] !== b.data[o + 1] || a.data[o + 2] !== b.data[o + 2]) n++; most = Math.max(most, Math.abs(a.data[o] - b.data[o])); } return r ? `${n}(${most})` : n; };
  const sum: any = {}, why: string[] = []; let failed = 0, shown = false;
  for (const c of todo) {
    const key = [c.t, c.v, c.size, c.scheme, c.scale + 'x', c.font === 2 ? 'font2' : '', c.innerScroll ? 'scroll' : '', c.actions ? 'action' : ''].filter(Boolean).join(' ');
    try {
      const ref = await shoot(c, 'ref', '', true), noted = ref.dump.nodes.filter((q: any) => q.blurred).length;
      for (const [name, css] of [['same', ''], ...[0, 0.125, -0.125, 0.25, -0.25].map((q) => [`left ${q}px`, `${B}{left:${12 + q / c.scale}px !important}`]), ...['X', 'Y'].flatMap((d) => [0.125, -0.125, 0.25, -0.25].map((q) => [`mix ${d} ${q}px`, `${B}{transform:translate${d}(${Math.sign(q) / c.scale}px) !important}`])), ['no blur', '*,*::before,*::after,*::backdrop{backdrop-filter:none !important}']] as const) {
        const h = await shoot(c, 'host', css, /^(left|mix)/.test(name)); const q0 = /^mix . (\S+)px/.exec(name); if (q0) { const a = at(ref.png), b = at(h.png), t = Math.abs(+q0[1]); for (let i = 0; i < a.data.length; i++) a.data[i] = Math.round(a.data[i] * (1 - t) + b.data[i] * t); writeFileSync(h.png, PNG.sync.write(a)); }
        const b = judge(cb, h, ref, c), w = judge(cn, h, ref, c);
        if (!shown) { shown = true; console.log('RESULT KEYS', Object.keys(cn.comparePixelsAttributed(h.png, ref.png, D + '/d.png', c.scale, { source: c.t, viewport: ref.dump.viewport, nodes: [] } as any, ref.dump, [], undefined, null)).join()); }
        const r6 = (x: number) => +x.toFixed(6), line = (r: any) => `${r.ok ? 'pass' : 'FAIL'} px ${r.px.diff} page ${r6(r.px.ratio)} left ${r6(0.001 - r.px.ratio)} tile ${r6(r.px.tile)} at ${r.px.tileAt} left ${r6(0.04 - r.px.tile)} texts ${r.px.texts?.length ?? 0}`; const moved = ref.dump.nodes.filter((q: any) => q.blurred).map((q: any) => changed(h.png, ref.png, q.rect, c.scale)).join('+'); console.log(`MOVED | ${name} | ${key} | px changed in each blurred text ${moved} | on the page ${changed(h.png, ref.png, null, 1)} | without letters ${/^(left|mix)/.test(name) ? changed(h.no, ref.no, null, 1) : '-'} | texts ${ref.dump.nodes.filter((q: any) => q.blurred).map((q: any) => q.text || q.ownText || q.sel).join(' + ')}`);
        console.log(`ROW | ${name} | ${key} | blurred ${noted} | base ${line(b)} | new ${line(w)}`);
        const q = (sum[name] ??= { cells: 0, basePass: 0, newPass: 0, newlyFails: 0, newlyPasses: 0 }); q.cells++; if (b.ok) q.basePass++; if (w.ok) q.newPass++; if (b.ok && !w.ok) { q.newlyFails++; why.push(`NEWLY FAILS | ${name} | ${key} | blurred texts ${noted} | ${JSON.stringify(w.px)}`); } if (!b.ok && w.ok) { q.newlyPasses++; why.push(`NEWLY PASSES | ${name} | ${key}`); }
      }
    } catch (e: any) { failed++; console.log('ERROR', key, String(e.stack ?? e).slice(0, 400)); }
  }
  for (const w of why) console.log(w); for (const name in sum) console.log('SUM', k, name, JSON.stringify(sum[name])); console.log('CELLS', todo.length, 'errors', failed);
  for (const b of browsers.values()) await b.close(); rmSync(D, { recursive: true, force: true }); process.exit(failed ? 1 : 0);
}
let mine = cells.filter((_, i) => i % n === k);
if (process.env.MODE === 'time' || process.env.MODE === 'shots') mine = cells.filter((c) => c.t !== 'web' && (process.env.ONLYV ?? 'app-backdrop-text').split(',').includes(c.v));
for (const c of mine) {
  const key = { t: c.t, v: c.v, size: c.size, scheme: c.scheme, scale: c.scale, scroll: !!c.innerScroll, act: !!c.actions, font: c.font, launches: c.launches };
  try {
    if (process.env.MODE === 'shots') { let x: any, y: any; if (rows.length % 2) { y = await snap(head, c); x = await snap(base, c); } else { x = await snap(base, c); y = await snap(head, c); } rows.push({ ...key, msBase: x.ms, ms: y.ms, shotsBase: x.shots, shots: y.shots, noted: y.noted, letters: y.letters }); }
    else if (process.env.MODE === 'time') { const r: any = { base: [], head: [] }; for (let i = 0; i < 3; i++) { r.base.push(await snap(base, c)); r.head.push(await snap(head, c)); } const med = (a: any[]) => a.map((x) => x.ms).sort((x, y) => x - y)[1]; rows.push({ ...key, base: med(r.base), head: med(r.head), shotsBase: r.base[0].shots, shots: r.head[0].shots, noted: r.head[0].noted, letters: r.head[0].letters }); }
    else {
      // the blur boxes are read on the same page: wrap the browser's pages once
      const b = await browserAt(c.scale); boxesOn(b); found = [];
      const r = await snap(head, c); rows.push({ ...key, ...r, boxes: found });
    }
  } catch (e: any) { rows.push({ ...key, error: String(e.message ?? e).split('\n')[0] }); }
}
var found: string[]; var seen: WeakSet<any>;
function boxesOn(b: any) { seen ??= new WeakSet(); if (seen.has(b)) return; seen.add(b); const f = b.newContext.bind(b); b.newContext = async (...a: any[]) => { const c = await f(...a), close = c.close.bind(c); c.close = async (...z: any[]) => { for (const p of c.pages()) found = await p.evaluate(PROBE); return close(...z); }; return c; }; }
writeFileSync(`/w1720/tmp/rows-${process.env.MODE}-${k}.json`, JSON.stringify(rows));
console.log(process.env.MODE, k, rows.length, 'cells', rows.filter((r) => r.error).length, 'errors');
for (const b of browsers.values()) await b.close(); rmSync(D, { recursive: true, force: true });
