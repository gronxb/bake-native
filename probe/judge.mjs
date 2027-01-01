// judge.mjs <dir>: each sentence of the page as a rule on a pair, written before any result of the core was seen.
import { readFileSync } from 'node:fs';
const dir = process.argv[2], read = (f) => readFileSync(`${dir}/${f}`, 'utf8');
const { scenes, facts } = JSON.parse(read('scenes.json')), pages = JSON.parse(read('pages.json')), chrome = JSON.parse(read('chrome.json'));
const core = pages.map(() => []); for (const l of read('core.tsv').trim().split('\n')) { const [i, a, h] = l.split('\t').map(Number); core[i].push([a, h]); }
const at = {}, R = {}, seen = new Set(), odd = { 'pixels differ from elementsFromPoint': [], 'core draws and presses differ': [], 'core hits a third box': [] };
pages.forEach((g, i) => { if (g.s >= 0) (at[g.s] ??= {})[g.v] = i; });
const rule = (name, ok, pair, key) => { const r = (R[name] ??= { ok: 0, bad: 0, ex: [], keys: new Set() }); if (r.keys.has(key)) return; r.keys.add(key); if (ok) r.ok++; else { r.bad++; if (r.ex.length < 4) r.ex.push(pair); } };
let n = 0, hidden = 0;
for (const sc of scenes) sc.o.forEach((o, k) => {
  const { n: _, ...oo } = o, T = {}, key0 = JSON.stringify([sc.list, sc.around, sc.wrap, sc.t, oo]);
  for (const [v, i] of Object.entries(at[sc.id])) {
    const [ti, oi, , px] = chrome[i][k], [after, hit] = core[i][k], [t, other] = pages[i].qs[k];
    if (ti < 0 || oi < 0) { hidden++; return; }
    const c = ti < oi; if (px !== (c ? 't' : 'o')) odd['pixels differ from elementsFromPoint'].push([sc.id, k, v]);
    const press = hit === t ? true : hit === other ? false : null;
    if (press === null) odd['core hits a third box'].push([sc.id, k, v, hit]); else if (press !== !!after) odd['core draws and presses differ'].push([sc.id, k, v]);
    T[v] = { c, n: press === null && process.env.DRAWN ? !!after : press === !!after ? press : null }; if (!seen.has(key0 + v)) { seen.add(key0 + v); n++; }
  }
  const ctx = `#${sc.id} ${sc.list ?? ''} around=${sc.around} wrap=${sc.wrap} t=${JSON.stringify(sc.t)} o=${JSON.stringify(oo)} ${JSON.stringify(T)}`;
  const has = (...k) => sc.around.some((a) => k.includes(a)), tz = sc.t.z ?? 0, oz = o.z ?? 0, layer = !!o.layer || o.z != null, out = o.pos === 'abs' || o.pos === 'fixed';
  const r = (name, ok) => rule(name, ok, ctx, key0);
  const ex = out && has('clip', 'scroll', 'sview', 'kav1', 'kav2', 'kav3') ? 'E1 absolute or fixed, box around cuts, scrolls or is a KeyboardAvoidingView'
    : o.pos === 'fixed' && has('button', 'link', 'rel', 'abs') ? 'E2 fixed, in a link, button, relative or absolute box'
    : o.kind === 'ksv' && (o.after || o.at) ? 'E3 later KeyboardStickyView'
    : o.pos === 'sticky' && (o.after || o.at === 'next' || oz > tz) ? 'E4 sticky, after or with a higher z-index' : null;
  const ex1 = ex ?? (o.pos === 'none' && layer && (o.after || o.at === 'next') ? 'R3 later layer box without position' : o.pos === 'none' && oz > tz ? 'E5 earlier box without position, higher z-index' : null);
  const kind = sc.wrap.length === 0 ? 'no wrapper' : sc.keep ? 'wrapper that keeps' : 'plain wrapper', far = o.wraps ? ' (other box in its own wrapper)' : '';
  if (!sc.list) {
    if (!far && sc.wrap.length && !o.after && o.z == null) r('1 browser: in front of a box before without z-index', T.V0.c);
    if (!far && sc.wrap.length && o.after && o.pos === 'none' && !layer) r('1 browser: in front of a plain box after', T.V0.c);
    if (!o.after && o.pos !== 'none') r('3 browser: in front of a positioned box before, unless that has a higher z-index', T.V0.c === !(oz > tz));
    if (!far && kind === 'plain wrapper' && o.after) r('1 native: behind every box after', T.V0.n === false);
    if (!far && kind === 'plain wrapper' && !o.after && (o.pos !== 'none' || layer)) r('1 native: behind a box before with position or a layer style', T.V0.n === false);
    if (T.VT && T.V0.c && !ex1) r('2 native: relative on the box only, kept by the wrapper ("can be behind": bad = behind)', T.VT.n === true);
    r(`fix V1 ${kind}${far}: ${ex1 ?? 'NO EXCEPTION'}, as the browser before`, T.V1.n === T.V0.c);
    if (!ex1) r(`fix V1 ${kind}${far}: as the browser after the same change`, T.V1.n === T.V1.c);
    r(`fix V2 (each later layer box too) ${kind}${far}: ${ex ?? 'NO EXCEPTION'}, as the browser before`, T.V2.n === T.V0.c);
  } else {
    const styled = sc.list === 'styled', where = o.at === 'next' ? 'next row' : o.at === 'end' ? 'after the List' : 'before it in its row';
    if (o.at !== 'row') r(`4 browser: in front, ${where}, ${sc.list}`, T.V0.c);
    if (o.at !== 'row') r(`4 native, unchanged page, ${where}, ${sc.list} ("can be": bad = behind)`, T.V0.n === T.V0.c);
    const rowEx = ex ?? (!styled && o.at !== 'end' && o.pos === 'fixed' ? 'E2r fixed, List and row have position' : null);
    if (!styled && sc.t.pos !== 'none' && !sc.keep && o.at !== 'row') r(`4 native: relative or absolute in a List without style is in front, ${where}: ${rowEx ?? 'NO EXCEPTION'}`, T.V0.n === true);
    if (!styled || o.at === 'end') r(`4 fix, ${where}, ${sc.list}, ${sc.keep ? 'kept' : 'plain'}${far}: ${rowEx ?? 'NO EXCEPTION'}`, T.V1.n === T.V0.c);
  }
});
const F = {}; pages.forEach((g, i) => { if (g.s >= 0) return; const f = facts[-g.s - 1], h = [chrome[i][0][2], core[i][0][1]]; (F[`${f.name}, ${f.deep ? 'deeper' : 'child'}`] ??= {})[f.rel] = h; n++; });
for (const [k, v] of Object.entries(F)) console.log(`FACT ${k}: ${v[0][0] === v[0][1] && v[1][0] === v[1][1] && v[0][0] !== v[1][0] ? 'true in both' : 'NOT SEEN'} ${JSON.stringify(v)}`);
for (const k of Object.keys(R).sort()) { const r = R[k]; console.log(`RULE ${k} | right ${r.ok} | other ${r.bad}`); if (r.bad && !/"can be/.test(k) && process.argv[3] !== 'short') r.ex.forEach((e) => console.log('   ', e)); }
for (const [k, v] of Object.entries(odd)) console.log(`ODD ${k}: ${v.length} ${JSON.stringify(v.slice(0, 5))}`);
console.log(`different pairs of boxes, each variant once: ${n}; left out, not both at the point: ${hidden}`);
