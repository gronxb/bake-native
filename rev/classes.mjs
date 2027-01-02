// node compare.mjs <dir with expect.tsv, {parent,head}-{old,new}.tsv, {parent,head}-read.tsv, numbers.txt> : each part says PASS or FAIL
import { existsSync, readFileSync } from 'node:fs';
const dir = process.argv[2];
const rd = (f) => readFileSync(`${dir}/${f}`, 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
const want = new Map(rd('expect.tsv').map((r) => [r.slice(1, 4).join('/'), { set: r[0], kind: r[4], side: r[5], dir: r[7], css: r[6] }]));
const load = (f) => { const v = new Map(), c = new Map(), idle = new Map(), fresh = []; for (const r of rd(f)) { if (r[0] === 'V') v.set([r[2], r[3], r[4]].join('/'), { a: +r[6], d: +r[7], side: +r[8], cd: +r[9], css: r[10], placed: r[11] }); else if (r[0] === 'C') c.set(r[2] + '/' + r[3], { set: r[1], n: +r[4], t: +r[5], h: r[6] }); else if (r[0] === 'I') idle.set(r[2] + '/' + r[3], +r[4]); else fresh.push(r.join(' ')); } return { v, c, idle, fresh }; };
const runs = Object.fromEntries(['parent-old', 'parent-new', 'head-old', 'head-new'].map((k) => [k, load(k + '.tsv')]));
const phys = (n) => (n === 1 ? 'C' : n === 2 ? 'R' : 'L');
const start = (d) => (d ? 'R' : 'L'), end = (d) => (d ? 'L' : 'R');
const label = (a, d) => (a === 1 ? 'C' : a === 2 ? end(d) : start(d));
// Each host's own rule at the parent and at the head, from its source. lang: the language of the device (0 ltr, 1 rtl).
const HOSTS = {
  ios: (v, k, head, lang) => (k === 't' || head ? label(v.a, v.d) : v.a === 1 ? 'C' : v.a === 2 ? 'R' : v.d ? 'R' : v.a === 3 ? 'L' : start(lang)),
  android: (v, k, head, lang) => {
    if (k === 't') return v.d ? (v.a === 1 ? 'C' : v.a === 0 || v.a === 3 ? 'R' : 'L') : label(v.a, 0);
    if (v.a === 1) return 'C';
    if (!head) return v.a === 2 ? end(lang) : start(lang);
    return v.a === 4 ? end(lang) : v.a === 5 ? start(lang) : (v.a === 2) !== (v.d === 1) ? 'R' : 'L';
  },
  gpui: (v, k, head) => {
    if (k !== 't') return phys(v.side);
    if (head) return phys(v.cd ? (v.a === 0 ? 2 : v.a === 2 ? 0 : v.a) : v.a);
    if (v.a === 0) return v.css === 'Left' ? 'L' : start(v.cd);
    if (v.a === 2) return v.css === 'End' && v.cd ? 'L' : 'R';
    return phys(v.a);
  },
  wasm: (v, k, head) => phys(k !== 't' || head ? v.side : v.a),
};
const sideOf = (host, v, k, head, lang) => (k === 'p' ? v.placed : HOSTS[host](v, k === 'h' ? 't' : k === 'a' ? 'i' : k, head, lang));
// Whether the alignment of a leaf comes from a number of a style object (own or inherited), by the cascade of the page.
const pagesText = readFileSync(`${dir}/pages.txt`, 'utf8').split('\n'), decided = new Map(), words = new Map();
{ let els = [], id = '', step = 0, css = 1; const num = ['left', 'right', 'start', 'end', 'center', 'justify'], dash = (v) => (v === '-' ? '' : v);
  const word = (i) => { if (i < 0) return '-'; const e = els[i], w = e.align || (e.class.match(/(?:^| )a-(\S+)/) ?? [])[1] || ''; if (w && !['inherit', 'unset', 'match-parent'].includes(w)) return w; if (!w && (e.k === 'i' || e.k === 'a')) return '-'; return word(e.p); };
  const from = (i) => { if (i < 0) return false; const e = els[i], cl = (e.class.match(/(?:^| )a-(\S+)/) ?? [])[1]; const w = e.align || cl || '';
    if (num.includes(e.align)) return true; if (w === 'inherit' || w === 'unset' || w === 'match-parent') return from(e.p);
    if (w) return false; if ((e.k === 'i' || e.k === 'a') && css) return false; return from(e.p); };
  for (const l of pagesText) { const w = l.split(' '); if (w[0] === 'page') { els = []; id = w[2]; css = +w[3]; step = 0; } else if (w[0] === 'n') els.push({ p: +w[2], k: w[3], class: dash(w.slice(4, -3).join(' ')), align: dash(w.at(-3)) }); else if (w[0] === 'set') { if (w[2] === 'class' || w[2] === 'align') els[w[1]][w[2]] = dash(w.slice(3).join(' ')); } else if (w[0] === 'commit') { els.forEach((e, i) => { decided.set(`${id}/${step}/${i}`, from(i)); words.set(`${id}/${step}/${i}`, word(i)); }); step++; } } }
const oldNumberDecides = (key) => decided.get(key);
const LANGS = (host, kind) => ((host === 'ios' || host === 'android') && kind !== 'p' ? [0, 1] : [0]);
const plain = (k) => k === 't' || k === 'h', kindOf = (k) => (plain(k) ? 'text' : k === 'p' ? 'paragraph' : 'field');
const verdicts = [];
const part = (name, ok, text) => { verdicts.push([name, ok]); console.log(`\n## ${ok ? 'PASS' : 'FAIL'} ${name}: ${text}`); };
const show = (groups, n = 40) => { for (const [k, v] of Object.entries(groups).sort((a, b) => b[1].n - a[1].n).slice(0, n)) console.log(String(v.n).padStart(7), k, '| page/step/node', v.ex); };
const add = (m, k, ex) => ((m[k] ??= { n: 0, ex }).n++);
console.log('rows of Chromium', want.size);
// 1. Against Chromium. `allowed` is only for the one exception of old bundles, which has no place here.
const against = (before, after) => { const sum = { justify: 0, right: 0, 'right->wrong': 0, 'wrong->right': 0, 'wrong both': 0 }, rw = {}, ww = {};
  for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) {
    const b = sideOf(host, runs[before].v.get(key), w.kind, before.startsWith('head'), lang), a = sideOf(host, runs[after].v.get(key), w.kind, after.startsWith('head'), lang);
    const c = b === w.side ? (a === w.side ? 'right' : 'right->wrong') : a === w.side ? 'wrong->right' : 'wrong both'; sum[c]++; if (c === 'wrong both' && w.css === 'justify' && w.dir === 'rtl' && (host === 'gpui' || host === 'wasm')) sum.justify++;
    const g = `${w.set} | ${host} | ${kindOf(w.kind)} | ${w.dir} | host ${runs[after].v.get(key).a} | computed ${w.css} | want ${w.side} was ${b} is ${a}`;
    if (c === 'right->wrong') add(rw, g, key); if (c === 'wrong both') add(ww, g, key); }
  return { sum, rw, ww }; };
{ const r = against('parent-old', 'head-new'); part('1 new bundle in new app, right->wrong 0', r.sum['right->wrong'] === 0, `${JSON.stringify(r.sum)}; 'justify' = rtl rows of desktop and wasm inside 'wrong both', a separate step`); show(r.rw); console.log('wrong on both, the largest:'); show(r.ww, 12); }
// 2. Old numbers keep the side of the base, whatever Chromium says.
{ let rows = 0, agreed = 0, away = 0, toward = 0, neither = 0; const g = {}, x = {};
  for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) { rows++;
    const pb = runs['parent-old'].v.get(key), pa = runs['head-old'].v.get(key), b = sideOf(host, pb, w.kind, false, lang), a = sideOf(host, pa, w.kind, true, lang);
    if (a === b) continue;
    const t = `${host} | ${kindOf(w.kind)} | ${pb.cd ? 'rtl' : 'ltr'} | base number ${pb.a} side ${b}, now number ${pa.a} side ${a} | ${w.set === 'nocss' ? 'no stylesheet' : 'stylesheet'}`;
    // A word of the stylesheet is no old number: then the side must be that of Chromium.
    const byNumber = oldNumberDecides(key); if (byNumber === false) { if (a === w.side) continue; }
    if (host === 'gpui' && plain(w.kind) && pb.cd && pb.a === 2 && b === 'R' && a === 'L' && byNumber) { agreed++; add(x, t, key); } else { const c = b === w.side ? (away++, 'AWAY from Chromium') : a === w.side ? (toward++, 'toward Chromium') : (neither++, 'wrong before and after'); add(g, `${c} | ${t} | ${lang ? 'device language rtl' : 'device language ltr'}`, key); } }
  part('2 old number: no row moves away from Chromium against the base', away === 0, `${rows} rows, agreed exception ${agreed}, away from Chromium ${away}, toward Chromium ${toward}, wrong before and after ${neither}`); show(Object.fromEntries(Object.entries(g).filter(([k]) => k.startsWith('AWAY'))), 80); console.log('not away:'); show(Object.fromEntries(Object.entries(g).filter(([k]) => !k.startsWith('AWAY'))), 40); console.log('agreed:'); show(x); }

{ const pg = new Map(readFileSync(`${dir}/pages.txt`, 'utf8').split(/^page /m).slice(1).map((x) => [x.split(' ')[1], x])); const m = {};
for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) { const pb = runs['parent-old'].v.get(key), b = sideOf(host, pb, w.kind, false, lang), a = sideOf(host, runs['head-old'].v.get(key), w.kind, true, lang);
 if (a === b || b !== w.side) continue; if (host === 'gpui' && plain(w.kind) && pb.cd && pb.a === 2 && a === 'L') continue;
 const k = `${w.set} ${host} ${kindOf(w.kind)} ${w.dir} match-parent in page ${pg.get(key.split('/')[0]).includes('match-parent')} css ${pb.css} word ${words.get(key)}`; add(m, k, key); } console.log('CLASSES'); show(m, 80); }