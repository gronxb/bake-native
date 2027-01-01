// Random scenes and a reader who does literally what the page says. The reader never sees a measurement.
import fs from 'node:fs';
export const CSS = `body{margin:0}.v{display:flex;flex-direction:column;box-sizing:border-box;flex-shrink:0}.s{width:140px;height:60px}.b{width:100px;height:60px}.up{margin-top:-60px}
.hid{overflow:hidden}.scr{overflow:auto}.rel{position:relative}.abs{position:absolute;left:0;top:0}.sticky{position:sticky;top:0}.fixed{position:fixed;left:0;top:0}
.op{opacity:.99}.tr{transform:translateX(3px)}.bl{filter:blur(0)}.iso{isolation:isolate}.bd{backdrop-filter:blur(4px)}.z0{z-index:0}.z1{z-index:1}.z2{z-index:2}
.list{width:140px;height:200px}.plist{width:140px;height:128px}.row{width:100%;height:64px;flex-shrink:0}.r0{position:absolute;left:0;right:0;top:0;height:64px}.r1{position:absolute;left:0;right:0;top:64px;height:64px}.tall{width:100px;height:100px}.uplist{margin-top:-200px}.upplist{margin-top:-128px}`.replace(/\n/g, '');
const HOLD = new Set(['clip', 'scroll', 'sv', 'btn', 'link', 'cust', 'kav1', 'kav2', 'kav3', 'ksv']);
const rng = s => () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pick = (r, a) => a[r() * a.length | 0];
const leaf = r => { const l = pick(r, ['', 'op', 'op', 'tr', 'bl', 'iso', 'bd', '', 'op']), z = pick(r, [null, null, null, 0, 1, 2]), pos = pick(r, ['', '', '', '', 'rel', 'abs', 'sticky', 'fixed']); return { leaf: true, kind: 'plain', layer: l, z, pos, ch: [] }; };
const box = r => ({ kind: r() < .5 ? 'plain' : pick(r, [...HOLD]), layer: '', z: null, pos: '', ch: [] });
function wrap(r, x, mixed) { const n = pick(r, [0, 1, 1, 1, 2, 3]); for (let i = 0; i < n; i++) { const w = box(r); if (mixed && r() < .25) { const q = pick(r, ['rel', 'relz', 'op']); if (q === 'op') w.layer = 'op'; else { w.pos = 'rel'; if (q === 'relz') w.z = pick(r, [0, 1]); } } w.ch = [x]; x = w; } return x; }
function scene(r, mixed) { let ch = [wrap(r, leaf(r), mixed), wrap(r, leaf(r), mixed)]; if (r() < .3) { ch = r() < .5 ? [wrap(r, { ...box(r), kind: 'plain', ch }, mixed), wrap(r, leaf(r), mixed)] : [...ch, wrap(r, leaf(r), mixed)]; }
  const d = r() * 4 | 0; for (let i = 0; i < d; i++) { const w = box(r); w.kind = r() < .8 ? 'plain' : w.kind; if (mixed && r() < .3) w.pos = 'rel'; w.ch = ch; ch = [w]; } return { root: true, kind: 'plain', layer: '', z: null, pos: '', ch }; }
const isLayer = n => !!n.layer || n.z !== null, plain = n => !n.pos && !isLayer(n), set = (n, z) => { n.pos = 'rel'; if (z !== undefined && z !== null) n.z = z; n.changed = true; };
export const index = t => { const all = []; (function go(n, p) { n.p = p; n.i = all.length; if (!n.root) all.push(n); else n.i = -1; for (const c of n.ch) go(c, n); })(t, null); return all; };
const up = n => { const a = []; for (let p = n.p; p; p = p.p) a.push(p); return a; }; // from the inside out, the root last
const wrappers = (x, y) => { const h = new Set([y, ...up(y)]); return up(x).filter(w => !h.has(w)).reverse(); }; // outermost first
const eff = (x, y) => wrappers(x, y).find(w => !plain(w)) ?? x; // what stands for x beside y: its outermost wrapper with a position or a layer style
const common = (x, y) => { const h = new Set([y, ...up(y)]); return up(x).find(w => h.has(w)); };
const inside = (x, c) => x === c || up(x).includes(c);
const rank = n => plain(n) ? -1 : n.z ?? 0; const wins = (a, b) => rank(a) > rank(b) || (rank(a) === rank(b) && a.i > b.i);
const row2 = (x, w) => { const h = w.filter(n => HOLD.has(n.kind)); const t = h[0]; set(t, x.z); return t; };
export function read(t, goal) { const all = index(t), leaves = all.filter(n => n.leaf), log = [], done = new Set(), queue = []; const say = (why, n) => { log.push(why + ' on ' + n.i); queue.push(n); };
  const claims = []; for (const X of leaves) for (const Y of leaves) if (X !== Y) { const x = eff(X, Y), y = eff(Y, X), w = wrappers(x, y); if (!isLayer(x) || x.pos || !w.length) continue; const after = y.i > x.i;
    const front = after ? !y.pos && !isLayer(y) : y.z === null; const behind = after || !!y.pos || isLayer(y); if (front) claims.push([X.i, Y.i, behind]); if (goal ? wins(x, y) && behind : front && behind) { w.some(n => HOLD.has(n.kind)) ? say('row 2: relative', row2(x, w)) : (set(x), say('row 1: relative', x)); } }
  for (let g = 0; queue.length && g < 60; g++) { const c = queue.shift(); for (const Y of leaves) { if (inside(Y, c)) continue; const y = eff(Y, c); if (inside(c, y)) continue; const w = wrappers(y, c).filter(plain), h = w.filter(n => HOLD.has(n.kind)); const key = c.i + '/' + Y.i + '/' + c.z; if (done.has(key)) continue; done.add(key);
    if (!(isLayer(y) || y.pos === 'sticky' || (y.pos && h.length)) || !wins(y, c)) continue;
    if (y.pos === 'sticky') { if (h.length) say('row 3: relative, sticky in a row 2 wrapper', row2(y, w)); else if (w.length) { set(w[0], y.z); say('row 3: relative, wrapper of sticky', w[0]); } else { const b = common(y, c); if (!b.root) { set(b, b.z ?? 0); say('row 3: relative and z 0, around both', b); } } }
    else if (h.length) say('row 3: as row 2', row2(y, w)); else if (!y.pos) { set(y); say('row 3: relative', y); } } }
  return { log, claims }; }
const TAG = { sv: 'ScrollView', cust: 'Custom' }, CLS = { clip: 'hid', scroll: 'scr', sv: 'scr' }, ROLE = { btn: 'button', link: 'link' }, KEY = { kav1: 1, kav2: 2, kav3: 3, ksv: 4 };
export function nodes(t) { const all = index(t); return all.map(n => { const flow = n.p.ch.filter(c => c.pos !== 'abs' && c.pos !== 'fixed'); const upc = n.own ? '' : flow.indexOf(n) > 0 ? ' up' : '';
  return [n.p.root ? -1 : n.p.i, n.tag ?? TAG[n.kind] ?? 'View', ['v' + (n.own ? '' : n.leaf ? ' b' : ' s') + upc, n.own, CLS[n.kind], n.pos, n.layer, n.z === null ? '' : 'z' + n.z].filter(Boolean).join(' '), ROLE[n.kind] ?? '', KEY[n.kind] ?? 0]; }); }
const copy = t => JSON.parse(JSON.stringify(t, (k, v) => k === 'p' || k === 'i' ? undefined : v));
// A List: [row[... box], row[next]] and a box after it. `styled` is bake-list (rows in the flow), else a plain box with absolute rows.
function listScene(r) { const styled = r() < .5; const b = leaf(r); b.pos = pick(r, ['', '', 'rel']); b.z = pick(r, [1, 2]); b.own = 'tall'; const plainBox = () => ({ kind: 'plain', layer: '', z: null, pos: '', ch: [] });
  const inner = wrap(r, b, false); const row = { ...plainBox(), own: styled ? 'row' : 'r0', row: 1, ch: [inner] }, next = { ...plainBox(), leaf: true }, row2 = { ...plainBox(), own: styled ? 'row' : 'r1', row: 2, ch: [next] };
  for (let n = inner; n !== b; n = n.ch[0]) { n.own = 'tall'; }
  const list = { ...plainBox(), list: styled ? 1 : 2, tag: styled ? 'List' : 'View', own: styled ? 'list' : 'plist', pos: styled ? '' : 'rel', ch: [row, row2] }; const after = leaf(r); after.own = 'b'; const a = wrap(r, after, false); for (let n = a; n !== after; n = n.ch[0]) n.own = 's'; if (a.pos !== 'abs' && a.pos !== 'fixed') a.own += styled ? ' uplist' : ' upplist';
  let ch = [list, a]; const d = r() * 4 | 0; for (let i = 0; i < d; i++) ch = [{ ...plainBox(), ch }]; return { root: true, ...plainBox(), ch }; }
function readList(t) { const all = index(t), list = all.find(n => n.list), leaves = all.filter(n => n.leaf), [b, , a] = leaves, log = []; let c;
  if (list.list === 2) { const w = up(b).filter(n => !n.row && inside(n, all.find(q => q.row === 1)) ).reverse(), h = w.filter(n => HOLD.has(n.kind)); if (h.length) c = row2(b, w); else { set(b); c = b; } log.push('row 4: on ' + c.i); }
  else { set(list, b.z); c = list; log.push('row 4: on the List'); }
  const w = wrappers(a, list), h = w.filter(n => HOLD.has(n.kind)); const y = a; const cz = c.z ?? 0, yz = rank(y);
  if ((isLayer(y) || y.pos === 'sticky' || (y.pos && h.length)) && yz >= cz) { if (h.length) log.push('row 3: on ' + row2(y, w).i); else if (y.pos === 'sticky') { if (w.length) { set(w[0], y.z); log.push('row 3: sticky wrapper'); } else if (!list.p.root) { set(list.p, 0); log.push('row 3: around both'); } } else if (!y.pos) { set(y); log.push('row 3: relative'); } }
  return { log, claims: [] }; }
if (process.argv[2]) { const [, , out, seed, count] = process.argv; const r = rng(+seed), cases = []; for (let i = 0; i < +count; i++) { const type = i % 10 < 5 ? 'pure' : i % 10 < 7 ? 'mixed' : 'list'; const t = type === 'list' ? listScene(r) : scene(r, type === 'mixed'); const o = nodes(t);
    for (const mode of type === 'list' ? ['list'] : ['claim', 'goal']) { const c = copy(t); const { log, claims } = mode === 'list' ? readList(c) : read(c, mode === 'goal'); const all = index(c); if (mode !== 'goal') cases.push({ k: `${i}|${type}|before`, n: o, lv: all.filter(n => n.leaf).map(n => n.i), claims, list: all.find(n => n.list)?.list ?? 0 }); cases.push({ k: `${i}|${type}|${mode}`, n: nodes(c), lv: all.filter(n => n.leaf).map(n => n.i), log }); } }
  fs.writeFileSync(out, JSON.stringify({ css: CSS, cases })); console.log(cases.length, 'trees'); }
