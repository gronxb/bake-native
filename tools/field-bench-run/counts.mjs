// node counts.mjs "<row>" ...   For a row that was left out: shapings, layouts and allocations per frame, new against main. None may be higher.
// From `field_bench calls ["row=<row>"]` of the proof programs (every function keeps its name): p3-main/calls.tsv, p3-head/calls.tsv. `--selftest`.
import { readFileSync } from 'node:fs';
// Ours and GPUI's. An allocation is a call of Rust's allocator from this program; what Windows allocates inside of its own libraries is not seen.
const KINDS = { shapings: /shape_item$|DirectWriteState.*layout_line$|bake_text_windows.*shape_item/, layouts: /layout_pass|LayoutTree.*7compute|bake_core6layout.*7compute/, allocations: /___rust_(alloc|alloc_zeroed|realloc)$/ };
export function counts(text) { const rows = new Map(); for (const line of text.split('\n')) { const [c, row, f, n] = line.trim().split('\t'); if (c !== 'C' || /^_?RNC/.test(f)) continue; const r = rows.get(row) ?? { shapings: 0, layouts: 0, allocations: 0 }; rows.set(row, r); for (const [kind, name] of Object.entries(KINDS)) if (name.test(f)) r[kind] += +n; } return rows; }
export function judge(m, h) { if (!m || !h) return 'NOT COUNTED'; if (!m.allocations || !h.allocations) return 'NO ANSWER: no allocation was seen, so the names are wrong'; const more = Object.keys(KINDS).filter((k) => h[k] > m[k]); return more.length ? `NOT PASSED: more ${more.join(', ')}` : 'PASS'; }
if (process.argv[2] === '--selftest') {
  const line = (f, n) => `C\tr\t${f}\t${n}`, make = (s, l, a) => counts([line('RNvMs_NtCs1_17bake_text_windows7backendNtB5_10shape_item', s), line('RNvNtCs1_9bake_core3doc11layout_pass', l), line('RNvCs1_7___rustc12___rust_alloc', a), line('RNvMsm_6Window11paint_glyph', 99)].join('\n')).get('r');
  const cases = [[make(1, 1, 50), make(1, 1, 50), 'PASS'], [make(1, 1, 50), make(0, 0, 20), 'PASS'], [make(1, 1, 50), make(2, 1, 50), 'NOT PASSED: more shapings'], [make(1, 1, 50), make(1, 2, 50), 'NOT PASSED: more layouts'], [make(1, 1, 50), make(1, 1, 51), 'NOT PASSED: more allocations'], [make(1, 1, 0), make(1, 1, 0), 'NO ANSWER: no allocation was seen, so the names are wrong'], [undefined, make(1, 1, 1), 'NOT COUNTED']];
  const wrong = cases.filter(([m, h, want]) => judge(m, h) !== want).length; console.log(`${cases.length} cases, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
}
const [a, b] = ['main', 'head'].map((side) => counts(readFileSync(`p3-${side}/calls.tsv`, 'utf8'))); let bad = 0;
console.log('| Row | shapings main / new | layouts main / new | allocations main / new | |\n|---|---|---|---|---|');
for (const row of process.argv.slice(2)) { const m = a.get(row), h = b.get(row), v = judge(m, h); if (v !== 'PASS') bad++; console.log(`| ${row} | ${['shapings', 'layouts', 'allocations'].map((k) => `${m?.[k] ?? '-'} / ${h?.[k] ?? '-'}`).join(' | ')} | ${v} |`); }
process.exit(bad ? 1 : 0);
