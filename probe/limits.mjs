// node limits.mjs <out>: the two differences from Chromium that are written down as limits, each with a page next to it that has none.
import { writeFileSync } from 'node:fs'; import { SHEET, WEB } from './sheet.mjs';
const X = '.fi:focus-within .fa::after{content:"F"}\n', v = (p, c = '', a = {}) => ({ p, t: 'v', c, a }), h = (p, c, x, a = {}) => ({ p, t: 't', c, x, a: { role: 'heading', ...a } }), pages = []; const add = (set, nodes, steps) => pages.push({ id: pages.length, set, nodes, steps });
const F = () => [v(-1, 'fi'), v(0), { p: 1, t: 'i', c: 'w', a: {} }, h(0, 'fa', 'Name'), v(0)];
add('focus moved', F(), [[['focus', 2]], [['move', 1, 4]], [['class', 4, 'pd']]]); add('focus stays', F(), [[['focus', 2]], [['move', 3, 4]], [['class', 4, 'pd']]]);
for (const c of ['cl ax', 'ax', 'cl ax no', 'el ax']) for (const x of [' lead', 'lead']) add(`cut "${c}" "${x}"`, [v(-1), h(0, c, 'two  gaps', { 'data-x': 'longword long' })], [[['attr', 1, 'data-x', x]], [['class', 0, 'pd']]]);
const N = (c, attrs) => [v(-1), v(0, '', { role: 'group', 'aria-labelledby': 'z' }), { p: 0, t: 't', c, x: 'Mixed', a: { id: 'z', ...attrs } }];
add('hidden by a style, upper case', N('', {}), [[['class', 2, 'up no2']], [['class', 2, 'up gone2']], [['class', 2, 'gone2']]]); add('aria-hidden with signs', N('', {}), [[['class', 2, 'b1 a2']], [['attr', 2, 'aria-hidden', 'true']], [['class', 2, '']]]);
add('hidden by a style, with signs', N('', {}), [[['class', 2, 'b1 a2']], [['class', 2, 'b1 a2 gone2']], [['class', 2, 'gone2']]]); const Q = (c) => [v(-1), { p: 0, t: 'i', c: 'w', a: { id: 'f0' } }, { p: 0, t: 'l', c: '', a: { for: 'f0' } }, { p: 2, t: 't', c, x: 'aa', a: {} }, { p: 2, t: 't', c: '', x: 'bb', a: {} }]; add('an empty sign between two texts', Q(''), [[['class', 3, 'ae']], [['class', 3, 'a2']], [['class', 3, '']]]);
writeFileSync(process.argv[2], JSON.stringify({ sheet: SHEET + X + '.gone2{display:none}\n', web: WEB, pages })); console.log('pages', pages.length);
