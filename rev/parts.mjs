// Commits that change `text-align` of a part of a paragraph alone: by a style object, or in any way.
// node parts.mjs filter <pages.txt> : writes the pages that have one. node parts.mjs count <dir> : what they give.
import { readFileSync } from 'node:fs';
const [, , what, arg] = process.argv;
const read = (file) => { const pages = []; let p; for (const l of readFileSync(file, 'utf8').split('\n')) { const w = l.split(' ');
  if (w[0] === 'page') pages.push((p = { id: w[2], lines: [], els: [], commits: [], sets: [] }));
  if (!p || !l) continue; p.lines.push(l);
  if (w[0] === 'n') p.els.push({ parent: +w[2], kind: w[3] }); else if (w[0] === 'set') p.sets.push(w);
  else if (w[0] === 'commit') { const s = p.sets; p.sets = []; p.commits.push(s); } }
  for (const q of pages) q.hits = q.commits.flatMap((s, i) => i && s.length && s.every((w) => q.els[+w[1]].kind === 's' && w[2] === 'align') ? [[i, s]] : []);
  return pages; };
if (what === 'filter') { const hit = read(arg).filter((p) => p.hits.length); console.log(hit.flatMap((p) => p.lines).join('\n')); }
else { const rows = (f) => readFileSync(`${arg}/${f}`, 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
  const want = new Map(rows('expect.tsv').map((r) => [r.slice(1, 4).join('/'), r[5]]));
  const load = (f) => { const v = new Map(), c = new Map(); for (const r of rows(f)) if (r[0] === 'V') v.set(`${r[2]}/${r[3]}/${r[4]}`, { placed: r[11], all: r.slice(6, 10).join() }); else if (r[0] === 'C') c.set(`${r[2]}/${r[3]}`, [+r[4], +r[5]]); return { v, c }; };
  const base = load('parent-old.tsv'); let bad = 0;
  for (const n of ['old', 'new']) { const head = load(`head-${n}.tsv`), t = {}; const add = (k) => (t[k] = (t[k] ?? 0) + 1);
    for (const p of read(`${arg}/some.txt`)) for (const [step, sets] of p.hits) { add('commits'); const [a, b] = [base.c.get(`${p.id}/${step}`), head.c.get(`${p.id}/${step}`)];
      add(`calls ${a[0]}->${b[0]}, texts ${a[1]}->${b[1]}`); if (b[0] > a[0] || b[1] > a[1]) { bad++; console.log('MORE', p.id, step, a, b); }
      for (const par of new Set(sets.map((w) => p.els[+w[1]].parent))) { const k = `${p.id}/${step}/${par}`, side = want.get(k); if (!side) { add('no side of Chromium'); continue; }
        const [x, y] = [base.v.get(k).placed, head.v.get(k).placed]; const r = `paragraph: base ${x === side ? 'right' : 'wrong'}, now ${y === side ? 'right' : 'wrong'}`; add(r); if (x === side && y !== side) { bad++; console.log('WRONG NOW', k, side, x, y); } } }
    console.log(n, 'numbers', JSON.stringify(t, null, 1)); }
  process.exitCode = bad ? 1 : 0; }
