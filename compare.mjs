// node compare.mjs <dir with expect.tsv, {parent,head}-{old,new}.tsv>
import { readFileSync } from 'node:fs';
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
    return v.a === 4 ? end(lang) : (v.a === 2) !== (v.d === 1) ? 'R' : 'L';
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
const rows = [];
function cmp(name, before, after) {
  const [pb, pa] = [runs[before], runs[after]], sum = {}, bad = {};
  for (const [key, w] of want) for (const host of Object.keys(HOSTS)) for (const lang of host === 'ios' || host === 'android' ? [0, 1] : [0]) {
    if (w.kind === 'p' && lang) continue;
    const b = sideOf(host, pb.v.get(key), w.kind, before.startsWith('head'), lang), a = sideOf(host, pa.v.get(key), w.kind, after.startsWith('head'), lang);
    const c = b === w.side ? (a === w.side ? 'right' : 'right->wrong') : a === w.side ? 'wrong->right' : 'wrong both';
    sum[c] = (sum[c] ?? 0) + 1;
    if (c !== 'right') { const g = `${c} | ${w.set} | ${host} | ${'th'.includes(w.kind) ? 'text' : w.kind === 'p' ? 'paragraph' : 'field'} | ${w.dir} | host ${pa.v.get(key).a} word ${w.css}`; (bad[g] ??= { n: 0, ex: key, b, a, want: w.side }).n++; }
  }
  rows.push(name); console.log(`\n== ${name}: ${before} -> ${after}`, JSON.stringify(sum));
  for (const kind of ['right->wrong', 'wrong both']) { const g = Object.entries(bad).filter(([k]) => k.startsWith(kind)).sort((x, y) => y[1].n - x[1].n); for (const [k, v] of g.slice(0, kind === 'right->wrong' ? 60 : 25)) console.log(String(v.n).padStart(6), k, '|', `want ${v.want} before ${v.b} after ${v.a} page/step/node ${v.ex}`); if (g.length > 25) console.log('   groups:', g.length); }
  return sum;
}
console.log('rows of Chromium', want.size);
cmp('new bundle in new app', 'parent-old', 'head-new');
cmp('old bundle in new app', 'parent-old', 'head-old');
cmp('new bundle in old app', 'parent-old', 'parent-new');
cmp('wrong control (a head read with the host rules of the parent must show faults)', 'head-new', 'parent-new');
for (const k of Object.keys(runs)) { const nums = {}; for (const [key, v] of runs[k].v) { const w = want.get(key); const q = `${'th'.includes(w.kind) ? 'text' : w.kind === 'p' ? 'par' : 'field'}:${v.a}`; nums[q] = (nums[q] ?? 0) + 1; } console.log('\nnumbers', k, JSON.stringify(nums), 'changed page != new page:', runs[k].fresh.length, runs[k].fresh.slice(0, 3)); }
// The direction that the core gives against that of Chromium.
console.log('direction differs (head-new):', [...want].filter(([k, w]) => (runs['head-new'].v.get(k).cd === 1) !== (w.dir === 'rtl')).map(([k, w]) => w.set).reduce((m, s) => ((m[s] = (m[s] ?? 0) + 1), m), {}));
// ltr pages: the same host values and the same calls.
let ltr = 0, diff = 0; for (const [k, w] of want) if (w.set === 'ltr') { ltr++; const a = runs['parent-old'].v.get(k), b = runs['head-new'].v.get(k); if (a.a !== b.a || a.d !== b.d || a.side !== b.side || a.placed !== b.placed) diff++; }
console.log('ltr leaves', ltr, 'with other host values', diff);
const tot = {}; for (const [k, a] of runs['parent-old'].c) { const b = runs['head-new'].c.get(k), t = (tot[`${a.set}:${k.endsWith('/0') ? 'first' : 'change'}`] ??= { commits: 0, before: 0, after: 0, textBefore: 0, textAfter: 0, more: 0, moreText: 0, otherContent: 0 }); t.commits++; t.before += a.n; t.after += b.n; t.textBefore += a.t; t.textAfter += b.t; t.more += b.n > a.n; t.moreText += b.t > a.t; t.otherContent += a.h !== b.h; }
console.table(tot);
for (const k of Object.keys(runs)) console.log('calls in a commit without a change', k, [...runs[k].idle.values()].reduce((a, b) => a + b, 0), 'of', runs[k].idle.size);
