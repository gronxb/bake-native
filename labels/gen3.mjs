// node gen3.mjs <count> <seed> <out>: pages full of labels, fields and named groups, with eight commits each. The ops are those of gen2.mjs.
import { writeFileSync } from 'node:fs'; import { SHEET, WEB } from './sheet.mjs';
const [, , count, seed, out] = process.argv; let s = +seed >>> 0;
const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[(rnd() * a.length) | 0], odds = (p) => rnd() < p;
const EXTRA = '.cq{container-type:inline-size}.w1{width:120px}.w2{width:300px}.qn::after{content:"n"}@container (min-width:200px){.qa::after{content:"Q"}.qn::after{content:"N"}}.fi:focus-within .fa::after{content:"F"}.hide .hd{display:none}\n';
const word = () => pick(['word', 'two words', 'a', 'b', 'Mixed Case', '한글', 'Name']), look = () => pick(['', '', '', 'oa', 'ob', 'ce', 'cs', 'qa', 'qn', 'fa', 'up', 'hi', 'no', 'oa qn', 'up ob']);
const F = ['f1', 'f2'], L = ['l1', 'l2', 'l3'], pages = [];
for (let n = 0; n < +count; n++) {
  const nodes = [{ p: -1, t: 'v', c: pick(['', 'on', 'fi', 'on fi']), a: {} }], add = (e) => nodes.push(e) - 1, boxes = [0, 0, 0].map(() => add({ p: 0, t: 'v', c: pick(['', 'cq w1', 'cq w2']), a: {} })), late = [];
  const label = (p, id) => { const at = add({ p, t: 'l', c: look(), a: { for: pick(F), ...(id ? { id } : {}) }, ...(odds(.6) ? { x: word() } : {}) });
    if (nodes[at].x === undefined) for (let k = 0; k < 1 + rnd() * 2; k++) add({ p: at, t: 't', c: look(), x: word(), a: odds(.15) ? { 'aria-label': 'Part' } : {} });
    if (nodes[at].x === undefined && odds(.05)) add({ p: at, t: 'i', c: '', a: { value: '3' } }); if (nodes[at].x === undefined && odds(.05)) add({ p: at, t: 't', c: '', x: 'x', a: { 'aria-labelledby': pick(L) } }); return at; };
  L.forEach((id) => label(pick(boxes), id)); if (odds(.5)) { const b = add({ p: pick(boxes), t: 'v', c: '', a: {}, late: true }); label(b); late.push(b); }
  add({ p: pick(boxes), t: 'i', c: 'w hd', a: {} }); const hd = nodes.length - 1; F.forEach((id) => add({ p: 0, t: 'i', c: 'w', a: { id } })); [0, 1].forEach(() => add({ p: 0, t: 'v', c: '', a: { role: 'group', 'aria-labelledby': pick(['l1', 'l2', 'l3', 'l1 l2']) } }));
  const of = (f) => nodes.map((_, i) => i).filter((i) => f(nodes[i])), labels = of((e) => e.t === 'l'), texts = of((e) => e.x !== undefined && e.t !== 'i'), parts = of((e) => e.t === 't' || e.t === 'l'), fields = of((e) => e.a.id?.[0] === 'f'), steps = [];
  for (let k = 0; k < 8; k++) { const ops = []; for (let j = 0; j < 1 + rnd() * 2.5; j++) { const o = rnd();
    if (o < .25) ops.push(['text', pick(texts), word()]); else if (o < .35) ops.push(['attr', pick(parts), 'aria-label', pick(['New', 'Own', null, null])]); else if (o < .43) ops.push(['attr', pick([...parts, ...boxes]), 'aria-hidden', pick(['true', null])]);
    else if (o < .58) ops.push(['class', pick(parts), look()]); else if (o < .64) ops.push(['class', pick(boxes), pick(['', 'cq w1', 'cq w2', 'no', 'hi'])]); else if (o < .7) ops.push(['class', 0, pick(['', 'on', 'fi', 'on fi', 'hide', 'fi hide'])]);
    else if (o < .78) ops.push(['attr', pick(labels), 'for', pick([...F, 'none', null])]); else if (o < .82) ops.push(['attr', pick(fields), 'id', pick([...F, 'other'])]); else if (o < .86) ops.push(['attr', pick(labels), 'id', pick([...L, null])]);
    else if (o < .94) { const i = pick([...labels, ...boxes]), to = nodes[i].t === 'v' ? 0 : pick(boxes.concat(0)); if (!nodes[nodes[i].p]?.late) ops.push(['move', i, to]); } else if (o < .97 && late.length) ops.push(['insert', late.shift()]); else ops.push(['focus', odds(.3) ? -1 : hd]); }
    steps.push(ops.length ? ops : [['class', 0, k % 2 ? 'on' : '']]); }
  pages.push({ id: n, set: 'tree', nodes, steps });
}
writeFileSync(out, JSON.stringify({ sheet: SHEET + EXTRA, web: WEB, pages })); console.log('pages', pages.length, 'states', pages.reduce((a, p) => a + 1 + p.steps.length, 0));
