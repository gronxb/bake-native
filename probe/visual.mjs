// Why does the head make a SetVisual call that the parent does not make? Two ways that know nothing of each other; a call has its reason only when both say so.
// 1. words: the view's words in the host against the words that the elements give (each text once). Head right, parent had a text twice, now or at its last state.
// 2. cause: the same call is gone in the head without the one line that stops the second drawing (`nofix`).
import { readFileSync } from 'node:fs'; const R = process.argv[2];
const calls = (f) => { const pages = new Map(), planted = new Set(); for (const l of readFileSync(f, 'utf8').split('\n')) { if (!l) continue; if (l.startsWith('PLANT')) { planted.add(l.slice(6).replaceAll(' ', '/')); continue; } const [s, i, v, k, h, same] = l.split(' '); if (k !== 'SetVisual') continue; if (!pages.has(s)) pages.set(s, []); pages.get(s).push({ i: +i, v, h, same: same === '1' }); } return { pages, planted }; };
const words = (f) => { const m = new Map(); for (const l of readFileSync(f, 'utf8').split('\n')) { if (!l) continue; const [s, i, v, want, has] = l.split(' '); const key = s + '/' + v; if (!m.has(key)) m.set(key, []); m.get(key).push({ i: +i, want, has }); } for (const a of m.values()) a.sort((x, y) => x.i - y.i); return m; };
/// SetVisual calls of `a` that `b` does not make for that view in that commit: also not with another value.
const only = (a, b) => { const out = new Map(); for (const [s, list] of a) { const left = [...(b.get(s) ?? [])]; const rest = []; for (const c of list) { const at = left.findIndex((x) => x.i === c.i && x.v === c.v && x.h === c.h); if (at >= 0) left.splice(at, 1); else rest.push(c); } for (const c of rest) { const at = left.findIndex((x) => x.i === c.i && x.v === c.v); if (at >= 0) left.splice(at, 1); else out.set(`${s}/${c.i}/${c.v}`, c); } } return out; };
const inside = (small, big) => { let k = 0; for (const c of big) if (c === small[k]) k++; return k === small.length; };
const twice = (w) => w && w.has !== w.want && w.has.length > w.want.length && inside(w.want.replace('-', ''), w.has);
const near = (m, key, i) => { const a = m.get(key) ?? []; let now, last; for (const w of a) { if (w.i < i) last = w; else if (w.i === i) now = w; } return { now, last }; };
const sum = {}; const add = (k, e) => { (sum[k] ??= []).push(e); }; const right = { head: [0, 0], parent: [0, 0] }; let plants = 0, plantSeen = 0, plantExcused = 0, plantWords = 0; let failed = false;
for (const k of [0, 1]) { const C = Object.fromEntries(['head', 'parent', 'nofix', 'plant', 'plantnofix'].map((d) => [d, calls(`${R}/calls-${d}-${k}.txt`)])); const WH = words(`${R}/words-head-${k}.txt`), WP = words(`${R}/words-parent-${k}.txt`);
  for (const [n, m] of [['head', WH], ['parent', WP]]) for (const a of m.values()) for (const w of a) { right[n][0]++; if (w.want !== w.has) right[n][1]++; }
  const reason = (e) => { const [s, i, v] = e.split('/'); const h = near(WH, s + '/' + v, +i), p = near(WP, s + '/' + v, +i); if (!h.now) return 'no words known'; if (h.now.want !== h.now.has) return 'the head has other words than the page'; if (twice(p.now)) return 'the parent has a text twice now'; if (twice(p.last)) return 'the parent had a text twice until now'; return 'words say nothing'; };
  const gone = (a, b) => (e) => !b.has(e);
  const H = only(C.head.pages, C.parent.pages), N = only(C.nofix.pages, C.parent.pages), isGone = gone(H, N);
  for (const [e, c] of H) { const r = reason(e); const ok = r.startsWith('the parent ha') && isGone(e) && !c.same; add(`${ok ? 'REASON' : 'REST'} | ${c.same ? 'repeat' : 'new value'} | ${r} | ${isGone(e) ? 'gone without the fix' : 'STAYS without the fix'}`, e); }
  for (const [e, c] of N) add(`NOFIX-ONLY (not in the head) ${H.has(e) ? 'also in the head' : 'only without the fix'}`, e);
  const PH = only(C.plant.pages, C.parent.pages), PN = only(C.plantnofix.pages, C.parent.pages);
  for (const e of C.plant.planted) { plants++; const c = PH.get(e); if (!c) continue; plantSeen++; const w = reason(e).startsWith('the parent ha'); if (w) plantWords++; if (w && !PN.has(e)) { plantExcused++; add('PLANTED BUT EXCUSED', e); } } }
console.log(`WORDS the host's words against the elements: head ${right.head[0]} views, wrong ${right.head[1]}; parent ${right.parent[0]} views, wrong ${right.parent[1]}`);
for (const k of Object.keys(sum).sort()) console.log(`VISUAL ${String(sum[k].length).padStart(5)} calls ${String(new Set(sum[k].map((e) => e.split('/')[0])).size).padStart(5)} pages | ${k} | ${sum[k].slice(0, 12).join(' ')}`);
console.log(`CONTROL planted ${plants}, a call that the parent does not make ${plantSeen}, where the words alone give it a reason ${plantWords}, excused by both ${plantExcused}`);
if (!plantSeen || plantExcused) { console.log('THE CONTROL IS NOT SEEN'); failed = true; } process.exit(failed ? 1 : 0);
