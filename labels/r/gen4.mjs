// node gen4.mjs <count> <seed> <out>: many commits on one page. A label changes early, late (after the focus went, in a container query) or not at all.
import { writeFileSync } from 'node:fs'; import { SHEET, WEB } from './sheet.mjs';
const [, , count, seed, out] = process.argv; let s = +seed >>> 0; const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[(rnd() * a.length) | 0], odds = (p) => rnd() < p; const pages = []; const add = (set, nodes, steps) => pages.push({ id: pages.length, set, nodes, steps });
const EXTRA = `.fb{width:200px;height:20px}.gn{display:none}.vs{visibility:visible}.cq{container-type:inline-size}.w1{width:120px}.w2{width:300px}.hide .hd{display:none}
.fi:focus-within .fa::after{content:"F"}.fi:focus-within .fu{text-transform:uppercase}.fi:focus-within .fg{display:none}
@container (min-width:200px){.qa::after{content:"Q"}.qu{text-transform:uppercase}.qg{display:none}}
`;
const v = (p, c = '', a = {}) => ({ p, t: 'v', c, a }), t = (p, c, x, a = {}) => ({ p, t: 't', c, ...(x === undefined ? {} : { x }), a }), f = (p, a = {}, c = 'w') => ({ p, t: 'i', c, a }), l = (p, c, x, a = {}) => ({ p, t: 'l', c, ...(x === undefined ? {} : { x }), a });
// Who points at id `k`, as the children 1 to 4 of 0.
const WHO = (k) => [v(0, '', { role: 'group', 'aria-labelledby': k }), f(0, { 'aria-label': 'box', 'aria-invalid': 'true', 'aria-errormessage': k }), v(0, '', { role: 'group', 'aria-describedby': k }), f(0, { id: 'f' })];

// The text of a source changes early (a class of the page), late, or by itself. Fields and a button around are outside, so nothing else asks them.
const EARLY = ['oa', 'ob', 'ce', 'cs'], LATE = ['fa', 'fu', 'fg', 'qa', 'qu', 'qg'], word = () => pick(['word', 'two words', 'x', 'Mixed', '한글', 'longer label text']);
const signs = () => { const r = rnd(); return r < .2 ? '' : r < .4 ? pick(EARLY) : r < .8 ? pick(LATE) : pick(LATE) + ' ' + pick([...EARLY, ...LATE]); };
for (let n = 0; n < +count; n++) { const nodes = [v(-1), f(0, { id: 'f0' }), f(0, { id: 'f1' }), v(0, '', { role: 'group', 'aria-labelledby': pick(['s0', 's1 s0', 's2']) }), v(0, 'fi', odds(.5) ? { role: pick(['button', 'heading']) } : {}), v(4, 'cq w1'), f(5, {}, 'w hd')], texts = [], labels = []; const k = 2 + (rnd() * 3 | 0);
  for (let j = 0; j < k; j++) { const p = odds(.8) ? 5 : 4, a = odds(.75) ? { for: 'f' + (rnd() * 2 | 0) } : {}; if (odds(.7)) a.id = 's' + j; const lab = a.for !== undefined, shape = rnd();
    if (shape < .5) { nodes.push({ p, t: lab ? 'l' : 't', c: signs() + (odds(.3) ? ' fb' : ''), x: word(), a }); texts.push(nodes.length - 1); } else if (shape < .8) { nodes.push({ p, t: lab ? 'l' : 't', c: odds(.5) ? signs() : '', a }); const q = nodes.length - 1; nodes.push(t(q, signs(), word()), t(q, signs(), word())); texts.push(q + 1, q + 2); if (lab) labels.push(q); continue; } else { nodes.push(v(p, '', lab ? {} : a)); const q = nodes.length - 1; nodes.push({ p: q, t: lab ? 'l' : 't', c: signs(), x: word(), a: lab ? a : {} }); texts.push(q + 1); } if (lab) labels.push(nodes.length - 1); }
  let focus = 0, root = '', box = 'w1'; const steps = [];
  for (let c = 0; c < 10; c++) { const r = rnd(), ops = []; const cls = (x) => { root = x; ops.push(['class', 0, x]); }, w = () => { box = box === 'w1' ? 'w2' : 'w1'; ops.push(['class', 5, 'cq ' + box]); };
    if (r < .2) { if (/hide/.test(root)) cls(root.replace('hide', '').trim()); ops.push(['focus', 6]); focus = 1; } else if (r < .4) cls(/hide/.test(root) ? '' : 'hide'); else if (r < .6) w(); else if (r < .7) cls(root === 'on' ? '' : 'on'); else if (r < .78) { cls(pick(['hide', 'on hide', 'on'])); w(); } else if (r < .88) { ops.push(['text', pick(texts), word()]); if (odds(.3)) w(); } else if (r < .93 && labels.length) { ops.push(['attr', pick(labels), 'for', pick(['f0', 'f1'])]); if (odds(.5)) w(); } else /* nothing that a label shows */ ops.push(['class', 1, pick(['w', 'w pd'])]);
    steps.push(ops); }
  add('commits', nodes, steps); }
writeFileSync(out, JSON.stringify({ sheet: SHEET + EXTRA, web: WEB, pages })); const c = {}; for (const p of pages) c[p.set.split(' ')[0]] = (c[p.set.split(' ')[0]] ?? 0) + 1; console.log('pages', pages.length, 'states', pages.reduce((a, p) => a + 1 + p.steps.length, 0), JSON.stringify(c));
