// node proof.mjs   Letters painted and pictures inserted per frame, in each of the 26 repaint and scroll rows, on both sides. From `field_bench calls`.
import { readFileSync } from 'node:fs';
const read = (side) => { const rows = new Map(); for (const line of readFileSync(`p3-${side}/calls.tsv`, 'utf8').split('\n')) { const [c, row, f, n] = line.split('\t'); if (c !== 'C' || !/^(repaint|scroll)/.test(row)) continue; const r = rows.get(row) ?? { glyph: 0, mono: 0, image: 0, poly: 0 }; rows.set(row, r);
  if (/6Window11paint_glyph$/.test(f)) r.glyph += +n; if (/6Window11paint_image$/.test(f)) r.image += +n;
  // GPUI asks for the place in the drawing order only after its test against the window's bounds: these are in the frame.
  if (/unwrap_or_else.*insert_primitive.*16MonochromeSprite/.test(f)) r.mono += +n; if (/unwrap_or_else.*insert_primitive.*16PolychromeSprite/.test(f)) r.poly += +n; } return rows; };
const a = read('main'), b = read('head'); let bad = 0;
console.log('| Row | main: letters painted / in the frame | head: letters painted / in the frame | main: pictures | head: pictures | |\n|---|---|---|---|---|---|');
for (const row of new Set([...a.keys(), ...b.keys()])) { const m = a.get(row), h = b.get(row); if (!m || !h) { console.log(`| ${row} | missing |`); bad++; continue; }
  const none = (m.mono === 0) || (h.mono + h.poly === 0), differ = row.includes('default') && (m.glyph !== h.glyph || m.mono !== h.mono); if (none || differ) bad++;
  console.log(`| ${row} | ${m.glyph} / ${m.mono} | ${h.glyph} / ${h.mono} | ${m.image} / ${m.poly} | ${h.image} / ${h.poly} | ${differ ? 'DIFFERENT LETTERS' : none ? 'NO LETTERS' : 'ok'} |`); }
console.log(`${a.size} and ${b.size} rows, ${bad} to explain`);
