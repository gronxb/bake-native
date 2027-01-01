// node rw.mjs <set> pages.json expected.json.gz name=parent.jsonl name=side.jsonl...: every name and text that is right on the parent and not on a side, against Chromium.
import { createReadStream, readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { createInterface } from 'node:readline';
const [, , set, pf, ef, ...files] = process.argv, { pages } = JSON.parse(readFileSync(pf)), exp = JSON.parse(gunzipSync(readFileSync(ef))).rows;
const S = files.map((f) => { const [name, path] = f.split('='); return { name, it: createInterface({ input: createReadStream(path) })[Symbol.asyncIterator](), n: {}, pages: {}, rows: [] }; });
const ws = (s) => (s ?? '').replace(/\s+/g, ' ').trim(), sq = (s) => s.replace(/\s+/g, ''), SKIP = new Set(['ignored', 'absent', 'generic', 'none', 'StaticText', 'LabelText']); let looked = 0;
const mark = (s, k, page, row) => { s.n[k] = (s.n[k] ?? 0) + 1; (s.pages[k] ??= new Set()).add(page); if (row) s.rows.push(`${k} ${row}`); };
for (const p of pages) { const R = []; for (const s of S) R.push(JSON.parse((await s.it.next()).value)); for (const v of ['own', 'child']) { if (R.some((r) => !Array.isArray(r[v]))) throw new Error(`${set} ${p.id} ${v}: no rows`);
  R[0][v].forEach((_, k) => p.nodes.forEach((_, i) => { const w = exp[p.id][k]?.[i], r = R.map((x) => x[v][k].v.e[i]); if (!w || r.some((x) => !x)) return; looked++; const at = `${p.id}/${k}/${i} ${v} ${JSON.stringify(p.steps[k - 1] ?? [])}`;
    const text = r.map((x) => sq(x.s.join('')) === sq(w[0])), fresh = R.map((x, q) => ws((x[v][k].w ?? x[v][k].v).e[i].h?.[3]));
    S.forEach((s, q) => { if (text[0] && !text[q]) mark(s, 'TEXT right->wrong', p.id, `${at} want ${JSON.stringify(w[0])} has ${JSON.stringify(r[q].s.join(''))}`); if (!text[0] && text[q]) mark(s, 'text wrong->right', p.id); });
    S.forEach((s, q) => { if ((r[q].er ?? '') !== r[q].en) mark(s, SKIP.has(w[3]) ? 'old error, element not in the tree' : 'OLD ERROR', p.id, SKIP.has(w[3]) ? undefined : `${at} has ${JSON.stringify(r[q].er)}, a new page ${JSON.stringify(r[q].en)}`); });
    if (SKIP.has(w[3])) return; const W = ws(w[4]), name = r.map((x) => ws(x.h?.[3]));
    S.forEach((s, q) => { if (name[q] !== fresh[q]) mark(s, 'name is not that of a new page', p.id); if (name[q] !== W) mark(s, 'name wrong', p.id); if (name[0] !== W && name[q] === W) mark(s, 'name wrong->right', p.id);
      if (name[0] === W && name[q] !== W) mark(s, 'NAME right->wrong', p.id, `${at} want ${JSON.stringify(W)} has ${JSON.stringify(name[q])}, a new page ${JSON.stringify(fresh[q])}, a new page of the parent ${JSON.stringify(fresh[0])}`); }); })); } }
console.log(`RW ${set}: ${pages.length} pages, ${looked} elements looked at`); for (const s of S) { console.log(`RW ${set} ${s.name}: ` + (Object.keys(s.n).sort().map((k) => `${k} ${s.n[k]} on ${s.pages[k].size} pages`).join('; ') || 'nothing')); for (const r of s.rows.slice(0, s.name === 'change' ? 400 : 5)) console.log('   ', s.name, r.slice(0, 500)); }
