// node pieces.mjs <dir>: the SPAN, PIECE and RUNONLY rows of values-{par,head}.txt against Chromium (chrome-pieces.tsv).
import { readFileSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname, [dir, from, to, suffix = ''] = process.argv.slice(2), truth = new Map();
for (const l of readFileSync(here + 'chrome-pieces.tsv', 'utf8').split('\n')) if (l && l[0] !== '#') { const [n, t, c, f, s = ''] = l.split('\t'); truth.set(n + '\t' + t, { c, f: +f, s }); }
const ch = h => h.match(/../g).map(x => parseInt(x, 16));
// Largest step between two lists. A color with alpha 0 on both sides is equal.
const far = (a, b) => { a = a.split(' ').filter(Boolean); b = b.split(' ').filter(Boolean); if (a.length !== b.length) return 999;
  return Math.max(0, ...a.map((x, i) => { const p = ch(x), q = ch(b[i]); return p[0] + q[0] === 0 ? 0 : Math.max(...p.map((v, k) => Math.abs(v - q[k]))); })); };
const fade = (s, f) => s.split(' ').filter(Boolean).map(x => Math.round(parseInt(x.slice(0, 2), 16) * f).toString(16).padStart(2, '0') + x.slice(2)).join(' ');
const word = d => d === 0 ? 'right' : d === 1 ? 'one step' : 'WRONG';
const side = s => { const m = new Map(); let text; try { text = readFileSync(`${dir}/values-${s}${suffix}.txt`, 'utf8'); } catch { return m; }
  for (const l of text.split('\n')) { const q = /^(?:test \S+ \.\.\. )?VALUE ((?:SPAN|PIECE|RUNONLY) .*) \| (\w+) color (\w{8}) \| phone ([\w ]*?) ?\| desktop ([\w ]*?) ?\| spec/.exec(l); if (!q) continue;
    for (const letter of q[2]) { const key = q[1] + '\t' + letter, t = truth.get(key); if (!t) { m.set(key, null); continue; }
      const faded = t.f !== 1 && far(q[3], fade(t.c, t.f)) <= 1, want = faded ? fade(t.s, t.f) : t.s, color = faded ? fade(t.c, t.f) : t.c;
      m.set(key, { want, color: [word(far(q[3], color)), q[3], color], phone: [word(far(q[4], want)), q[4]], desktop: [word(far(q[5], want)), q[5]], note: t.f !== 1 && !faded ? ' (opacity is not in the color)' : '' }); } }
  return m; };
const par = side(from), head = side(to); let worse = 0;
for (const [n, m] of [[from, par], [to, head]]) {
  const missing = [...truth.keys()].filter(k => !m.has(k)).length, unknown = [...m].filter(([, v]) => !v).map(([k]) => k);
  const count = f => ['right', 'one step', 'WRONG'].map(w => `${w} ${[...m.values()].filter(v => v?.[f][0] === w).length}`).join(', ');
  console.log(`PIECES ${n}: ${m.size} of ${truth.size} rows, ${missing} missing, ${unknown.length} without truth ${unknown.join('; ')}`);
  for (const f of ['color', 'phone', 'desktop']) console.log(`PIECES ${n} ${f}: ${count(f)}`);
}
for (const [k, h] of head) if (h) for (const f of ['color', 'phone', 'desktop']) { const p = par.get(k)?.[f][0] ?? 'no row', w = h[f][0];
  if (w !== 'right' && p === 'right') worse++;
  if (w !== 'right') console.log(`${p === 'right' ? 'PIECE-WORSE' : 'PIECE-SAME-OR-OLD'} ${k.replace('\t', ' | ')} | ${f} parent ${p} -> head ${w} ${h[f][1]} | Chromium ${f === 'color' ? h[f][2] : h.want}${h.note}`); }
console.log(`PIECES WORSE ${from} -> ${to}${suffix}: ${worse}`);
if (!par.size || !head.size) { console.log('PIECES: a side has no rows, this proves nothing'); process.exit(1); }
