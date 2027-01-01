// gen.mjs <out.json>: every case of the table, as nodes [parent, tag, classes, role]. The same file goes to Chromium and to the core.
import fs from 'node:fs';
export const CSS = `.v{display:flex;flex-direction:column;box-sizing:border-box;flex-shrink:0}.blk{display:block;box-sizing:border-box}.con{display:contents}
.s{width:140px;height:60px}.b{width:100px;height:60px}.up{margin-top:-60px}.pw{width:140px;height:60px}
.hid{overflow:hidden}.scr{overflow:auto}.rel{position:relative}.abs{position:absolute;left:0;top:0}
.op{opacity:.99}.tr{transform:translateX(3px)}.bl{filter:blur(0)}.iso{isolation:isolate}.bd{backdrop-filter:blur(2px)}.bd0{backdrop-filter:blur(0)}
.z0{z-index:0}.z1{z-index:1}.zm{z-index:-1}`.replace(/\n/g, '');
export const P = { root: null, view: 'v pw', block: 'blk pw', rel: 'v pw rel', op: 'v pw op' };
export const S = { none: '', op: 'op', tr: 'tr', bl: 'bl', iso: 'iso', bd: 'bd', bd0: 'bd0', z0: 'z0', z1: 'z1', zm: 'zm', opz1: 'op z1', opzm: 'op zm' };
const v = ['View', 'v s'];
export const W = { plain: [v], plain2: [v, v], block: [['View', 'blk s']], con: [['View', 'con']], clip: [['View', 'v s hid']], scroll: [['View', 'v s scr']], sv: [['ScrollView', 'v s scr']],
  btn: [['View', 'v s', 'button']], link: [['View', 'v s', 'link']], cust: [['Custom', 'v s']] };
for (const k of ['clip', 'scroll', 'sv', 'btn', 'link', 'cust']) W['p>' + k] = [v, W[k][0]];
export const O = { plain: 'v s', rel: 'v s rel', abs: 'v s abs', op: 'v s op', tr: 'v s tr', bl: 'v s bl', iso: 'v s iso', bd: 'v s bd', bd0: 'v s bd0', z0: 'v s z0', z1: 'v s z1', zm: 'v s zm', relz1: 'v s rel z1', relzm: 'v s rel zm', relop: 'v s rel op',
  text: ['Text', 'blk s'], image: ['Image', 'blk s'], wop: ['View', 'v s', 'v s op'], wrel: ['View', 'v s', 'v s rel'] };
export function* cases() {
  for (const p in P) for (const w in W) for (const fix of ['none', 'box', 'wrapper']) for (const s in S) for (const o in O) for (const at of ['before', 'after']) {
    const n = []; const add = (...x) => n.push(x) - 1; const top = P[p] === null ? -1 : add(-1, 'View', P[p], ''); const abs = o === 'abs';
    const other = () => { const q = O[o], [tag, cls, inner] = typeof q === 'string' ? ['View', q] : q; const i = add(top, tag, cls + (at === 'after' && !abs ? ' up' : ''), ''); if (inner) add(i, 'View', inner, ''); };
    if (at === 'before') other();
    let q = top; W[w].forEach(([tag, cls, role], i) => { q = add(q, tag, cls + (i === 0 && at === 'before' && !abs ? ' up' : '') + (i === 0 && fix === 'wrapper' ? ' rel' : ''), role ?? ''); });
    const box = add(q, 'View', `v b ${S[s]}${fix === 'box' ? ' rel' : ''}`, '');
    if (at === 'after') other();
    yield { k: [p, w, fix, s, o, at].join('|'), box, n };
  }
}
if (process.argv[2]) { const all = [...cases()]; fs.writeFileSync(process.argv[2], JSON.stringify({ css: 'body{margin:0}' + CSS, cases: all })); console.log(all.length, 'cases'); }
