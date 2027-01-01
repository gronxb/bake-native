// gen.mjs <out dir> <main scenes> <list scenes> <seed>: random pages, written before any result was seen.
import { writeFileSync } from 'node:fs';
const [out, nMain, nList, seed0] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5]];
let s = seed0 >>> 0;
const rnd = () => { s = (s + 0x9e3779b9) >>> 0; let t = s ^ (s >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); return ((t ^ (t >>> 15)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)], p = (x) => rnd() < x, int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const LAYERS = { opacity: 'opacity:.9', transform: 'transform:translateX(3px)', filter: 'filter:blur(0)', isolation: 'isolation:isolate', backdrop: 'backdrop-filter:blur(4px)' };
// Every kind of box that can stand around something: native tag, role, keyboard binding, css.
const KIND = {
  plain: {}, clip: { css: 'overflow:hidden' }, scroll: { css: 'overflow:auto' }, sview: { tag: 'ScrollView', web: 'overflow:auto' },
  kav1: { kb: 1 }, kav2: { kb: 2 }, kav3: { kb: 3 }, ksv: { kb: 4 }, custom: { tag: 'Custom' }, button: { role: 'button' }, link: { role: 'link' },
  rel: { css: 'position:relative' }, abs: { css: 'position:absolute;left:0;top:0' }, fixed: { css: 'position:fixed;left:0;top:0' }, sticky: { css: 'position:sticky;top:0' },
  opacity: { css: LAYERS.opacity }, isolation: { css: LAYERS.isolation }, transform: { css: 'transform:translateX(0px)' },
};
const KEEP = ['clip', 'scroll', 'sview', 'kav1', 'kav2', 'kav3', 'ksv', 'custom', 'button', 'link'];
const POS = { none: '', rel: 'position:relative', abs: 'position:absolute;left:0;top:0', fixed: 'position:fixed;left:0;top:0', sticky: 'position:sticky;top:0' };
const box = (b, top = 0) => [POS[b.pos].replace('top:0', `top:${b.pos === 'sticky' ? 0 : top}px`), b.layer && LAYERS[b.layer], b.z != null && `z-index:${b.z}`].filter(Boolean).join(';');

const around = (n) => Array.from({ length: n }, () => (p(0.6) ? 'plain' : pick(Object.keys(KIND).slice(1))));
function other(inFlex, zMax) {
  const pos = pick(['none', 'none', 'none', 'none', 'rel', 'rel', 'abs', 'fixed', 'fixed', 'sticky', 'sticky']);
  const layer = p(0.35) ? pick(Object.keys(LAYERS)) : null;
  const z = p(0.3) && (pos !== 'none' || inFlex) ? int(0, zMax) : null;
  const kind = p(0.12) ? pick(['ksv', 'kav1', 'kav3', 'button', 'link', 'clip']) : 'plain';
  return { pos, layer, z, kind, wraps: pos !== 'none' && p(0.15) ? int(1, 2) : 0 };
}
// A page is a flat list of nodes, parents first.
class Page {
  nodes = []; qs = [];
  add(parent, kind, css, extra = {}) { const k = KIND[kind]; return this.nodes.push({ parent, tag: k.tag ?? 'View', role: k.role ?? null, kb: k.kb ?? 0, css: [css, k.css].filter(Boolean).join(';'), web: k.web ?? '', ...extra }) - 1; }
}
const SIZE = (h) => `width:200px;height:${h}px;flex-shrink:0`;
function chain(pg, parent, kinds, css, last = css) {
  for (const [i, k] of kinds.entries()) {
    const c = i === 0 ? css : last;
    if (k === 'kav3') { parent = pg.add(parent, 'plain', c); parent = pg.add(parent, 'kav3', last); } else parent = pg.add(parent, k, c);
  }
  return parent;
}
// The change of the page for the box: on the outermost wrapper that keeps its children, else on the box.
function fixT(sc) {
  const k = sc.wrap.findIndex((w) => KEEP.includes(w));
  return k < 0 ? { t: true, w: -1 } : { t: false, w: k };
}
function build(sc, v) {
  const pg = new Page(), f = fixT(sc), H = sc.list ? 200 : 60;
  const fixed = v === 'V1' || v === 'V2';
  let parent = chain(pg, -1, sc.around, SIZE(H));
  const place = (o, i) => {
    const change = v === 'V2' && o.pos === 'none' && (o.layer || o.z != null) && (o.after || (o.z ?? 0) > (sc.t.z ?? 0));
    const b = { ...o, pos: change ? 'rel' : o.pos }, flow = b.pos !== 'abs' && b.pos !== 'fixed';
    const top = sc.list && o.after ? 108 : 0, h = sc.list ? 40 : 60;
    const back = sc.list && o.after ? 'margin-top:-20px;margin-bottom:-20px' : `margin-bottom:${-h}px`;
    let at = parent;
    for (let w = 0; w < o.wraps; w++) at = pg.add(at, 'plain', `${SIZE(h)};${w ? '' : back}`);
    const size = `width:40px;height:${h}px;flex-shrink:0;margin-left:${i * 50}px;${flow && !o.wraps ? back : ''}`;
    if (o.kind === 'kav3') { at = pg.add(at, 'plain', `${size};${box(b, top)}`); o.n = pg.add(at, 'kav3', `width:40px;height:${h}px`, { c: 'o' }); } else o.n = pg.add(at, o.kind, `${size};${box(b, top)}`, { c: 'o' });
  };
  const putT = (at, h, back) => {
    for (const [i, w] of sc.wrap.entries()) {
      const mine = `${SIZE(h)};${i ? '' : back}${fixed && f.w === i ? `;position:relative${sc.t.z != null ? `;z-index:${sc.t.z}` : ''}` : ''}`;
      if (w === 'kav3') { at = pg.add(at, 'plain', mine); at = pg.add(at, 'kav3', SIZE(h)); } else at = pg.add(at, w, mine);
    }
    const pos = ((fixed && f.t) || v === 'VT') && sc.t.pos === 'none' && !(sc.list === 'styled') ? 'rel' : sc.t.pos;
    return pg.add(at, 'plain', `${SIZE(h)};${sc.wrap.length ? '' : back};${box({ ...sc.t, pos })}`, { c: 't' });
  };
  let t, q = [];
  if (!sc.list) {
    sc.o.forEach((o, i) => { if (!o.after) place(o, i); });
    t = putT(parent, 60, 'margin-bottom:-60px');
    sc.o.forEach((o, i) => { if (o.after) place(o, i); });
    sc.o.forEach((o, i) => q.push([t, o.n, i * 50 + 20, 30]));
  } else {
    const styled = sc.list === 'styled', up = styled && fixed ? `;position:relative;z-index:${sc.t.z}` : '';
    const list = styled ? pg.add(parent, 'plain', `${SIZE(128)}${up}`, { tag: 'List', web: 'position:relative;overflow-y:auto' }) : pg.add(parent, 'plain', `${SIZE(128)};position:relative`);
    const row = (i) => styled ? pg.add(list, 'plain', 'width:100%;height:64px', { slot: [i, i * 64], web: `position:absolute;left:0;right:0;top:${i * 64}px;display:block` }) : pg.add(list, 'plain', `position:absolute;left:0;right:0;top:${i * 64}px;height:64px`, { web: 'display:block' });
    const keepParent = parent;
    if (sc.last) row(0); const first = row(sc.last ? 1 : 0);
    const inner = pg.add(first, 'plain', SIZE(64));
    sc.o.forEach((o, i) => { if (o.at === 'row') { parent = inner; place(o, i); parent = keepParent; } });
    t = putT(inner, 150, '');
    const w2 = sc.last ? -1 : pg.add(row(1), 'plain', SIZE(64));
    sc.o.forEach((o, i) => { if (o.at === 'next') { parent = w2; place(o, i); parent = keepParent; } });
    sc.o.forEach((o, i) => { if (o.after) place(o, i); });
    sc.o.forEach((o, i) => q.push([t, o.n, i * 50 + 20, o.at === 'row' ? 20 : o.at === 'next' ? 84 : 118]));
  }
  pg.qs = q; return pg;
}
const scenes = [], pages = [];
function put(sc) {
  const keep = sc.wrap.some((w) => KEEP.includes(w)); sc.keep = keep; sc.id = scenes.length; scenes.push(sc);
  for (const v of ['V0', 'V1', 'V2', ...(keep ? ['VT'] : [])]) { const pg = build(sc, v); pages.push({ s: sc.id, v, nodes: pg.nodes, qs: pg.qs }); }
}
const tbox = () => { const z = p(0.35) ? int(0, 2) : null; return { pos: 'none', layer: z != null && p(0.6) ? null : pick(Object.keys(LAYERS)), z }; };
for (let i = 0; i < nMain; i++) {
  const a = around(int(0, 3)), bare = p(0.12) && a.length > 0;
  const wrap = bare ? [] : Array.from({ length: int(1, 3) }, () => (p(0.78) ? 'plain' : pick(KEEP)));
  const o = Array.from({ length: int(2, 4) }, () => ({ ...other(a.length > 0, 2), after: p(0.5) }));
  put({ around: a, wrap, t: tbox(), o });
}
for (let i = 0; i < nList; i++) {
  const z = int(1, 2), wrap = Array.from({ length: int(0, 2) }, () => (p(0.75) ? 'plain' : pick(KEEP)));
  const a = around(int(0, 2));
  const lower = (x) => { if (x.z != null && x.z >= z) x.z = z - 1; return x; };
  const o = [{ ...lower(other(true, 1)), at: 'next' }, { ...lower(other(a.length > 0, 1)), at: 'end', after: true }, { ...lower(other(a.length > 0, 1)), at: 'end', after: true }, { ...lower(other(true, 1)), at: p(0.5) ? 'row' : 'next' }];
  if (o.length) { for (const x of o) { if (x.at !== 'end') { x.at = 'end'; x.after = true; } } }
  put({ list: pick(['styled', 'styled', 'styled', 'plain']), last: true, around: a, wrap, t: { pos: pick(['none', 'none', 'rel', 'abs']), layer: p(0.3) ? pick(Object.keys(LAYERS)) : null, z }, o });
}
// What `position: relative` also changes: what is hit at a point must be the same in both engines and differ with it.
const facts = [];
for (const [name, css, child, x, y] of [['top starts to move it', 'top:20px;width:100px;height:40px', null, 10, 10],
  ['an absolute box in it is placed from it', 'margin-left:50px;width:100px;height:40px', 'position:absolute;left:0;top:0;width:30px;height:30px', 10, 10],
  ['an absolute box in it is cut with it', 'overflow:hidden;width:40px;height:40px', 'position:absolute;left:60px;top:0;width:30px;height:30px', 70, 10]])
  for (const rel of [0, 1]) for (const deep of [0, 1]) {
    const pg = new Page(), outer = pg.add(-1, 'plain', SIZE(60)); let n = pg.add(outer, 'plain', `${css};flex-shrink:0;${rel ? 'position:relative' : ''}`, { c: 't' });
    if (child) { if (deep) n = pg.add(n, 'plain', 'width:10px;height:10px'); pg.add(n, 'plain', child, { c: 'o' }); }
    facts.push({ name, rel, deep }); pages.push({ s: -facts.length, v: 'F', nodes: pg.nodes, qs: [[1, pg.nodes.length - 1, x, y]] });
  }
writeFileSync(`${out}/scenes.json`, JSON.stringify({ scenes, facts })); writeFileSync(`${out}/pages.json`, JSON.stringify(pages));
writeFileSync(`${out}/pages.tsv`, pages.map((g, i) => [`S\t${i}\tbody { margin: 0 } ${g.nodes.map((n, k) => `.n${k} { ${n.css} }`).join(' ')}`, ...g.nodes.map((n) => `N\t${n.parent}\t${n.tag}\t${n.role ?? '-'}\t${n.kb}\t${n.slot ? n.slot.join('\t') : '-\t-'}`), ...g.qs.map((q) => `Q\t${q.join('\t')}`), 'E'].join('\n')).join('\n') + '\n');
console.log(`seed ${seed0}: ${scenes.length} scenes, ${pages.length} pages, ${pages.reduce((a, g) => a + g.qs.length, 0)} queries`);
