// node gen2.mjs <count> <seed> <out>: pages for names that change in a restyle. Ops: class, attr (null removes), text, move [i, parent], insert [i], focus [i or -1].
import { writeFileSync } from 'node:fs'; import { SHEET, WEB } from './sheet.mjs';
const [, , count, seed, out] = process.argv; let s = +seed >>> 0; const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[(rnd() * a.length) | 0], odds = (p) => rnd() < p; const pages = []; const add = (set, nodes, steps) => pages.push({ id: pages.length, set, nodes, steps });
const EXTRA = `.cq{container-type:inline-size}.w1{width:120px}.w2{width:300px}.qn::after{content:"n"}.qe::after{content:"E"}
@container (min-width:200px){.qa::after{content:"Q"}.qb::before{content:"q "}.qn::after{content:"N"}.qe::after{content:""}.qw{width:250px}}
.fi:focus-within .fa::after{content:"F"}.hide .hd{display:none}
`;
const v = (p, c = '', a = {}) => ({ p, t: 'v', c, a }), t = (p, c, x, a = {}) => ({ p, t: 't', c, x, a });
// 1. A walk that stops, and something in between that changes in the same commit. 0 root, 1 outer, 2 middle, 3 inner, then texts.
const MID = [{}, { role: 'heading' }, { role: 'group' }, { 'aria-label': 'Mid' }, { 'aria-hidden': 'true' }];
const CHANGE = [['aria-label', 'New'], ['aria-label', null], ['aria-hidden', 'true'], ['aria-hidden', null], ['role', 'button'], ['role', null]];
for (const role of ['button', 'heading', 'group']) for (const mid of MID) for (const [k, x] of CHANGE) for (const first of [0, 1]) {
  const nodes = [v(-1), v(0, '', { role }), v(1, '', mid), v(2), v(3, '', { 'aria-label': 'Own' }), t(4, 'oa', 'a'), t(3, 'cs', 'b'), t(2, 'ce', 'c'), t(1, 'ob', 'd')];
  if (first) nodes.splice(4, 5, t(3, 'cs', 'b'), v(3, '', { 'aria-label': 'Own' }), t(5, 'oa', 'a'), t(2, 'ce', 'c'), t(1, 'ob', 'd')); const own = first ? 5 : 4;
  add('between', nodes, [[['class', 0, 'on'], ['attr', 2, k, x]], [['class', 0, ''], ['attr', own, 'aria-label', null]], [['attr', own, 'aria-label', 'Own'], ['class', 0, 'on']], [['attr', 2, 'aria-label', null], ['attr', 2, 'aria-hidden', null], ['class', 0, '']], [['move', own, 1], ['class', 0, 'on']], [['move', own, 3], ['attr', own, 'aria-label', null], ['class', 0, '']]]); }
// 2. Labels: `for` and a label around its control.
for (const around of [0, 1]) for (const sign of ['oa', 'ob', 'ce', 'cs', 'oa qa', 'qn', 'qe', 'qb']) for (const place of ['self', 'child', 'nested']) for (const hidden of [0, 1]) {
  const sc = place === 'self' ? sign : ''; const nodes = [v(-1), v(0, 'cq w1'), { p: 1, t: 'l', c: sc, a: around ? {} : { for: 'f' }, ...(place === 'self' && !around ? { x: 'Name' } : {}) }];
  if (place === 'child') nodes.push(v(2), t(3, sign, 'word')); if (place === 'nested') nodes.push(t(2, sign, 'word')); if (around && place === 'self') nodes.push(t(2, '', 'word'));
  nodes.push({ p: around ? 2 : 1, t: 'i', c: 'w', a: around ? {} : { id: 'f' } }); if (hidden) nodes.push(t(2, sign, 'hid', { 'aria-hidden': 'true' }));
  if (!around && place === 'self' && hidden) { nodes.pop(); }
  add('labels', nodes, [[['class', 0, 'on']], [['class', 1, 'cq w2']], [['class', 0, '']], [['class', 1, 'cq w1']], [['class', 0, 'on'], ['class', 1, 'cq w2']], [['class', 0, ''], ['class', 1, 'cq w1']]]); }
// 3. Container queries: one pass, a container in a container, and a change of both kinds in one commit.
for (const role of ['button', 'heading', 'link', 'group']) for (const sign of ['qa', 'qb', 'qn', 'qe', 'cs qa', 'oa qn', 'ob qe', 'qa qb']) for (const deep of [0, 1, 2]) for (const where of ['in', 'out']) {
  const nodes = [v(-1, '', where === 'out' ? { role } : {}), v(0, 'cq w1')]; let p = 1; for (let k = 0; k < deep; k++) { nodes.push(v(p, 'cq w1 qw')); p = nodes.length - 1; }
  nodes.push(v(p, '', where === 'in' ? { role } : {})); p = nodes.length - 1; nodes.push(t(p, sign, 'word'), t(p, 'oa', 'other'), v(p, '', { 'aria-label': 'Own' })); nodes.push(t(nodes.length - 1, sign, 'in'));
  add('container', nodes, [[['class', 1, 'cq w2']], [['class', 0, 'on'], ['class', 1, 'cq w1']], [['class', 0, ''], ['class', 1, 'cq w2']], [['class', 0, 'on']], [['class', 0, ''], ['class', 1, 'cq w1'], ['attr', p, 'aria-label', 'New']], [['attr', p, 'aria-label', null], ['class', 1, 'cq w2']]]); }
// 4. A text in the line of a text, at any depth.
for (const role of ['button', 'heading', 'link', '']) for (const sign of ['oa', 'ob', 'ce', 'cs', 'oa ob']) for (const deep of [1, 2, 3]) for (const on of ['outer', 'text']) { const nodes = [v(-1, '', on === 'outer' && role ? { role } : {}), t(0, '', undefined, on === 'text' && role ? { role } : {})]; delete nodes[1].x; nodes.push(t(1, '', 'start ')); let p = 1; for (let k = 1; k < deep; k++) { const e = t(p, ''); delete e.x; nodes.push(e); p = nodes.length - 1; } nodes.push(t(p, sign, 'word'), t(1, '', ' end'));
  const at = nodes.length - 2; add('line', nodes, [[['class', 0, 'on']], [['class', 0, '']], [['class', at, 'a2']], [['class', at, 'b1']], [['class', at, '']], [['class', at, sign], ['class', 0, 'on']]]); }
// 5. Focus that goes in the commit that hides its element.
for (const role of ['button', 'heading', 'group']) for (const lab of [0, 1, 2]) for (const sign of ['fa', 'fa cs', 'oa fa']) { const nodes = [v(-1), v(0, 'fi', { role }), t(1, sign, 'word'), { p: 1, t: 'i', c: 'w hd', a: {} }]; if (lab) nodes.push({ p: 1, t: 'l', c: sign, x: 'Name', a: { for: 'f' } }, { p: 0, t: 'i', c: 'w', a: { id: 'f' } }); if (lab === 2) nodes[1].a = { 'aria-label': 'Given', role };
  add('focus', nodes, [[['focus', 3]], [['class', 0, 'hide']], [['class', 0, '']], [['focus', 3]], [['class', 0, 'on hide']], [['class', 0, '']]]); }
// 6. Random trees and random commits.
const word = () => pick(['word', 'two words', 'a', 'b', 'Mixed Case', '한글']), SIGN = ['oa', 'ob', 'ce', 'cs', 'qa', 'qb', 'qe', 'qn', 'fa', 'b1', 'a2', 'ae', 'bs', 'au'];
const signs = () => [pick(SIGN), odds(.4) ? pick(SIGN) : ''].filter(Boolean).join(' '), look = () => odds(.25) ? pick(['fr', 'if', 'ib', 'up', 'ab', 'hi', 'no']) + ' ' : '';
for (let n = 0; n < +count; n++) { const nodes = [v(-1, pick(['', 'on', 'fi', 'on fi']), odds(.3) ? { role: pick(['button', 'heading', 'group']) } : {})]; const size = 5 + (rnd() * 9 | 0), late = [];
  for (let j = 0; j < size; j++) { const boxes = nodes.map((e, k) => k).filter((k) => nodes[k].t === 'v'); const p = odds(.6) ? boxes.at(-1) : pick(boxes); const a = {}; if (odds(.35)) a.role = pick(['heading', 'button', 'link', 'checkbox', 'group', 'status', 'tab', 'tooltip']); if (odds(.1)) a['aria-label'] = pick(['Given', 'Own']); if (odds(.06)) a['aria-hidden'] = 'true';
    const r = rnd(); let e; if (r < .4) e = v(p, [odds(.3) ? 'cq ' + pick(['w1', 'w2', 'w1 qw']) : '', odds(.15) ? pick(SIGN) : '', odds(.1) ? 'hd' : ''].filter(Boolean).join(' '), a); else if (r < .85) e = t(p, look() + (odds(.85) ? signs() : ''), word(), a); else if (r < .92) { const id = 'f' + j; nodes.push({ p, t: 'i', c: odds(.3) ? 'w hd' : 'w', a: { id } }); e = { p, t: 'l', c: signs(), x: word(), a: { for: id } }; } else { delete a.role; e = t(p, '', undefined, a); delete e.x; nodes.push(e); const q = nodes.length - 1; nodes.push(t(q, signs(), word())); e = t(q, odds(.5) ? signs() : '', word()); }
    if (e.p !== undefined && nodes[e.p].t === 'v' && odds(.1)) { e.late = true; } nodes.push(e); if (e.late) late.push(nodes.length - 1); }
  const par = nodes.map((e) => e.p), under = (k, q) => { while (q >= 0) { if (q === k) return true; q = par[q]; } return false; }; const steps = [];
  for (let k = 0; k < 5; k++) { const ops = []; const m = 1 + (rnd() * 4 | 0); for (let j = 0; j < m; j++) { const i = 1 + (rnd() * (nodes.length - 1) | 0), e = nodes[i], o = rnd();
      if (o < .35) ops.push(['class', 0, pick(['', 'on', 'fi', 'on fi', 'hide', 'on hide', 'fi hide'])]); else if (o < .5) { const q = nodes.map((e, k) => k).filter((k) => /\bcq\b/.test(nodes[k].c)); if (q.length) ops.push(['class', pick(q), 'cq ' + pick(['w1', 'w2', 'w1 qw'])]); } else if (o < .6) ops.push(['attr', i, 'aria-label', pick(['New', null, null])]); else if (o < .66) ops.push(['attr', i, 'aria-hidden', pick(['true', null])]); else if (o < .7 && e.t !== 'i' && e.t !== 'l' && nodes[e.p].t === 'v') ops.push(['attr', i, 'role', pick(['button', 'heading', 'group'])]); else if (o < .77 && e.x !== undefined) ops.push(['text', i, word()]); else if (o < .85 && e.t === 't' && e.x !== undefined) ops.push(['class', i, signs()]); else if (o < .94 && nodes[e.p].t === 'v' && !e.late) { const to = nodes.map((e, k) => k).filter((k) => nodes[k].t === 'v' && !nodes[k].late && !under(i, k)); const q = pick(to); par[i] = q; ops.push(['move', i, q]); } else if (late.length) { const q = late.shift(); nodes[q].late = 2; ops.push(['insert', q]); } else { const f = nodes.map((e, k) => k).filter((k) => nodes[k].t === 'i'); if (f.length) ops.push(['focus', odds(.3) ? -1 : pick(f)]); } }
    steps.push(ops.length ? ops : [['class', 0, k % 2 ? 'on' : '']]); }
  for (const e of nodes) if (e.late) e.late = true; add('tree', nodes, steps); }
writeFileSync(out, JSON.stringify({ sheet: SHEET + EXTRA, web: WEB, pages })); console.log('pages', pages.length, 'states', pages.reduce((a, p) => a + 1 + p.steps.length, 0));
