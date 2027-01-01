// ref.mjs <dir with sets> <out> <set> <shard> <of>: what Chromium measures for each state of each page, each loaded as a new page.
// The boxes around a hovered one are hovered too, an open dialog is a real modal one, and the safe area is set. Where the
// script before (only the box itself hovered, no dialog, no safe area) made another page, "o" has what it measured.
import { createRequire } from 'node:module'; import { readFileSync as rd, writeFileSync as wr } from 'node:fs'; import { createHash } from 'node:crypto';
const { chromium } = createRequire(process.env.PW || import.meta.url)('playwright');
const BASE = '.v{display:flex;flex-direction:column;box-sizing:border-box} dialog.v:not([open]){position:static;inset:auto;width:auto;height:auto;margin:0;padding:0;border:0;max-width:none;max-height:none;background:none}';
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
export const html = (c, now, old, hover = '.hov') => {
  const sub = c.kids.map(() => []), top = [], hov = new Set();
  c.kids.forEach(([p], i) => (p < 0 ? top : sub[p]).push(i));
  for (let i = now.hov; i >= 0 && !(hover !== '.hov'); i = old ? -1 : c.kids[i][0]) hov.add(i);
  const put = (i) => { if (now.dead.has(i)) return ''; const t = c.kids[i][2]?.dialog ? 'dialog' : 'div';
    return `<${t} class="v s${i}${hov.has(i) ? ' hov' : ''}" data-i="${i}" style="${esc(now.style[i])}">${sub[i].map(put).join('')}</${t}>`; };
  return `<!doctype html><html><head><style>${BASE}</style><style id="s">${now.css.replaceAll('%H', hover)}</style></head><body><div id="root">${top.map(put).join('')}</div></body></html>`;
};
export const states = (c) => { const now = { css: c.css, style: c.kids.map((k) => k[1]), dead: new Set(), hov: -1, open: -1, h: 160 }, copy = () => ({ ...now, style: [...now.style], dead: new Set(now.dead) }), all = [copy()];
  for (const [t, i, v] of c.steps) {
    if (t === 'css') now.css = i; else if (t === 'style') now.style[i] = v; else if (t === 'hov') now.hov = i; else if (t === 'h') now.h = i;
    else if (t === 'rm') { now.dead.add(i); for (let j = now.open; j >= 0; j = c.kids[j][0]) if (j === i) now.open = -1; } else if (t === 'open') now.open = i; else if (t === 'close') now.open = -1; else throw Error(t);
    all.push(copy());
  } return all; };
export const lib = () => {
  window.M = (html, open) => { document.open(); document.write(html); document.close(); if (open >= 0) document.querySelector(`[data-i="${open}"]`).showModal(); return Q(); };
  window.Q = () => {
    const E = document.documentElement, B = document.body, O = document.getElementById('root'), V = [...document.querySelectorAll('.v')];
    for (const e of V) getComputedStyle(e).transform; for (const a of document.getAnimations()) try { a.finish(); } catch {}
    const r2 = (v) => Math.round(v * 100) / 100, h = getComputedStyle(E), own = h.overflowX !== 'visible' || h.overflowY !== 'visible', dir = h.direction === 'rtl' || getComputedStyle(B).direction === 'rtl' ? -1 : 1;
    const R = () => { const o = []; for (const n of V) { if (n.closest('dialog[open]') || !n.getClientRects().length) continue; const b = n.getBoundingClientRect(); o[n.dataset.i] = [b.x, b.y, b.width, b.height].map(r2); } return Array.from(o, (v) => v ?? null); };
    // A box scrolls for the user where its own overflow says so, and `body` only when the window has that of `html`.
    const port = (e, may) => { const c = getComputedStyle(e), on = may && c.display !== 'contents', x = on && /auto|scroll/.test(c.overflowX), y = on && /auto|scroll/.test(c.overflowY); return { to: (a, b) => { if (x) e.scrollLeft = a; if (y) e.scrollTop = b; }, at: () => [x ? e.scrollLeft : 0, y ? e.scrollTop : 0] }; };
    const P = [{ to: (a, b) => scrollTo(a, b), at: () => [scrollX, scrollY] }, port(B, own), port(O, true)];
    const zero = () => { for (const e of [...V, O, B]) { e.scrollLeft = 0; e.scrollTop = 0; } scrollTo(0, 0); };
    const ends = (p) => { zero(); p.to(-9999, -9999); const a = p.at()[0]; p.to(9999, 9999); const b = p.at(); zero(); return [a, ...b].map(r2); };
    const [win, bd, rt] = P.map(ends), a = R(); let x = 40 * dir, y = 40; for (const p of P) { p.to(x, y); const [u, v] = p.at(); x -= u; y -= v; } const w = R(); zero();
    return { win, bd, rt, dir, a, w, modal: document.querySelectorAll('dialog:modal').length };
  };
};
if (process.argv[1].endsWith('ref.mjs')) {
  const [, self, dir, out, set, sh, of] = process.argv, raw = rd(`${dir}/${set}.json`), all = JSON.parse(raw), sha = (x) => createHash('sha256').update(x).digest('hex');
  const br = await chromium.launch({ args: ['--disable-smooth-scrolling'] }), jobs = new Map(), res = new Map();
  all.forEach((c, n) => { if (n % of != sh) return; res.set(c.id, []); states(c).forEach((now, m) => {
    const safe = JSON.stringify(c.safe || [0, 0, 0, 0]), is = html(c, now, false), was = html(c, now, true), g = (s) => `${c.dpr}|${now.h}|${s}`;
    const ask = (group, page, open, k) => { const key = `${open}|${page}`, by = jobs.get(group) ?? jobs.set(group, new Map()).get(group), e = by.get(key) ?? by.set(key, { page, open, to: [] }).get(key); e.to.push([c.id, m, k]); };
    ask(g(safe), is, now.open, 'n'); if (was !== is || now.open >= 0 || safe !== '[0,0,0,0]') ask(g('[0,0,0,0]'), was, -1, 'o');
  }); });
  const ctx = {}; let n = 0;
  for (const group of [...jobs.keys()].sort()) { const [dpr, h, safe] = group.split('|'), P = (ctx[dpr] ??= await (async () => { const pg = await (await br.newContext({ viewport: { width: 280, height: 160 }, deviceScaleFactor: +dpr })).newPage(); return { pg, cdp: await pg.context().newCDPSession(pg) }; })());
    await P.pg.setViewportSize({ width: 280, height: +h }); const [top, right, bottom, left] = JSON.parse(safe); await P.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, right, bottom, left } });
    await P.pg.goto('about:blank'); await P.pg.evaluate(lib); const list = [...jobs.get(group).values()];
    for (let i = 0; i < list.length; i += 40) { const part = list.slice(i, i + 40), got = await P.pg.evaluate((l) => l.map(([p, o]) => M(p, o)), part.map((e) => [e.page, e.open])); part.forEach((e, j) => { for (const [id, m, k] of e.to) (res.get(id)[m] ??= {})[k] = got[j]; n++; }); }
  }
  const head = { script: sha(rd(self)), pages: sha(raw), chromium: br.version(), set, shard: `${sh}/${of}`, commit: process.env.GITHUB_SHA ?? null };
  wr(`${out}/ref-${set}-${sh}.tsv`, [`#\t${JSON.stringify(head)}`, ...[...res].map(([id, r]) => `${id}\t${JSON.stringify(r)}`)].join('\n') + '\n'); console.log(set, sh, br.version(), res.size, 'pages', n, 'loads'); await br.close();
}
