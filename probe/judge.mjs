// judge.mjs <head.jsonl> <parent.jsonl> <answers.jsonl> <out>: letters, heights and container widths of both commits against Chromium. Writes each row that
// was right at the parent and is wrong now into <out>.
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'; import { createInterface } from 'node:readline';
const [h, p, a, out] = process.argv.slice(2), it = (f) => createInterface({ input: createReadStream(f) })[Symbol.asyncIterator]();
const web = new Map(); for await (const l of createInterface({ input: createReadStream(a) })) if (l) { const r = JSON.parse(l); web.set(r.seed, r); }
const V = (x) => (x?.all ?? []).flatMap(([t, c, s]) => [...t.replace(/[\s\u200b\ufffc]/g, '')].map((ch) => `${ch}${/^00/.test(c) ? '00' : c}/${s}`)).join(' '), W = (z) => (z?.letters ?? '').split(' ').map((q) => q.replace(/^(.)00[0-9a-f]{6}/su, '$100')).join(' '), near = (c, w) => Math.abs(c - w) <= Math.max(1, c / 20) + 0.01;
const C = (b) => new Map(b.split(' | ').map((t) => { const m = /^(\d+):.*?c(None|Some\(\(([-\d.e]+))/.exec(t); return [+m[1], m[3] === undefined ? undefined : +m[3]]; }));
const T = { letters: {}, heights: {}, containers: {} }, rows = [], add = (o, k) => { o[k] = (o[k] ?? 0) + 1; }, H = it(h), P = it(p); let pages = 0;
for (;;) { const [x, y] = [await H.next(), await P.next()]; if (x.done || y.done) break; const m = JSON.parse(x.value), n = JSON.parse(y.value), w = web.get(m.seed); if (m.seed !== n.seed) throw new Error('another seed'); if (!w) { add(T, 'no answer'); continue; } pages++;
  const row = (what, k, id, ...v) => { add(T[what], k); if (k === 'right -> wrong') rows.push(`${what} ${m.seed}/${id} ${JSON.stringify(v)}`); };
  for (const t of m.page.fresh) { const q = n.page.fresh.find((u) => u.id === t.id), z = w.texts.find((u) => u.id === t.id); if (!q || !z || z.missing) continue;
    const j = (v) => V(v) === W(z) ? 'right' : 'wrong'; row('letters', `${j(q)} -> ${j(t)}`, t.id, V(q), V(t), W(z));
    if (z.high && t.high !== undefined && q.high !== undefined) { const g = (v) => near(v.high, z.high) ? 'right' : 'wrong'; row('heights', `${g(q)} -> ${g(t)}`, t.id, q.high, t.high, z.high); } }
  const ca = C(m.page.boxes), cb = C(n.page.boxes);
  for (const { i, box } of w.answers) { if (!box) continue; const none = ['inline', 'contents', 'none'].includes(box[0]); if (!none && box[4] === null) { add(T.containers, 'not rendered'); continue; } const u = none ? undefined : Math.max(0, box[4]);
    const j = (v) => v === undefined || u === undefined ? (v === u ? 'right' : 'wrong') : Math.abs(v - u) < 1 ? 'right' : 'wrong'; row('containers', `${j(cb.get(i))} -> ${j(ca.get(i))}`, i, cb.get(i) ?? null, ca.get(i) ?? null, u ?? null, box[0]); } }
console.log('JUDGED pages', pages, JSON.stringify(T, null, 1)); writeFileSync(out, rows.join('\n') + '\n'); for (const r of rows.slice(0, 400)) console.log('RIGHT->WRONG', r.slice(0, 400)); console.log('RIGHT->WRONG rows', rows.length);
