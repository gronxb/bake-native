// node names.mjs pages.json expected.json.gz parent.jsonl head.jsonl nostop.jsonl: names the host has, against a page made new and against Chromium.
import { createReadStream, readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { createInterface } from 'node:readline';
const [, , pf, ef, ...fs] = process.argv; const { pages } = JSON.parse(readFileSync(pf)), exp = JSON.parse(gunzipSync(readFileSync(ef))); const J = JSON.stringify, ws = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const it = fs.map((f) => createInterface({ input: createReadStream(f) })[Symbol.asyncIterator]()); const n = {}, ex = {}; const bump = (k, e, m = 8) => { n[k] = (n[k] ?? 0) + 1; (ex[k] ??= []).length < m && ex[k].push(e); };
const SKIP = new Set(['ignored', 'absent', 'generic', 'none', 'StaticText', 'LabelText']);
for (const p of pages) { const [a, b, c] = await Promise.all(it.map(async (i) => JSON.parse((await i.next()).value)));
  for (const v of ['own', 'child']) { bump(J(b[v].map((s) => s.v)) === J(c[v].map((s) => s.v)) ? 'never stopping = head' : 'NEVER STOPPING != HEAD', p.id);
    b[v].forEach((s, k) => { if (k && s.i && Object.keys(s.i).some((q) => s.i[q])) bump(`idle commit calls at head ${J(s.i)}`, `${p.id}/${k}`); const q = a[v][k];
      s.v.e.forEach((r, i) => { const o = q.v.e[i], w = exp.rows[p.id][k][i]; if (!r || !o || !w) return; const h = ws(r.h?.[3]), P = ws(o.h?.[3]); const seen = new Set(), by = p.nodes[i].a['aria-labelledby'] !== undefined;
        const at = `${p.id}/${k}/${i} <${p.nodes[i].t} ${p.nodes[i].c} ${J(p.nodes[i].a)}>`;
        if (k) { const sh = h !== ws((s.w ?? s.v).e[i].h?.[3]), sp = P !== ws((q.w ?? q.v).e[i].h?.[3]); const kind = by ? 'labelledby' : p.nodes[i].t === 'i' ? 'field' : 'content'; if (sh || sp) bump(`[${p.set}] ${v} ${kind} not as a new page: ${sh ? (sp ? 'both' : 'ONLY HEAD') : 'only parent'}`, `${at} head ${J(h)} parent ${J(P)} new ${J(ws((s.w ?? s.v).e[i].h?.[3]))} Chromium ${J(ws(w[4]))}`); }
        if (!SKIP.has(w[3])) { const want = ws(w[4]), x = P === want, y = h === want; bump(`[${p.set}] ${v} Chromium: ${x ? (y ? 'right both' : 'RIGHT->WRONG') : y ? 'wrong->right' : 'wrong both'}`, x && !y ? `${at} want ${J(want)} head ${J(h)} new ${J(ws((s.w ?? s.v).e[i].h?.[3]))}` : '', x && !y ? 12 : 0); } }); }); } }
for (const k of Object.keys(n).sort()) { console.log(String(n[k]).padStart(7), k); for (const e of ex[k]) if (e !== '' && !/= head$/.test(k)) console.log('         ', String(e).slice(0, 400)); }
