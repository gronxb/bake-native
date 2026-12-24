#!/usr/bin/env node
// Text fields are masked in the pixel check, so a wrong field can look like a pass. This compares what
// each field shows, from saved cells (dumps and pictures). It judges nothing and writes no report.json.
//   node tests/e2e/parity5/fields.mjs <folder with the cells> <platform> [--out <file.json>]
// <platform> is the name in the files: <platform>.json and <platform>-hydrated.png.
//
// A field counts as visible when Chromium's picture shows it: its box, moved by the page's scroll offset and
// cut to its clip and the picture, has room, and its strongest ink there is the field's own text colour.
// Everything else is listed as "not visible": outside the picture, cut away, or covered (an open dialog).
// Per visible field:
//   content  the dumps: value or placeholder, text, number of lines, all lines drawn; the pictures, inside the
//            box without its border: rows of ink (= lines), and each row's top, bottom, left and right, 1 device px
//   colour   the strongest ink colour, 24 of 255 per channel
// Ink is 40 of 255 away from the most common colour of the box. "content" means failing, but only after a look at
// the picture: a resize grip counts as a row, and very pale text looks shorter. "colour" is named apart.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const MOVED = 1;
const COLOUR = 24;
const INK = 40;
const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** The part of `rect` (page position) that the picture can show, in device px without the border; null: nothing. */
export function shownBox(rect, clip, scroll, scale, width, height) {
  const cut = clip ?? [rect[0], rect[1], rect[2], rect[3]];
  const x0 = Math.max(0, Math.round((Math.max(rect[0] + 2, cut[0]) - scroll[0]) * scale));
  const y0 = Math.max(0, Math.round((Math.max(rect[1] + 2, cut[1]) - scroll[1]) * scale));
  const x1 = Math.min(width, Math.round((Math.min(rect[0] + rect[2] - 2, cut[0] + cut[2]) - scroll[0]) * scale));
  const y1 = Math.min(height, Math.round((Math.min(rect[1] + rect[3] - 2, cut[1] + cut[3]) - scroll[1]) * scale));
  return x1 - x0 < 4 || y1 - y0 < 4 ? null : [x0, y0, x1, y1];
}

/** The rows of ink in a box ([top, bottom, left, right] each) and the ink colour farthest from the background. */
export function ink(png, [x0, y0, x1, y1]) {
  const at = (x, y) => png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3);
  const count = new Map();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) count.set(at(x, y).join(), (count.get(at(x, y).join()) ?? 0) + 1);
  const ground = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0].split(',').map(Number);
  const rows = [];
  let row = null;
  let colour = null;
  let most = INK;
  for (let y = y0; y < y1; y++) {
    let left = -1;
    let right = -1;
    for (let x = x0; x < x1; x++) {
      const d = far(at(x, y), ground);
      if (d <= INK) continue;
      if (left < 0) left = x - x0;
      right = x - x0;
      if (d > most) [most, colour] = [d, [...at(x, y)]];
    }
    if (left < 0) row = null;
    else if (row) Object.assign(row, [row[0], y - y0, Math.min(row[2], left), Math.max(row[3], right)]);
    else rows.push((row = [y - y0, y - y0, left, right]));
  }
  return { rows: rows.filter((r) => r[1] - r[0] >= 2 || rows.length === 1), colour };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function field(native, web, pictures, scroll, scale) {
  const of = web.field;
  const box = (png, rect) => shownBox(rect, web.clipRect, scroll, scale, png.width, png.height);
  const at = box(pictures.web, web.rect);
  if (!at) return { state: 'not visible', why: ['outside the picture or cut away'] };
  const b = ink(pictures.web, at);
  const own = of.color ?? web.color;
  if (!b.colour || far(b.colour, rgb(own)) > COLOUR)
    return { state: 'not visible', why: [`Chromium's ink there is ${b.colour ?? 'none'}, the field's is ${rgb(own)}`] };
  if (!native) return { state: 'content', why: ['missing on native'] };
  const nativeAt = box(pictures.native, native.rect);
  if (!nativeAt) return { state: 'content', why: ['not in the native picture'] };
  const a = ink(pictures.native, nativeAt);
  const content = [];
  if (native.field?.shows !== of.shows) content.push(`shows ${native.field?.shows} / ${of.shows}`);
  if (native.field?.text !== of.text) content.push('text');
  if (native.lines !== web.lines) content.push(`lines ${native.lines} / ${web.lines}`);
  if (native.drawnLines != null && native.drawnLines !== native.lines) content.push(`draws ${native.drawnLines} of ${native.lines} lines`);
  if (a.rows.length !== b.rows.length) content.push(`ink rows ${a.rows.length} / ${b.rows.length}`);
  else {
    const by = [0, 1, 2, 3].map((k) => Math.max(0, ...a.rows.map((r, i) => Math.abs(r[k] - b.rows[i][k]))));
    if (Math.max(...by) > MOVED) content.push(`ink moved: top ${by[0]}, bottom ${by[1]}, left ${by[2]}, right ${by[3]} px`);
  }
  const colour = !a.colour || far(a.colour, b.colour) > COLOUR ? [`colour ${a.colour ?? 'no ink'} / ${b.colour}`] : [];
  return { state: content.length ? 'content' : colour.length ? 'colour' : 'same', why: [...content, ...colour], ink: [a.colour, b.colour] };
}

export function fieldsOf(dir, platform) {
  const json = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const web = json('chromium.json');
  const fields = web.nodes.filter((n) => n.field);
  if (!fields.length) return [];
  const dump = json(`${platform}.json`);
  const png = (f) => PNG.sync.read(readFileSync(join(dir, f)));
  const pictures = { native: png(`${platform}-hydrated.png`), web: png('chromium.png') };
  const nodes = new Map(dump.tree.nodes.map((n) => [n.path, n]));
  return fields.map((w) => ({
    path: w.path,
    shows: w.field.shows,
    text: (w.field.text ?? '').slice(0, 40),
    ...field(nodes.get(w.path), w, pictures, web.scroll ?? [0, 0], dump.scale ?? web.scale ?? 1),
  }));
}

if (import.meta.main) {
  const [cells, platform, flag, out] = process.argv.slice(2);
  if (!cells || !platform || (flag && (flag !== '--out' || !out))) throw new Error('usage: fields.mjs <folder with the cells> <platform> [--out <file.json>]');
  const all = {};
  for (const cell of readdirSync(cells).sort()) {
    if (!['chromium.json', `${platform}.json`, `${platform}-hydrated.png`, 'chromium.png'].every((f) => existsSync(join(cells, cell, f)))) continue;
    const list = fieldsOf(join(cells, cell), platform);
    if (list.length) all[cell] = list;
  }
  const lines = new Map();
  for (const [cell, list] of Object.entries(all))
    for (const f of list) {
      const key = `${f.state.padEnd(11)} | ${cell.replace(/-(light|dark)-(phone|tablet|desktop)$/, '')} | ${f.shows} ${JSON.stringify(f.text)} | ${f.why.join('; ')}`;
      lines.set(key, (lines.get(key) ?? 0) + 1);
    }
  for (const key of [...lines.keys()].sort()) console.log(`${String(lines.get(key)).padStart(3)} ${key}`);
  const cellsWith = (state) => Object.values(all).filter((l) => l.some((f) => f.state === state)).length;
  const total = (state) => Object.values(all).flat().filter((f) => f.state === state).length;
  console.log(`${Object.keys(all).length} cells with a text field | ` + ['content', 'colour', 'same', 'not visible'].map((s) => `${s}: ${total(s)} fields in ${cellsWith(s)} cells`).join(' | '));
  if (out) writeFileSync(out, JSON.stringify(all, null, 1));
}
