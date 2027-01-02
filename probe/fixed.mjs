// Screens chosen by hand: the issue's tables, each accepted case and what is just outside it, and suspicions.
import { bundle, pages, one, same, line, B, P, G, L, H, S } from './lib.mjs';
const [, , engine, set] = process.argv;
const parent = await bundle(process.env.PARENT_DIR), head = await bundle(process.env.HEAD_DIR);
const I = (id, r) => B(id, r, 'input');
const K = ['Tab', 'Shift+Tab'];
const AT = ['el', 'parent', 'modal', 'document', 'window'];
const sets = {
  tables() {
    const abc = [B('a'), B('b'), B('c')];
    const out = [
      ['issue: nothing', S(abc, 'a', 'Tab')],
      ['issue: prevent', S(abc, 'a', 'Tab', H('modal', ['prevent']))],
      ['issue: prevent, focus c', S(abc, 'a', 'Tab', H('modal', ['prevent', ['focus', 'c']]))],
      ['issue: focus b', S(abc, 'a', 'Tab', H('modal', [['focus', 'b']]))],
      ['issue: document', S(abc, 'b', 'Tab', [])],
      ['last', S(abc, 'c', 'Tab')], ['first back', S(abc, 'a', 'Shift+Tab')],
      ['limit: stopNow, last', S(abc, 'c', 'Tab', H('el', ['stopNow']))],
      ['stop, last', S(abc, 'c', 'Tab', H('el', ['stop']))],
      ['stop, middle', S(abc, 'b', 'Tab', H('el', ['stop']))],
    ];
    for (const key of K) {
      const five = (k) => [I('a'), B('x', 0, k), I('b'), I('c'), I('d')];
      for (const [act, k] of [['disable', 'input'], ['remove', 'select'], ['disable', 'button'], ['remove', 'button'], ['disable', 'area'], ['remove', 'area'], ['remove', 'input'], ['disable', 'select']])
        for (const pre of [[], ['prevent']]) out.push([`exception 1: ${act} ${k} ${pre}`, S(five(k), 'x', key, H('el', [...pre, ['focus', 'c'], act]))]);
      out.push(['exception 2', S([L(2, B('r0'), [B('k', 2), B('x')], B('r2'), B('r3'))], 'x', key, H('el', ['remove']))]);
      out.push(['exception 2, last row', S([L(2, B('r0'), B('r1'), B('r2'), [B('k', 2), B('x')])], 'x', key, H('el', ['remove']))]);
      out.push(['exception 3 row 1', S([B('a'), B('b'), B('x', 0, 'div')], 'x', key, H('document', ['blur', 'text'], true))]);
      out.push(['exception 3 row 2', S([B('a'), B('b', 2), B('x', 0, 'div'), B('c')], 'x', key, H('document', ['text', 'rmTab']))]);
      out.push(['exception 3 N 1', S([I('x'), B('a'), B('b'), B('c')], 'x', key, H('document', ['blur', 'before', 'text'], true))]);
      out.push(['exception 3 N 2', S([B('a'), B('b'), B('c'), B('x', 2, 'empty')], 'x', key, H('document', ['append', 'blur'], true))]);
      for (const order of ['xab', 'axb', 'abx'])
        for (const dv of [false, true]) out.push([`exception 4 ${order}`, S([...order].map((c) => B(c, 0, c === 'x' ? 'area' : 'button')), 'x', key, H('document', ['blur'], true), { typed: ['a', '\n', 'b'], defaultValue: dv })]);
    }
    return out;
  },
  suspects() {
    const out = [];
    const trees = {
      'a2 b c': [B('a', 2), B('b'), B('c')], 'a b2 c': [B('a'), B('b', 2), B('c')], 'a b c2': [B('a'), B('b'), B('c', 2)], 'a b c': [B('a'), B('b'), B('c')],
      'a1 b2': [B('a', 1), B('b', 2)], 'input2 b': [I('a', 2), I('b')], 'list a2': [L(2, B('a', 2), B('b'), B('c'), B('d'))], 'list': [L(2, B('a'), B('b'), B('c'), B('d'))],
      'box a2 b': [P(B('a', 2)), P(B('b'))], 'group': [G('g', B('a', 2)), B('b')],
    };
    for (const [n, t] of Object.entries(trees))
      for (const key of K) {
        out.push([`the layer has the focus: ${n}`, S(t, '@root', key)]);
        out.push([`click on a title before: ${n}`, S([B('T', 0, 'title'), ...t], '@click T', key)]);
        out.push([`click on a title after: ${n}`, S([...t, B('T', 0, 'title')], '@click T', key)]);
        out.push([`a heading with tabindex -1 before has it: ${n}`, S([B('h', 0, 'head'), ...t], 'h', key)]);
        out.push([`a heading with tabindex -1 after has it: ${n}`, S([...t, B('h', 0, 'head')], 'h', key)]);
        out.push([`a heading in the middle has it: ${n}`, S([t[0], B('h', 0, 'head'), ...t.slice(1)], 'h', key)]);
        out.push([`outside: ${n}`, S(t, t[0].id ?? 'a', key, [], { outside: true })]);
      }
    return out;
  },
  one() {
    const out = [];
    for (const k of ['input', 'number', 'check', 'radio', 'area', 'select', 'button', 'link', 'div', 'edit'])
      for (const act of ['disable', 'remove', 'hide', 'invisible', 'inert', 'blur', 'replace'])
        for (const order of ['focus first', 'focus last', 'no focus'])
          for (const at of ['el', 'modal', 'document', 'window'])
            for (const cap of [false, true])
              for (const key of K) {
                const f = [['focus', 'c']];
                out.push([`${act} ${k}, ${order}, ${at}${cap ? '!' : ''}, ${key}`, S([I('a'), B('x', 0, k), I('b'), I('c'), I('d')], 'x', key, H(at, order === 'no focus' ? [act] : order === 'focus first' ? [...f, act] : [act, ...f], cap))]);
              }
    return out;
  },
  two() {
    const out = [];
    for (const n of [3, 4]) for (let cut = 0; cut < n; cut++) for (let row = 0; row < n; row++)
      for (const shape of ['kx', 'xk', 'x', 'kxy'])
        for (const around of ['', 'b', 'a', 'ab'])
          for (const act of ['remove', 'disable', 'hide', 'blur', 'removeBox'])
            for (const key of K) {
              if (shape === 'x' && act === 'blur') continue;
              const rows = Array.from({ length: n }, (_, i) => (i === row ? [...shape].map((c) => B(c, c === 'k' ? 2 : 0)) : [B('r' + i)]));
              const tree = [...(around.includes('a') ? [B('a')] : []), L(cut, ...rows), ...(around.includes('b') ? [B('b')] : [])];
              out.push([`${cut ? 'scrolled' : 'not scrolled'}, ${shape}, ${row === n - 1 ? 'last row' : row ? 'middle row' : 'first row'}, around "${around}", ${act}, ${key}`, S(tree, 'x', key, H('el', [act]))]);
            }
    return out;
  },
  three() {
    const out = [];
    const contents = [['text'], ['empty'], ['append'], ['prepend'], ['rmTab'], ['before', 'text'], ['after', 'text']];
    for (const k of ['div', 'button', 'empty', 'area', 'input', 'span'])
      for (const order of ['xabc', 'axbc', 'abxc', 'abcx'])
        for (const ranks of [{}, { x: 2 }, { b: 2 }])
          for (const c of contents)
            for (const lose of [[], ['blur'], ['rmTab'], ['disable'], ['hide']])
              for (const first of [false, true])
                for (const [at, cap] of [['document', true], ['document', false], ['el', false]])
                  for (const key of K) {
                    if (k === 'span' && !ranks.x) continue;
                    if (!lose.length && first) continue;
                    const acts = first ? [...lose, ...c] : [...c, ...lose];
                    out.push([`${k}, ${c}${first ? ' after' : ' then'} ${lose}, ${at}${cap ? '!' : ''}, ${key}`, S([...order].map((id) => B(id, ranks[id] ?? 0, id === 'x' ? k : 'button')), 'x', key, H(at, acts, cap))]);
                  }
    return out;
  },
  four() {
    const out = [];
    for (const k of ['area', 'input', 'edit', 'number'])
      for (const typed of [null, ['1'], ['1', '\n', '2']])
        for (const dv of [false, true])
          for (const act of ['blur', 'rmTab', 'disable', 'hide', 'remove', 'nothing', 'textBefore', 'boxBefore'])
            for (const at of AT) for (const cap of [false, true]) for (const order of ['xab', 'axb', 'abx']) for (const key of K)
              out.push([`${k} typed ${typed ? typed.length : 0}${dv ? ' dv' : ''}, ${act}, ${at}${cap ? '!' : ''}, ${key}`, S([...order].map((c) => B(c, 0, c === 'x' ? k : 'button')), 'x', key, H(at, [act], cap), { ...(typed && { typed }), ...(dv && { defaultValue: dv }) })]);
    return out;
  },
  stop() {
    const out = [];
    for (const act of ['stop', 'stopNow']) for (const at of AT) for (const cap of [false, true]) for (const early of [false, true]) for (const key of K)
      for (const [n, t] of Object.entries({ plain: [B('a'), B('b', 2), B('c')], list: [B('a'), L(2, B('r0'), B('r1'), B('r2'), B('r3')), B('b')], 'only list': [L(2, B('r0'), B('r1'), B('r2'), B('r3'))] }))
        for (const from of t.flatMap((x) => (x.rows ? x.rows.flat() : [x])).map((x) => x.id)) {
          if (early && !['document', 'window'].includes(at)) continue;
          out.push([`${act} ${at}${cap ? '!' : ''}${early ? ' early' : ''}, ${n}, ${key}`, S(t, from, key, H(at, [act], cap, early))]);
        }
    return out;
  },
};
const list = sets[set]();
const p = await pages(engine, { dialog: '', parent, head });
const counts = { screens: 0, parentRight: 0, headRight: 0, worse: 0, better: 0, unstable: 0, bothWrong: 0 };
const worse = new Map();
const show = ['tables', 'suspects'].includes(set);
for (const [name, s] of list) {
  const run = async () => [await one(p.dialog, 'dialog', s), await one(p.parent, 'modal', s), await one(p.head, 'modal', s)];
  const [ref, old, now] = await run();
  const o = same(ref, old, s), n = same(ref, now, s);
  counts.screens++; if (o) counts.parentRight++; if (n) counts.headRight++; if (!o && n) counts.better++; if (!o && !n) counts.bothWrong++;
  let mark = o && !n ? 'WORSE' : !o && n ? 'better' : !o ? 'both wrong' : 'right';
  if (o && !n) {
    const again = [await run(), await run(), await run()];
    if (again.some(([a, b, c]) => a[0] !== ref[0] || b[0] !== old[0] || c[0] !== now[0])) { counts.unstable++; mark = 'UNSTABLE ' + again.map((x) => x.map((y) => y[0]).join('/')).join(' '); }
    else { counts.worse++; if (!worse.has(name)) worse.set(name, []); worse.get(name).push(`${line(s)} want ${ref} parent ${old} head ${now}`); }
  }
  if (show) console.log(`ROW ${engine} | ${name} | ${line(s)} | dialog ${ref} | parent ${old} | head ${now} | ${mark}`);
}
console.log(`FIXED ${engine} ${set} ${JSON.stringify(counts)}`);
if (!show) for (const [n, xs] of worse) { console.log(`WORSE ${xs.length} ${n} || ${xs.slice(0, 2).join(' || ')}`); }
console.log(`ERRORS parent ${p.errors.parent.length} head ${p.errors.head.length} ${[...new Set(p.errors.head)].slice(0, 5)}`);
await p.browser.close();
if (!counts.screens || !counts.parentRight || !counts.headRight) process.exit(1);
