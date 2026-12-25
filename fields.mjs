// node fields.mjs <folder of saved cells, any platform> --repo=<checkout with node_modules> --go   Lists what the parity5 mask over text fields hides, from saved pictures only.
// Per field, native against Chromium: strongest letter colour (furthest from the field's ground), ink (sum of the distances), shift of the ink's centre, and any caret-like bar.
// A list, no verdict: letter edges have no allowance in a field. `--selftest`: made-up pictures. No browser, no write.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
const repo = process.argv.find((a) => a.startsWith('--repo='))?.slice(7);
if (!repo) { console.log('NOT STARTED: needs --repo=<checkout with node_modules>'); process.exit(5); }
const { PNG } = createRequire(resolve(repo, 'tests/e2e/package.json'))('pngjs');
const INSET = 3, NOISE = 12; // CSS px off each edge for the border; the comparator's own pixel threshold of 255
export function look(png, [x, y, w, h], scale) {
  const x0 = Math.max(0, Math.ceil((x + INSET) * scale)), y0 = Math.max(0, Math.ceil((y + INSET) * scale)), x1 = Math.min(png.width, Math.floor((x + w - INSET) * scale)), y1 = Math.min(png.height, Math.floor((y + h - INSET) * scale));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const at = (i, j) => { const k = (j * png.width + i) * 4; return [png.data[k], png.data[k + 1], png.data[k + 2]]; }, count = new Map();
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = at(i, j).join(); count.set(k, (count.get(k) ?? 0) + 1); }
  const ground = [...count].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  let far = 0, strong = ground, ink = 0, sx = 0, sy = 0; const bars = [];
  for (let i = x0; i < x1; i++) { let run = 0, longest = 0;
    for (let j = y0; j < y1; j++) { const p = at(i, j), d = Math.max(...p.map((v, n) => Math.abs(v - ground[n]))); if (d <= NOISE) { run = 0; continue; } longest = Math.max(longest, ++run); ink += d; sx += d * i; sy += d * j; if (d > far) { far = d; strong = p; } }
    bars.push(longest / scale); }
  return { ground, strong, far, ink: ink / 255 / scale ** 2, centre: ink ? [sx / ink / scale - x, sy / ink / scale - y] : null, bar: Math.max(...bars) };
}
export function compare(n, c) {
  if (!n || !c) return { note: 'not on the picture' };
  if (!n.ink || !c.ink) return { note: n.ink || c.ink ? `letters only in ${n.ink ? 'native' : 'Chromium'}` : 'no letters in either' };
  return { strength: n.far / c.far, ink: n.ink / c.ink, shift: n.centre.map((v, i) => v - c.centre[i]), note: n.bar > c.bar + 3 ? `bar of ${n.bar.toFixed(0)} px in native: a caret?` : '' };
}
// The contrast is the letter minus its own ground, in the channel where they differ most, with its sign.
const text = (v) => v.join(','), signed = (l) => l.strong.map((v, i) => v - l.ground[i]).sort((a, b) => Math.abs(b) - Math.abs(a))[0], shown = (l) => `${text(l.strong)} on ${text(l.ground)} = ${signed(l)}`, args = process.argv.slice(2);
if (args.includes('--selftest')) {
  const made = (ink, extra) => { const p = new PNG({ width: 120, height: 40 }); for (let k = 0; k < p.data.length; k += 4) p.data.set([20, 20, 20, 255], k); const box = (x, y, w, h, v) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) p.data.set([v, v, v, 255], (j * 120 + i) * 4); }; if (ink) for (let n = 0; n < 5; n++) box(12 + n * 10 + (extra?.dx ?? 0), 15, 2, 9, ink); if (extra?.caret) box(10, 11, 1, 18, 200); return look(p, extra?.box ?? [0, 0, 120, 40], 1); };
  const web = made(120), cases = [
    ['same', compare(made(120), web), (r) => r.strength === 1 && r.ink === 1 && r.shift.every((v) => v === 0) && !r.note], ['0.45', compare(made(65), web), (r) => Math.abs(r.strength - 0.45) < 0.01],
    ['moved by 2', compare(made(120, { dx: 2 }), web), (r) => Math.abs(r.shift[0] - 2) < 1e-9 && r.shift[1] === 0 && r.strength === 1 && r.ink === 1], ['0.45 is not moved', compare(made(65), web), (r) => r.shift.every((v) => v === 0)],
    ['the field stands 2 further right, its text too', compare(made(120, { dx: 2, box: [2, 0, 118, 40] }), web), (r) => r.shift.every((v) => Math.abs(v) < 1e-9) && r.strength === 1],
    ['contrast', { a: signed(made(120)), b: signed(made(10)) }, (r) => r.a === 100 && r.b === 0], ['caret', compare(made(120, { caret: true }), web), (r) => /caret/.test(r.note)],
    ['no letters in native', compare(made(0), web), (r) => r.note === 'letters only in Chromium'], ['outside', compare(null, web), (r) => /not on/.test(r.note)]];
  let wrong = 0; for (const [name, r, ok] of cases) { if (!ok(r)) { wrong++; console.log('WRONG', name, JSON.stringify(r)); } } console.log(`${cases.length} cases, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
}
const root = args.find((a) => !a.startsWith('--'));
if (!args.includes('--go') || !root) { console.log('NOT STARTED: needs a folder and --go'); process.exit(5); }
console.log('| Cell | Field | Shows | Disabled | Native: letter on ground = contrast | Chromium: the same | Contrast, native / Chromium | Ink | Shift x, y | Box, native - Chromium | Cause | Note |\n|---|---|---|---|---|---|---|---|---|---|---|---|');
// Causes are named only where someone has shown them: causes.json, { "<cell or its page>": { "<field path>": "0.45" } }. Everything else is "unknown".
const causes = existsSync(join(import.meta.dirname, 'causes.json')) ? JSON.parse(readFileSync(join(import.meta.dirname, 'causes.json'), 'utf8')) : {}, page = (cell) => cell.replace(/-(light|dark)-.*$/, '');
let cells = 0, fields = 0; const without = [];
for (const cell of readdirSync(root).sort()) {
  const dir = join(root, cell), file = (n) => join(dir, n); if (!statSync(dir).isDirectory()) continue; if (!existsSync(file('report.json'))) { without.push(`${cell} (report.json)`); continue; }
  const report = JSON.parse(readFileSync(file('report.json'), 'utf8')), masks = (report.masks ?? []).filter((m) => m.id.startsWith('input ')); if (!masks.length) continue;
  // Moved captures are judged in the `-aligned` picture; use it where the judge did.
  const os = report.platform, native = existsSync(file(`${os}-hydrated-aligned.png`)) ? `${os}-hydrated-aligned.png` : `${os}-hydrated.png`;
  const gone = [native, 'chromium.png', 'chromium.json', `${os}.json`].filter((n) => !existsSync(file(n))); if (gone.length) { without.push(`${cell} (${gone.join(', ')})`); continue; }
  const web = JSON.parse(readFileSync(file('chromium.json'), 'utf8')), own = JSON.parse(readFileSync(file(`${os}.json`), 'utf8')), by = new Map(web.nodes.map((n) => [n.path, n])), mine = new Map(own.tree.nodes.map((n) => [n.path, n]));
  const a = PNG.sync.read(readFileSync(file(native))), b = PNG.sync.read(readFileSync(file('chromium.png'))), [dx, dy] = web.scroll ?? [0, 0]; cells++;
  for (const m of masks) { fields++; const path = m.id.slice(6), [x, y, w, h] = m.rect, rect = [x - dx, y - dy, w, h], n = look(a, rect, report.scale), at = by.get(path)?.rect, from = mine.get(path)?.rect, // each side in its own box: a field that stands elsewhere in Chromium is read there
      there = at && from ? rect.map((v, i) => v + at[i] - from[i]) : rect, c = look(b, there, report.scale), r = compare(n, c), f = by.get(path)?.field, box = by.get(path)?.rect, off = box && mine.get(path)?.rect.map((v, i) => v - box[i]), same = r.strength && Math.abs(r.strength - 1) < 0.02 && Math.abs(r.ink - 1) < 0.02 && r.shift.every((v) => Math.abs(v) < 0.05) && !r.note, cause = causes[cell]?.[path] ?? causes[page(cell)]?.[path] ?? (same ? 'equal' : 'unknown');
    console.log(`| ${cell} | ${path} | ${f?.shows ?? '?'} "${(f?.text ?? '').slice(0, 24).replace(/[|\n]/g, ' ')}" | ${mine.get(path)?.disabled ?? 'not in the dump'} | ${n ? shown(n) : '-'} | ${c ? shown(c) : '-'} | ${r.strength?.toFixed(2) ?? '-'} | ${r.ink?.toFixed(2) ?? '-'} | ${r.shift?.map((v) => v.toFixed(2)).join(', ') ?? '-'} | ${off ? off.map((v) => +v.toFixed(3)).join(', ') : '-'} | ${cause} | ${r.note} |`); }
}
console.log(`\n${cells} cells, ${fields} fields; cannot be judged: ${without.length}${without.map((w) => `\n- ${w}`).join('')}`);
