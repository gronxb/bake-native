// node names3.mjs pages.json expected.json.gz <name>=<file.jsonl>...: the names of fields and groups, against Chromium and a new page.
// Counted apart. value: a label or a named element holds a field with a value. nested: a label holds an element with aria-labelledby.
import { createReadStream, readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { createInterface } from 'node:readline';
const [, , pf, ef, ...fs] = process.argv, { pages } = JSON.parse(readFileSync(pf)), exp = JSON.parse(gunzipSync(readFileSync(ef))), ws = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const who = fs.map((f) => f.split('=')[0]), it = fs.map((f) => createInterface({ input: createReadStream(f.split('=')[1]) })[Symbol.asyncIterator]()), n = {}, ex = {};
const bump = (k, e) => { n[k] = (n[k] ?? 0) + 1; if (e && (ex[k] ??= []).length < 12) ex[k].push(e); };
for (const p of pages) { const rs = await Promise.all(it.map(async (i) => JSON.parse((await i.next()).value))); const els = p.nodes.map((e) => ({ ...e, a: { ...e.a }, gone: !!e.late }));
  for (let k = 0; k <= p.steps.length; k++) { if (k) for (const [o, i, a, v] of p.steps[k - 1]) { if (o === 'attr') v === null ? delete els[i].a[a] : (els[i].a[a] = v); if (o === 'move') els[i].p = a; if (o === 'move' || o === 'insert') els[i].gone = false; }
    const holds = (at, f) => els.some((e, j) => { if (!f(e)) return false; for (let u = e.p; u >= 0; u = els[u].p) if (u === at) return true; return false; });
    els.forEach((e, i) => { const field = e.t === 'i' && e.a.id, group = e.a.role === 'group'; const w = exp.rows[p.id][k][i]; if (!(field || group) || !w || ['ignored', 'absent'].includes(w[3])) return;
      const from = els.map((_, j) => j).filter((j) => field ? els[j].a.for === e.a.id : (e.a['aria-labelledby'] ?? '').split(' ').includes(els[j].a.id));
      const apart = from.some((j) => holds(j, (x) => x.a.value)) ? 'value' : field && from.some((j) => holds(j, (x) => x.a['aria-labelledby'])) ? 'nested' : ''; const want = ws(w[4]);
      for (const v of ['own', 'child']) { const got = rs.map((r) => ws(r[v][k].v.e[i]?.h?.[3])), fresh = rs.map((r) => ws((r[v][k].w ?? r[v][k].v).e[i]?.h?.[3])), at = `${p.id}/${v}/${k}/${i} want ${JSON.stringify(want)} ${who.map((x, q) => `${x} ${JSON.stringify(got[q])} new ${JSON.stringify(fresh[q])}`).join(' ')}`, kind = field ? 'field' : 'group';
        bump(`${apart || 'names'} ${kind}: all`); who.forEach((x, q) => { if (got[q] !== want) bump(`${apart || 'names'} ${kind}: ${x} not as Chromium`, x === who.at(-1) && !apart && at); if (got[q] !== fresh[q]) bump(`${apart || 'names'} ${kind}: ${x} not as a new page`, x === who.at(-1) && at); });
        for (let q = 0; q < who.length - 1; q++) if (got[q] === want && got.at(-1) !== want) bump(`${apart || 'names'} ${kind}: right on ${who[q]}, wrong on ${who.at(-1)}`, at); } }); } }
for (const k of Object.keys(n).sort()) { console.log('NAMES3', String(n[k]).padStart(7), k); for (const e of ex[k] ?? []) console.log('      ', e.slice(0, 420)); }
