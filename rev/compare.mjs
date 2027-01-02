// node compare.mjs <dir with expect.tsv, {parent,head}-{old,new}.tsv, {parent,head}-read.tsv, numbers.txt> : each part says PASS or FAIL
import { existsSync, readFileSync } from 'node:fs';
const dir = process.argv[2];
const rd = (f) => readFileSync(`${dir}/${f}`, 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
const want = new Map(rd('expect.tsv').map((r) => [r.slice(1, 4).join('/'), { set: r[0], kind: r[4], side: r[5], dir: r[7], css: r[6] }]));
const load = (f) => { const v = new Map(), c = new Map(), idle = new Map(), fresh = []; for (const r of rd(f)) { if (r[0] === 'V') v.set([r[2], r[3], r[4]].join('/'), { a: +r[6], d: +r[7], side: +r[8], cd: +r[9], css: r[10].split('/')[0], word: r[10].split('/')[1], placed: r[11] }); else if (r[0] === 'C') c.set(r[2] + '/' + r[3], { set: r[1], n: +r[4], t: +r[5], h: r[6] }); else if (r[0] === 'I') idle.set(r[2] + '/' + r[3], +r[4]); else fresh.push(r.join(' ')); } return { v, c, idle, fresh }; };
const runs = Object.fromEntries(['parent-old', 'parent-new', 'head-old', 'head-new'].map((k) => [k, load(k + '.tsv')]));
const phys = (n) => (n === 1 ? 'C' : n === 2 ? 'R' : 'L');
const start = (d) => (d ? 'R' : 'L'), end = (d) => (d ? 'L' : 'R');
const label = (a, d) => (a === 1 ? 'C' : a === 2 ? end(d) : start(d));
// Each host's own rule at the parent and at the head, from its source. lang: the language of the device (0 ltr, 1 rtl).
const HOSTS = {
  ios: (v, k, head, lang) => (k !== 't' && head && v.a === 4 ? 'R' : k !== 't' && head && v.a === 5 ? (v.d ? 'R' : start(lang)) : k === 't' || head ? label(v.a, v.d) : v.a === 1 ? 'C' : v.a === 2 ? 'R' : v.d ? 'R' : v.a === 3 ? 'L' : start(lang)),
  android: (v, k, head, lang) => {
    if (k === 't') return v.d ? (v.a === 1 ? 'C' : v.a === 0 || v.a === 3 ? 'R' : 'L') : label(v.a, 0);
    if (v.a === 1) return 'C';
    if (!head) return v.a === 2 ? end(lang) : start(lang);
    return v.a === 4 ? end(lang) : v.a === 5 ? start(lang) : (v.a === 2) !== (v.d === 1) ? 'R' : 'L';
  },
  gpui: (v, k, head) => {
    if (k !== 't') return phys(v.side);
    if (head && v.cd && v.a === 0 && /^(LeftOrStart|MatchedLeft)$/.test(v.word)) return v.css === 'Left' ? 'L' : 'R';
    if (head && v.cd && v.a === 2 && /^(RightOrEnd|MatchedRight)$/.test(v.word)) return v.css === 'End' ? 'L' : 'R';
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
// Leaves that use `unicode-bidi: plaintext`, the one class of page.css with it, at that step. `bake` refuses to build it.
const refused = new Set(); { let els = [], id = '', step = 0; for (const l of pagesText) { const w = l.split(' '); if (w[0] === 'page') { els = []; id = w[2]; step = 0; } else if (w[0] === 'n') els.push(w.slice(4, -3).join(' ')); else if (w[0] === 'set' && w[2] === 'class') els[w[1]] = w.slice(3).join(' '); else if (w[0] === 'commit') { els.forEach((c, i) => c.split(' ').includes('pl') && want.has(`${id}/${step}/${i}`) && refused.add(`${id}/${step}/${i}`)); step++; } } }
const LANGS = (host, kind) => ((host === 'ios' || host === 'android') && kind !== 'p' ? [0, 1] : [0]);
const plain = (k) => k === 't' || k === 'h', kindOf = (k) => (plain(k) ? 'text' : k === 'p' ? 'paragraph' : 'field');
const verdicts = [];
const part = (name, ok, text) => { verdicts.push([name, ok]); console.log(`\n## ${ok ? 'PASS' : 'FAIL'} ${name}: ${text}`); };
const show = (groups, n = 40) => { for (const [k, v] of Object.entries(groups).sort((a, b) => b[1].n - a[1].n).slice(0, n)) console.log(String(v.n).padStart(7), k, '| page/step/node', v.ex); };
const add = (m, k, ex) => ((m[k] ??= { n: 0, ex }).n++);
console.log('rows of Chromium', want.size);
// 1. Against Chromium. `allowed` is only for the one exception of old bundles, which has no place here.
const against = (before, after) => { const sum = { justify: 0, right: 0, 'right->wrong': 0, 'wrong->right': 0, 'wrong both': 0 }, rw = {}, ww = {}, apart = {};
  for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) {
    const b = sideOf(host, runs[before].v.get(key), w.kind, before.startsWith('head'), lang), a = sideOf(host, runs[after].v.get(key), w.kind, after.startsWith('head'), lang);
    const c = b === w.side ? (a === w.side ? 'right' : 'right->wrong') : a === w.side ? 'wrong->right' : 'wrong both'; if (refused.has(key)) { add(apart, `${host} | ${c}`, key); if (c === 'right->wrong') add(apart, `row ${key} ${host} want ${w.side} was ${b} is ${a}`, key); continue; } sum[c]++; if (c === 'wrong both' && w.css === 'justify' && w.dir === 'rtl' && (host === 'gpui' || host === 'wasm')) sum.justify++;
    const g = `${w.set} | ${host} | ${kindOf(w.kind)} | ${w.dir} | host ${runs[after].v.get(key).a} | computed ${w.css} | want ${w.side} was ${b} is ${a}`;
    if (c === 'right->wrong') add(rw, g, key); if (c === 'wrong both') add(ww, g, key); }
  return { sum, rw, ww, apart }; };
{ const r = against('parent-old', 'head-new'); part('1 new bundle in new app, right->wrong 0', r.sum['right->wrong'] === 0, `${JSON.stringify(r.sum)}; 'justify' = rtl rows of desktop and wasm inside 'wrong both', a separate step`); show(r.rw); console.log(`apart, the build refuses them (unicode-bidi: plaintext): ${refused.size} leaves`); show(r.apart, 99); console.log('wrong on both, the largest:'); show(r.ww, 12); }
// 2. Old numbers keep the side of the base, whatever Chromium says.
// NAMED=1: one leaf was agreed on by name, and only with these numbers and sides. It is counted apart and is not right. All its rows must be there.
const NAMED = new Set(process.env.NAMED ? ['android', 'gpui', 'wasm'].map((host) => `${host} 2R 5L ltr 10688/6/10`) : []);
{ let rows = 0, agreed = 0, away = 0, toward = 0, neither = 0; const g = {}, x = {}, apart2 = {}, named = [];
  for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) { rows++;
    const pb = runs['parent-old'].v.get(key), pa = runs['head-old'].v.get(key), b = sideOf(host, pb, w.kind, false, lang), a = sideOf(host, pa, w.kind, true, lang);
    if (a === b) continue;
    if (refused.has(key)) { add(apart2, `${host} | ${b === w.side ? 'AWAY from Chromium' : a === w.side ? 'toward Chromium' : 'wrong before and after'}`, key); continue; }
    const t = `${host} | ${kindOf(w.kind)} | ${pb.cd ? 'rtl' : 'ltr'} | base number ${pb.a} side ${b}, now number ${pa.a} side ${a} | ${w.set === 'nocss' ? 'no stylesheet' : 'stylesheet'}`;
    // A word of the stylesheet is no old number: then the side must be that of Chromium.
    const byNumber = oldNumberDecides(key); if (byNumber === false) { if (a === w.side) continue; }
    if (host === 'gpui' && plain(w.kind) && pb.cd && pb.a === 2 && b === 'R' && a === 'L' && byNumber) { agreed++; add(x, t, key); } else { const id = `${host} ${pb.a}${b} ${pa.a}${a} ${lang ? 'rtl' : 'ltr'} ${key}`; if (b === w.side && NAMED.has(id)) { named.push(id); continue; } const c = b === w.side ? (away++, 'AWAY from Chromium') : a === w.side ? (toward++, 'toward Chromium') : (neither++, 'wrong before and after'); add(g, `${c} | ${t} | ${lang ? 'device language rtl' : 'device language ltr'}`, key); } }
  part('2 old number: no row moves away from Chromium against the base', away === 0 && named.length === NAMED.size, `${rows} rows, named exception ${named.length} of ${NAMED.size} (${named.join('; ')}), agreed exception ${agreed}, away from Chromium ${away}, toward Chromium ${toward}, wrong before and after ${neither}`); show(Object.fromEntries(Object.entries(g).filter(([k]) => k.startsWith('AWAY'))), 80); console.log('apart, the build refuses them, rows that moved:'); show(apart2); console.log('not away:'); show(Object.fromEntries(Object.entries(g).filter(([k]) => !k.startsWith('AWAY'))), 40); console.log('agreed:'); show(x); }
// 3. Calls of each commit.
for (const after of ['head-old', 'head-new']) { let more = 0, fewer = 0, unexplained = 0, text = 0, commits = 0, extraText = 0; const g = {};
  const leaves = {}; for (const key of want.keys()) { const [p, s, n] = key.split('/'); (leaves[`${p}/${s}`] ??= []).push(n); }
  // Where a leaf stands on each host that gets calls. It moves when its side changes on one of them where the base left it. A new number on the same side is no move.
  const out = (k, p, s, n) => { const key = `${p}/${s}/${n}`, v = runs[k].v.get(key), w = want.get(key); return v && w && ['ios', 'android', 'gpui'].flatMap((h) => LANGS(h, w.kind).map((l) => sideOf(h, v, w.kind, k.startsWith('head'), l))); };
  for (const [key, a] of runs['parent-old'].c) { commits++; const b = runs[after].c.get(key); if (b.n === a.n && b.t === a.t) continue;
    if (b.n > a.n || b.t > a.t) more++; else fewer++; text += b.t > a.t; extraText += b.t - a.t;
    const [p, s] = key.split('/'); let moved = 0; for (const n of leaves[key] ?? []) if (+s > 0) { const [a1, a0, b1, b0] = [out(after, p, s, n), out(after, p, s - 1, n), out('parent-old', p, s, n), out('parent-old', p, s - 1, n)]; if (a1?.some((v, i) => a0 && v !== a0[i] && b1[i] === b0[i])) moved++; }
    if (((b.n > a.n || b.t > a.t) && !moved) || b.t - a.t > moved) { unexplained++; if (process.env.LIST) console.log('NOT ALLOWED', after, key, `calls ${a.n}->${b.n} SetText ${a.t}->${b.t} texts that move ${moved}`); }
    add(g, `${a.set} | more ${b.n > a.n || b.t > a.t} | texts that move only at the head: ${moved > 0} | more SetText than such texts: ${b.t - a.t > moved}`, `${key} calls ${a.n}->${b.n} SetText ${a.t}->${b.t}`); }
  part(`3 calls of ${after} <= base, but for texts that move`, unexplained === 0, `${commits} commits, with more calls ${more} (not allowed: ${unexplained}), with fewer ${fewer}, SetText in sum ${extraText >= 0 ? '+' : ''}${extraText}`); show(g); }
{ const s = Object.keys(runs).map((k) => [...runs[k].idle.values()].reduce((a, b) => a + b, 0)); part('3b no calls in a commit without a change', s.every((n) => n === 0), s.join(' ')); }
// 4. The old app (the base) with the new numbers: every host value as with the old numbers.
{ let rows = 0, bad = 0, calls = 0; const g = {}; for (const [key, v] of runs['parent-old'].v) { rows++; const q = runs['parent-new'].v.get(key); if (JSON.stringify(v) !== JSON.stringify(q)) { bad++; add(g, `${kindOf(want.get(key).kind)} | host number ${v.a} -> ${q.a}, side ${v.side} -> ${q.side}, placed ${v.placed} -> ${q.placed}`, key); } }
  for (const [k, a] of runs['parent-old'].c) { const b = runs['parent-new'].c.get(k); if (b.t > a.t || b.n > a.n) calls++; }
  part('4 old app reads the new numbers as the old ones', bad === 0, `${rows} leaves, different ${bad}, commits with more calls ${calls}`); show(g, 20); }
// 5. The readers: each number in the base and at the head.
if (existsSync(`${dir}/parent-read.tsv`)) { const T = Object.fromEntries(readFileSync(`${dir}/numbers.txt`, 'utf8').trim().split('\n').map((l) => [l.split(' ')[0], Object.fromEntries(l.split(' ')[1].split(',').map((e) => e.split('=')))]));
  const read = (f) => { const m = {}, later = {}; let baked = 0, odd = 0; for (const r of rd(f)) { (m[r[1] === '-0.0' ? '-0' : isNaN(Number(r[1])) ? r[1] : Number(r[1])] ??= []).push([r[2], r[3], r[4], ...r.slice(5, 13)].join()); if (r.at(-1) === 'word later') { const k = `${r[1]} ${r[3]}`; later[k] = (later[k] ?? 0) + 1; if (!['0.5 ltr', '2.5 rtl'].includes(k)) odd++; } else if (r.at(-1) !== 'baked same') { if (baked++ < 20) console.log('BAKED', f, r.join(' ').slice(0, 300)); } } return { m, baked, later, odd }; };
  const P = read('parent-read.tsv'), H = read('head-read.tsv'), bad = [];
  for (const w of Object.keys(T.old)) if (P.m[+T.new[w]].join('|') !== P.m[+T.old[w]].join('|')) bad.push(`${w}: ${T.new[w]} is not read as ${T.old[w]}`);
  if (T.new.auto !== T.new.start) bad.push('auto is not start');
  const own = Object.values(T.new).filter((n) => [0, 2].includes(+n)); if (own.length) bad.push(`the new bundle sends ${own.join()}, a number of the old one`);
  const same = (m, n) => [0, 1, 2, 3].find((k) => m[k].join('|') === m[n].join('|')) ?? 'a value of its own';
  part('5 numbers and .baked', !bad.length && !P.baked && !H.baked && !H.odd, `${bad.join('; ') || 'ok'}; .baked differs: base ${P.baked}, head ${H.baked}; only the word inside the core differs until the next restyle: ${JSON.stringify(H.later)}, of another shape ${H.odd}`);
  for (const n of Object.keys(P.m)) console.log(n.padStart(12), 'base reads it as', same(P.m, n), '| head as', same(H.m, n)); }
{ const d = {}; for (const k of Object.keys(runs)) d[k] = runs[k].fresh.filter((l) => { const [x, y] = l.split(' != '); const p = (s) => s.split(' ').slice(-8), a = p(x), b = p(y); return a.some((v, i) => i !== 6 && v !== b[i]); }).length; part('6 changed page = new page', d['head-new'] === 0 && d['head-old'] === 0, JSON.stringify(d)); }
// 8. Each host, word and direction. The side of the base against the head, for both bundles. Only leaves whose word is a number of a style object.
{ const t = {}; for (const [key, w] of want) { if (!decided.get(key)) continue; for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) for (const n of ['old', 'new']) {
    const b = sideOf(host, runs['parent-old'].v.get(key), w.kind, false, lang), a = sideOf(host, runs['head-' + n].v.get(key), w.kind, true, lang);
    const agreed = n === 'old' && host === 'gpui' && plain(w.kind) && runs['parent-old'].v.get(key).cd && runs['parent-old'].v.get(key).a === 2 && b === 'R' && a === 'L';
    const r = (t[`${n} ${host} ${words.get(key)} ${w.dir}`] ??= { rows: 0, away: 0, agreed: 0, better: 0, wrongAfter: 0 }); r.rows++;
    if (b === w.side && a !== w.side) agreed ? r.agreed++ : r.away++; if (b !== w.side && a === w.side) r.better++; if (a !== w.side) r.wrongAfter++; } }
  console.log('\n## 8 by bundle, host, word and direction (gpui = macOS and Windows)'); for (const k of Object.keys(t).sort()) console.log(k.padEnd(28), JSON.stringify(t[k])); }
// 9. The better rows of an earlier head: node compare.mjs <dir> <dir of the earlier head>
if (process.argv[3]) { const old = process.argv[3]; const rd2 = (f) => new Map(readFileSync(`${old}/${f}`, 'utf8').split('\n').filter((l) => l[0] === 'V').map((l) => { const r = l.split('\t'); return [[r[2], r[3], r[4]].join('/'), { a: +r[6], d: +r[7], side: +r[8], cd: +r[9], css: r[10], placed: r[11] }]; }));
  const A = rd2('parent-old.tsv'), B = rd2('head-old.tsv'); let base = 0, n = 0, c = { 'still right': 0, 'back on the side of the base': 0, 'another side': 0 }; const g = {};
  for (const [key, w] of want) { if (JSON.stringify(A.get(key)) !== JSON.stringify(runs['parent-old'].v.get(key))) base++;
    if (!decided.get(key)) continue;
    for (const host of Object.keys(HOSTS)) for (const lang of LANGS(host, w.kind)) { const b = sideOf(host, A.get(key), w.kind, false, lang), o = sideOf(host, B.get(key), w.kind, true, lang); if (o === b || o !== w.side) continue; n++;
      const a = sideOf(host, runs['head-old'].v.get(key), w.kind, true, lang), k = a === w.side ? 'still right' : a === b ? 'back on the side of the base' : 'another side'; c[k]++; if (k !== 'still right') add(g, `${k} | ${host} ${kindOf(w.kind)} ${words.get(key)} ${w.dir}`, key); } }
  console.log(`\n## 9 the better rows of the earlier head: ${n}, ${JSON.stringify(c)}; leaves of the base that differ from the earlier base: ${base}`); show(g, 60); }
// Control: the head's values read with the base's rules must show faults.
{ const r = against('head-new', 'parent-new'); part('7 the comparison sees a fault (control)', r.sum['right->wrong'] > 0, JSON.stringify(r.sum)); }
console.log('\n' + verdicts.map(([n, ok]) => `${ok ? 'PASS' : 'FAIL'} ${n}`).join('\n')); process.exitCode = verdicts.every(([, ok]) => ok) ? 0 : 1;
