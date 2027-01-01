// node small.mjs <n3.json> <out>: the smallest pages for single rows of the big sets.
import { readFileSync as R, writeFileSync as W } from 'node:fs'; const [, , src, out] = process.argv, q = JSON.parse(R(src)), pages = [];
const add = (name, nodes, steps = []) => pages.push({ id: pages.length, name, set: 'tree', nodes: [[-1, 'v', '', undefined, {}], ...nodes].map(([p, t, c, x, a = {}]) => ({ p, t, c, ...(x === undefined ? {} : { x }), a })), steps });
const F = (by, err) => [0, 'i', 'w', undefined, { ...(by ? { 'aria-describedby': by } : {}), 'aria-invalid': 'true', 'aria-errormessage': err }], t = (id, x, more = {}) => [0, 't', '', x, { id, ...more }], H = { 'aria-hidden': 'true' };
add('described by c (hidden) and a, error a', [t('c', 'one', H), t('a', 'two'), F('c a', 'a')]);
add('described by c and a, error a', [t('c', 'one'), t('a', 'two'), F('c a', 'a')]);
add('described by a, error a', [t('a', 'two'), F('a', 'a')]);
add('described by c, error a', [t('c', 'one'), t('a', 'two'), F('c', 'a')]);
add('described by c (hidden), error a', [t('c', 'one', H), t('a', 'two'), F('c', 'a')]);
add('error a', [t('a', 'two'), F('', 'a')]);
add('described by c (hidden) and a, error a, equal words', [t('c', 'x', H), t('a', 'x'), F('c a', 'a')]);
add('described by c (hidden), error c', [t('c', 'one', H), F('c', 'c')]);
add('error c (hidden)', [t('c', 'one', H), F('', 'c')]);
// a transform that goes from an element that another one names
for (const [n, cls] of [['own', 'up'], ['around', 'up']]) for (const more of [0, 1]) { const inner = n === 'own' ? [[0, 't', 'fb up', 'x', { id: 'c' }]] : [[0, 'v', 'fb up', undefined, { id: 'c' }], [1, 't', 'fb', 'x', {}]]; const g = inner.length + 1;
  add(`transform ${n} goes${more ? ', another text changes twice' : ''}`, [...inner, [0, 'v', '', undefined, { role: 'group', 'aria-labelledby': 'c' }], [0, 't', 'fb', 'z', {}]], [[['class', 1, 'fb'], ...(more ? [['text', g + 1, 'y'], ['text', g + 1, 'y']] : [])], [['class', 1, 'fb up']]]); }
add('container transform', [[0, 'v', 'cq w2', undefined, { id: 'c' }], [1, 't', 'fb qu', 'x', {}], [0, 'v', '', undefined, { role: 'group', 'aria-labelledby': 'c' }]], [[['class', 1, 'fb']], [['class', 1, 'cq w1']], [['class', 1, 'cq w2']]]);
add('container transform, label', [[0, 'v', 'cq w2', undefined, {}], [1, 'l', 'fb qu', 'x', { for: 'f' }], [0, 'i', 'w', undefined, { id: 'f' }]], [[['class', 1, 'fb']], [['class', 1, 'cq w1']], [['class', 1, 'cq w2']]]);
add('container sign, label', [[0, 'v', 'cq w2', undefined, {}], [1, 'l', 'fb qa', 'x', { for: 'f' }], [0, 'i', 'w', undefined, { id: 'f' }]], [[['class', 1, 'fb']], [['class', 1, 'cq w1']], [['class', 1, 'cq w2']]]);
// single rows with one difference taken out
const cut = (id, name, f, k) => { const p = JSON.parse(JSON.stringify(q.pages[id])); p.steps = p.steps.slice(0, k); if (f) f(p); pages.push({ ...p, id: pages.length, name: `${id} ${name}` }); };
cut(1194, 'as it is', 0, 4); cut(1194, 'label 4 without for', (p) => { delete p.nodes[4].a.for; }, 4);
cut(1778, 'as it is', 0, 7); cut(1778, 'id of 10 is not a', (p) => { p.nodes[10].a.id = 'zz'; }, 7);
cut(1627, 'as it is', 0, 5); cut(1627, 'label 1 without for', (p) => { delete p.nodes[1].a.for; }, 5);
cut(1641, 'as it is', 0, 6); cut(1641, 'f0 once', (p) => { p.nodes[1].a.id = 'zz'; }, 6);
cut(1628, 'as it is', 0, 2); cut(1628, 'f0 once', (p) => { p.nodes[1].a.id = 'zz'; }, 2);
cut(773, 'as it is', 0, 6); cut(773, 'label 3 without for', (p) => { for (const s of p.steps) for (const o of s) if (o[0] === 'attr' && o[1] === 3 && o[2] === 'for') o[3] = 'zz'; delete p.nodes[3].a.for; }, 6);
cut(1682, 'as it is', 0, 2); cut(706, 'as it is', 0, 5); cut(1315, 'as it is', 0, 7); cut(475, 'as it is', 0, 5);
W(out, JSON.stringify({ ...q, pages })); console.log('pages', pages.length);
