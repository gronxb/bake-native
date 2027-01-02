// real.mjs <dir with sets> <out> <how many> <sets...>: puts a real pointer on the hovered box, or opens the dialog by a click, lets
// the animations run to their end in real time, and compares with the value that ref.mjs makes for the same state ("n") and the one before ("o").
import { createRequire } from 'node:module'; import { readFileSync as rd, writeFileSync as wr } from 'node:fs';
import { html, states, lib } from './ref.mjs';
const { chromium } = createRequire(process.env.PW || import.meta.url)('playwright');
const [, , dir, out, most, ...sets] = process.argv, br = await chromium.launch(), t = {}, rows = [], add = (k) => (t[k] = (t[k] ?? 0) + 1);
const near = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => near(v, b[i])) : typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 0.02);
const same = (a, b) => ['win', 'bd', 'rt', 'a', 'w'].every((k) => near(a[k], b[k]));
const todo = { hover: [], dialog: [] };
for (const set of sets) { const got = { hover: 0, dialog: 0 }; for (const c of JSON.parse(rd(`${dir}/${set}.json`))) states(c).forEach((now, m) => { const kind = now.open >= 0 ? 'dialog' : now.hov >= 0 && c.kids[now.hov][0] >= 0 && !now.dead.has(now.hov) ? 'hover' : null;
  if (!kind || c.safe || html(c, now, false) === html(c, now, true) && kind === 'hover' || kind === 'dialog' && now.hov >= 0 || got[kind] >= +most) return; got[kind]++; todo[kind].push([set, c, now, m]); }); }
for (const kind of ['hover', 'dialog']) await Promise.all([0, 1, 2, 3, 4, 5].map(async (k) => { for (const [set, c, now, m] of todo[kind].filter((_, i) => i % 6 === k)) {
  const pg = await (await br.newContext({ viewport: { width: 280, height: now.h }, deviceScaleFactor: c.dpr })).newPage(), calc = async (old) => { await pg.goto('about:blank'); await pg.evaluate(lib); return pg.evaluate(([p, o]) => M(p, o), [html(c, now, old), old ? -1 : now.open]); };
  const n = await calc(false), o = await calc(true); await pg.goto('about:blank'); await pg.mouse.move(279, now.h - 1); await pg.setContent(html(c, now, false, ':hover')); let real = true;
  if (kind === 'hover') { const at = await pg.evaluate((i) => { const e = document.querySelector(`[data-i="${i}"]`), r = e.getBoundingClientRect(); for (let y = 1; y < innerHeight; y += 3) for (let x = 1; x < 280; x += 3) if (x >= r.x - 400 && document.elementFromPoint(x, y) === e) return [x, y]; return null; }, now.hov);
    if (!at) { add('hover: no point of the box can be reached'); await pg.context().close(); continue; } await pg.mouse.move(...at); }
  else { await pg.evaluate((i) => { const b = document.createElement('button'); b.style = 'position:fixed;inset:0;opacity:0;z-index:99999'; b.onclick = () => { b.remove(); document.querySelector(`[data-i="${i}"]`).showModal(); }; document.documentElement.append(b); }, now.open); await pg.mouse.click(140, 80); await pg.mouse.move(279, now.h - 1); }
  await pg.waitForTimeout(250); await pg.evaluate(lib);
  // The state and the numbers in one step: a box can move away from the pointer at any time.
  const [stays, r] = await pg.evaluate(([i, d]) => { const e = document.querySelector(`[data-i="${i}"]`), on = () => e.matches(d ? 'dialog:modal' : ':hover') && (d || [...document.querySelectorAll(':hover')].pop() === e), before = on(), all = Q(); return [before && on(), all]; }, [kind === 'hover' ? now.hov : now.open, kind === 'dialog']);
  if (!stays) { add(`${kind}: the box moved away from the pointer`); await pg.context().close(); continue; }
  add(`${kind}: compared`); if (same(r, n)) add(`${kind}: the script is equal`); else { add(`${kind}: the script differs`); rows.push([set, c.id, m, kind, { real: r, script: n }]); } if (!same(r, o)) add(`${kind}: the script before differs`);
  await pg.context().close(); } }));
console.log(br.version(), t); wr(`${out}/real.json`, JSON.stringify({ chromium: br.version(), t, rows })); for (const r of rows.slice(0, 6)) console.log(JSON.stringify(r).slice(0, 900)); await br.close();
