// mini.mjs <logs> <head program> <parent program> <most cases to shrink> [old program]: compares seeds-<side>-*.txt and shrinks what is right at the
// parent and wrong at the head.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
const [dir, headBin, parBin, most = '60', oldBin] = process.argv.slice(2);
const load = (side) => { const m = new Map(); for (const f of readdirSync(dir).filter((f) => f.startsWith(`seeds-${side}-`)).sort()) for (const l of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) if (l) { const i = l.indexOf('|'); m.set(+l.slice(0, i), l.slice(i + 1)); } return m; };
const parse = (l) => (l === 'panic' ? null : l.split('|').map((x) => { const [sent, calls, texts, fresh, live, bad = ''] = x.split(','); return { sent: +sent, calls: +calls, texts: +texts, fresh, live, bad: new Map(bad.split(' ').filter(Boolean).map((b) => { const k = b.lastIndexOf(':'); return [b.slice(0, k), +b.slice(k + 1)]; })) }; }));
const names = existsSync(`${dir}/names.txt`) ? new Map(readFileSync(`${dir}/names.txt`, 'utf8').split('\n').filter(Boolean).map((l) => [+l.slice(0, 7), l.slice(8)])) : new Map();
const TEXT = 1 + 2 + 4 + 32;
// Bits: 1 text, 2 pieces, 4 accessibility, 8 frame, 16 visual, 32 on one side only.
let emptyA = 0, emptyB = 0, emptyNew = 0;
const pair = (h, p, bits = 63) => { const out = { rw: [], wr: 0, both: 0, right: 0 }; h.forEach((s, k) => { const q = p[k]; for (const path of new Set([...s.bad.keys(), ...q.bad.keys()])) { const ea = (s.bad.get(path) ?? 0) & 64, eb = (q.bad.get(path) ?? 0) & 64; emptyA += ea > 0; emptyB += eb > 0; emptyNew += ea > 0 && !eb; const a = (s.bad.get(path) ?? 0) & bits, b = (q.bad.get(path) ?? 0) & bits; if (a & ~b) out.rw.push([k, path, a & ~b]); if (b & ~a) out.wr++; if (a & b) out.both++; } out.right += s.texts; }); out.right -= 0; return out; };
function table(sideA, sideB) {
  const a = load(sideA), b = load(sideB), sum = { seeds: 0, panicA: 0, panicB: 0, commits: 0, texts: 0, sentA: 0, sentB: 0, callsA: 0, callsB: 0, freshDiffers: 0, liveDiffers: 0, rw: 0, wr: 0, both: 0, rwText: 0, seedsRw: 0 }, bad = [];
  for (const [seed, la] of a) { const x = parse(la), y = parse(b.get(seed) ?? 'panic'); sum.seeds++; if (!x) sum.panicA++; if (!y) sum.panicB++; if (!x || !y) { if (!x !== !y) bad.push([seed, 'panic']); continue; }
    x.forEach((s, k) => { sum.commits++; sum.texts += s.texts; sum.sentA += s.sent; sum.sentB += y[k].sent; sum.callsA += s.calls; sum.callsB += y[k].calls; sum.freshDiffers += s.fresh !== y[k].fresh; sum.liveDiffers += s.live !== y[k].live; });
    const r = pair(x, y); sum.rw += r.rw.length; sum.wr += r.wr; sum.both += r.both; const t = r.rw.filter((v) => v[2] & TEXT); sum.rwText += t.length; if (r.rw.length) { sum.seedsRw++; bad.push([seed, r.rw]); } }
  return { sum, bad };
}
class Side { constructor(bin) { this.wait = []; this.p = spawn(bin, ['--exact', 'rv_seq', '--nocapture'], { env: { ...process.env, RV_MODE: 'serve' }, stdio: ['pipe', 'pipe', 'ignore'] }); createInterface({ input: this.p.stdout }).on('line', (l) => { const at = l.indexOf('ANSWER '); if (at >= 0) this.wait.shift()?.(l.slice(at + 7)); }); this.p.on('exit', () => this.wait.forEach((f) => f('panic'))); }
  ask(t) { return new Promise((f) => { this.wait.push(f); this.p.stdin.write(t + '\n'); }); } end() { this.p.stdin.end(); } }
const wantOld = oldBin && readdirSync(dir).some((f) => f.startsWith('seeds-old-'));
for (const [A, B] of [['head', 'parent'], ...(wantOld ? [['old', 'parent'], ['head', 'old']] : [])]) for (const [label, test] of [['random', (s) => s < 1e6], ['by hand', (s) => s >= 1e6]]) {
  const a = load(A), keep = [...a.keys()].filter(test); if (!keep.length) continue;
  emptyA = emptyB = emptyNew = 0; const { sum } = tableOf(A, B, test); console.log(`EMPTY A11Y AGAINST NONE ${label}: ${A} ${emptyA}, ${B} ${emptyB}, only at ${A} ${emptyNew}`); console.log(`SEQ ${A} against ${B}, ${label}: ${JSON.stringify(sum)}`);
}
function tableOf(A, B, test) { const t = table.toString(); void t; const a = load(A), b = load(B); const sum = { seeds: 0, panics: [0, 0], commits: 0, texts: 0, sent: [0, 0], calls: [0, 0], newPageDiffers: 0, rightToWrong: 0, ofTextPiecesName: 0, wrongToRight: 0, wrongOnBoth: 0, seedsRightToWrong: 0 }; for (const [seed, la] of a) { if (!test(seed)) continue; const x = parse(la), y = parse(b.get(seed) ?? 'panic'); sum.seeds++; sum.panics[0] += !x; sum.panics[1] += !y; if (!x || !y) continue; x.forEach((s, k) => { sum.commits++; sum.texts += s.texts; sum.sent[0] += s.sent; sum.sent[1] += y[k].sent; sum.calls[0] += s.calls; sum.calls[1] += y[k].calls; sum.newPageDiffers += s.fresh !== y[k].fresh; }); const r = pair(x, y); sum.rightToWrong += r.rw.length; sum.ofTextPiecesName += r.rw.filter((v) => v[2] & TEXT).length; sum.wrongToRight += r.wr; sum.wrongOnBoth += r.both; sum.seedsRightToWrong += r.rw.length > 0; } return { sum }; }
const { bad } = table('head', 'parent');
writeFileSync(`${dir}/right-to-wrong.json`, JSON.stringify(bad));
const handBad = bad.filter((b) => b[0] >= 1e6), groups = new Map();
for (const [seed] of handBad) { const n = (names.get(seed) ?? '').replace(/, restored (true|false)$/, '').split(', '); const g = n.slice(0, /moves/.test(n[0]) ? 2 : 1).join(', ').slice(0, 90); groups.set(g, (groups.get(g) ?? 0) + 1); }
for (const [g, n] of [...groups].sort((a, b) => b[1] - a[1]).slice(0, 70)) console.log(`HAND right -> wrong ${n} x ${g}`);
const H = new Side(headBin), P = new Side(parBin), kinds = new Map(), list = [], start = Date.now();
const random = bad.filter((b) => b[0] < 1e6), pick = [...random, ...handBad.filter((_, i) => i % Math.ceil(handBad.length / 25 || 1) === 0)];
let tries = 0;
for (const [seed, first] of pick) {
  if (list.length >= +most || Date.now() - start > 9e5) break;
  const shape = (await H.ask(`${seed} shape`)).split(' '); const [rules, items] = [+shape[0], +shape[1]], steps = (shape[3] ?? '').split(',').filter(Boolean).map(Number);
  const want = first === 'panic' ? 0 : first.reduce((m, v) => m | v[2], 0) & TEXT || 63;
  const holds = async (out) => { tries++; const m = `${seed} ${[...out].join(',') || '-'}`; const [h, p] = await Promise.all([H.ask(m), P.ask(m)]); const x = parse(h), y = parse(p); if (!x || !y) return first === 'panic' && !x && !!y; return first !== 'panic' && pair(x, y, want).rw.length > 0; };
  let out = new Set(); if (!(await holds(out))) { console.log(`seed ${seed} does not repeat`); continue; }
  const atoms = ['b', ...steps.flatMap((n, k) => Array.from({ length: n }, (_, j) => `o${k}.${j}`)), ...Array.from({ length: items }, (_, i) => `i${i}`).slice(1), ...Array.from({ length: rules }, (_, i) => `r${i}`), ...steps.map((_, k) => `c${k}`), 't0', 't1', 't2'];
  for (let size = 8; size >= 1; size = size > 1 ? size >> 1 : 0) for (let i = 0; i < atoms.length; i += size) { const more = atoms.slice(i, i + size).filter((a) => !out.has(a)); if (!more.length) continue; const next = new Set([...out, ...more]); if (await holds(next)) out = next; }
  for (const a of atoms) if (!out.has(a)) { const next = new Set([...out, a]); if (await holds(next)) out = next; }
  const line = `${seed} ${[...out].join(',') || '-'}`; list.push(line);
}
H.end(); P.end();
writeFileSync(`${dir}/small.txt`, list.join('\n') + (list.length ? '\n' : ''));
console.log(`SMALL ${list.length} of ${bad.length} seeds with right -> wrong made small, ${tries} tries`);
