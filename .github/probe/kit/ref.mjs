// ref.mjs <dir with sets> <out> <set> <shard> <of>: what Chromium measures for each state of each page, each loaded as a new page.
// The boxes around a hovered one are hovered too, an open dialog is a real modal one, and the safe area is set. "n": in a real
// window with the scale of the page, which is the reference. "e": the same with an emulated scale, as it was before.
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
  window.M = (html, open) => { document.open(); document.write(html); document.close(); if (open >= 0) document.querySelector(`[data-i="${open}"]`).showModal(); const q = Q(), D = document.createElement('div'); D.style.cssText = 'all:initial;position:fixed;inset:0;width:auto;height:auto'; document.documentElement.style.cssText = 'all:initial'; document.documentElement.append(D); const b = D.getBoundingClientRect(); q.size = [innerWidth, innerHeight, devicePixelRatio, b.width, b.height]; return q; };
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
    // How far each box that scrolls goes, from one end to the other.
    const box = []; for (const n of V) { const o = getComputedStyle(n); if (n.closest('dialog[open]') || !n.getClientRects().length || !/auto|scroll|hidden/.test(o.overflowX + o.overflowY)) continue; n.scrollLeft = -9999; n.scrollTop = -9999; const s = [n.scrollLeft, n.scrollTop]; n.scrollLeft = 9999; n.scrollTop = 9999; box[n.dataset.i] = [r2(n.scrollLeft - s[0]), r2(n.scrollTop - s[1])]; } zero();
    return { win, bd, rt, dir, a, w, box: Array.from(box, (v) => v ?? null), modal: document.querySelectorAll('dialog:modal').length };
  };
};
if (process.argv[1].endsWith('ref.mjs')) {
  const [, self, dir, out, set, sh, of] = process.argv, raw = rd(`${dir}/${set}.json`), all = JSON.parse(raw), sha = (x) => createHash('sha256').update(x).digest('hex');
  const br = await chromium.launch({ args: ['--disable-smooth-scrolling'] }), jobs = new Map(), res = new Map();
  all.forEach((c, n) => { if (n % of != sh) return; res.set(c.id, []); states(c).forEach((now, m) => {
    const safe = JSON.stringify(c.safe || [0, 0, 0, 0]), is = html(c, now, false);
    const ask = (real, k) => { const group = `${c.dpr}|${now.h}|${safe}|${real ? 'real' : 'emulated'}`, key = `${now.open}|${is}`, by = jobs.get(group) ?? jobs.set(group, new Map()).get(group), e = by.get(key) ?? by.set(key, { page: is, open: now.open, to: [] }).get(key); e.to.push([c.id, m, k]); };
    ask(true, 'n'); ask(false, 'e');
  }); });
  const ctx = {}, more = []; let n = 0, sized = 0, part_px = 0;
  for (const group of [...jobs.keys()].sort()) { const [dpr, h, safe, kind] = group.split('|'), P = (ctx[dpr + kind] ??= await (async () => {
      const real = kind === 'real' ? await chromium.launch({ args: ['--disable-smooth-scrolling', '--hide-scrollbars', `--force-device-scale-factor=${dpr}`, '--window-size=280,160'] }) : null; if (real) more.push(real);
      const pg = await (await (real ?? br).newContext(real ? { viewport: null } : { viewport: { width: 280, height: 160 }, deviceScaleFactor: +dpr })).newPage(); return { pg, real, cdp: await pg.context().newCDPSession(pg) }; })());
    if (P.real) { const { windowId } = await P.cdp.send('Browser.getWindowForTarget'); await P.cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 280, height: +h } }); } else await P.pg.setViewportSize({ width: 280, height: +h });
    for (let i = 0; i < 100 && !(await P.pg.evaluate((h) => innerHeight === h && innerWidth === 280, +h)); i++) await P.pg.waitForTimeout(20);
    const is = await P.pg.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]); if (is[0] !== 280 || is[1] !== +h || Math.abs(is[2] - dpr) > 1e-3) throw Error(`window ${is}, not 280 ${h} ${dpr}`); const [top, right, bottom, left] = JSON.parse(safe); await P.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, right, bottom, left } });
    await P.pg.goto('about:blank'); await P.pg.evaluate(lib); const list = [...jobs.get(group).values()];
    for (let i = 0; i < list.length; i += 40) { const part = list.slice(i, i + 40), got = await P.pg.evaluate((l) => l.map(([p, o]) => M(p, o)), part.map((e) => [e.page, e.open])); got.forEach((q) => { const [a, b, d, u, v] = q.size; if (a !== 280 || b !== +h || Math.abs(d - dpr) > 1e-3 || Math.abs(u - 280) > .02 || Math.abs(v - (kind === 'real' ? Math.round(h * dpr) / dpr : h)) > .02) throw Error(`${group}: window ${q.size}`); delete q.size; sized++; if (Math.abs(v - h) > .02) { q.high = v; part_px++; } }); part.forEach((e, j) => { for (const [id, m, k] of e.to) (res.get(id)[m] ??= {})[k] = got[j]; n++; }); }
  }
  const head = { script: sha(rd(self)), pages: sha(raw), chromium: br.version(), set, shard: `${sh}/${of}`, commit: process.env.GITHUB_SHA ?? null };
  wr(`${out}/ref-${set}-${sh}.tsv`, [`#\t${JSON.stringify(head)}`, ...[...res].map(([id, r]) => `${id}\t${JSON.stringify(r)}`)].join('\n') + '\n'); console.log(set, sh, br.version(), res.size, 'pages', n, 'loads', sized, 'windows of the right size,', part_px, 'of them with a height that is no whole number of device pixels, rounded'); for (const b of [br, ...more]) await b.close();
}
