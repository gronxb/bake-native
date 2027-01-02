// node gen.mjs <pages.txt> <seed> : new pages from the same words, by another seed. Each page draws how many elements and steps it
// has, and each value, from those of the pages of its own set. Written before any result of the new pages was seen.
import { readFileSync } from 'node:fs';
let s = Number(process.argv[3]) >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const sets = {}; let p, step;
for (const l of readFileSync(process.argv[2], 'utf8').split('\n')) { const w = l.split(' ');
  if (w[0] === 'page') { p = sets[w[1]] ??= { css: w[3], n: 0, sizes: [], steps: [], perStep: [], kinds: [], el: {}, set: {} }; p.n++; p.size = 0; p.st = 0; p.in = 0; }
  else if (w[0] === 'n') { p.size++; if (+w[1] > 0) p.kinds.push(w[3]); ((p.el[w[3]] ??= []).push([w.slice(4, -3).join(' '), w.at(-3), w.at(-2), w.at(-1)])); }
  else if (w[0] === 'set') { p.in++; const kind = w[2]; (p.set[kind] ??= []).push(w.slice(3).join(' ')); (p.ops ??= []).push(kind); }
  else if (w[0] === 'commit') { if (p.st++) p.perStep.push(p.in); p.in = 0; } else if (w[0] === 'end') { p.sizes.push(p.size); p.steps.push(p.st); } }
let id = 10000; const out = [];
for (const name of ['mixed', 'ltr', 'nocss']) { const v = sets[name];
  for (let i = 0; i < v.n; i++) { out.push(`page ${name} ${id++} ${v.css}`); const kinds = []; const size = pick(v.sizes);
    for (let k = 0; k < size; k++) { let kind = k ? pick(v.kinds) : 'b'; const boxes = kinds.flatMap((q, j) => (q === 'b' ? [j] : [])), paragraphs = kinds.flatMap((q, j) => (q === 'p' ? [j] : []));
      if (kind === 's' && !paragraphs.length) kind = 'p'; kinds.push(kind);
      // Each of the four values of its own element, so that a page has mixes that no old page had.
      const el = v.el[kind], parent = !k ? -1 : pick(kind === 's' ? paragraphs : boxes); out.push(`n ${k} ${parent} ${kind} ${[0, 1, 2, 3].map((c) => pick(el)[c]).join(' ')}`); }
    out.push('commit');
    for (let t = 1, n = pick(v.steps); t < n; t++) { for (let q = Math.max(1, pick(v.perStep)); q > 0; q--) { const op = pick(v.ops); out.push(`set ${Math.floor(rnd() * size)} ${op} ${pick(v.set[op])}`); } out.push('commit'); }
    out.push('end'); } }
console.log(out.join('\n'));
