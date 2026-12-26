import { readFileSync } from 'node:fs';
const d = process.argv[2] ?? 'red', w = JSON.parse(readFileSync(`${d}/list-chromium.json`)), n = JSON.parse(readFileSync(`${d}/list-core.json`));
const key = (r) => `${r.page}|${r.el}|${r.decl}`, core = new Map(n.map((r) => [key(r), r]));
const by = new Map();
for (const r of w.rows) { const c = core.get(key(r)), k = `${r.el}|${r.decl}`; const e = by.get(k) ?? by.set(k, { el: r.el, decl: r.decl, refused: c.refused, web: [], core: [] }).get(k);
  const what = [r.boxes && 'boxes', r.range && 'range', r.pixels && !r.boxes && 'pixels'].filter(Boolean).join('+'); if (what) e.web.push(`${r.page}:${what}`); if (c.boxes || c.range || c.calls) e.core.push(r.page + (c.boxes ? ':boxes' : c.range ? ':range' : ':calls')); }
const groups = { 'LOST: Chromium changes, core never': [], 'PARTLY: core changes on fewer pages': [], 'core changes, Chromium not': [], 'both': [], 'neither': [] };
for (const e of by.values()) { const pw = new Set(e.web.map((s) => s.split(':')[0])), pc = new Set(e.core.map((s) => s.split(':')[0]));
  const g = !pw.size && !pc.size ? 'neither' : !pc.size ? 'LOST: Chromium changes, core never' : !pw.size ? 'core changes, Chromium not' : [...pw].every((p) => pc.has(p)) ? 'both' : 'PARTLY: core changes on fewer pages'; groups[g].push(e); }
for (const [g, es] of Object.entries(groups)) { console.log(`\n## ${g} (${es.length})`); const m = new Map(); for (const e of es) (m.get(e.decl) ?? m.set(e.decl, []).get(e.decl)).push(e);
  for (const [decl, l] of m) console.log(`${decl}${l[0].refused.length ? ' [REFUSED ' + l[0].refused + ']' : ''}: ` + l.map((e) => g === 'neither' || g === 'both' ? e.el : `${e.el} (web ${e.web.join(' ') || '-'}${e.core.length ? '; core ' + e.core.join(' ') : ''})`).join(' ; ')); }
