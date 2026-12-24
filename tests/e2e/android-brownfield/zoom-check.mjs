// node zoom-check.mjs <checkout> <evidence folder>   Only reads. Judges saved frames with two references for the photo:
// the report's (a screenshot, as the test does now) and the cell in the recording's own first frame.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [checkout, folder] = process.argv.slice(2).map((p) => resolve(p));
const load = (f) => import(pathToFileURL(join(checkout, 'tests/e2e', f)).href);
const { parseRawFrames } = await load('support/raw-frames.ts');
const { thumbnail, zoomFrames, zoomCycle } = await load('android-brownfield/zoom-frames.ts');
for (const r of JSON.parse(readFileSync(join(folder, 'report.json'), 'utf8'))) {
  const frames = parseRawFrames(gunzipSync(readFileSync(join(folder, `run-${r.run + 1}.rgb.gz`))));
  const scale = frames[0].width / r.screen[2];
  const [from, to] = [r.cell, r.screen].map((q) => q.map((v) => v * scale));
  const thumb = thumbnail(frames[0], from, 128);
  const at = (f, p) => zoomFrames([f], { from: from.map((v, k) => v + (to[k] - v) * p), to: from.map((v, k) => v + (to[k] - v) * p), thumb })[0].error;
  console.log(`run ${r.run + 1}: ${frames.length} frames, cell ${r.cell}, screen ${r.screen}`);
  const line = (t) => `${t.between} in-between, max error ${t.maxError}, backwards ${t.backwards}, end ${t.reachedEnd}: ${t.frames.map((s) => `${s.p}/${s.error}`).join(' ')}`;
  console.log(`  screenshot, open: ${line(r.open)}`);
  const samples = zoomFrames(frames, { from, to, thumb });
  const { open, back } = zoomCycle(samples);
  console.log(`  own frame, open:  ${line(open)}\n  own frame, back:  ${line(back)}`);
  console.log(`  own frame, all:   ${samples.map((s, i) => `${i}:${s.p}/${s.error}`).join(' ')}`);
  // The frame at rest: the one in the longest row of equal neighbours with the largest p.
  const rest = samples.reduce((a, s, i) => (s.p > samples[a].p ? i : a), 0);
  for (const i of new Set([rest, 48].filter((i) => frames[i])))
    console.log(`  frame ${i}: error at p ${[1, 0.98, 0.96, 0.94, 0.929, 0.9, 0.85].map((p) => `${p}: ${at(frames[i], p)}`).join(', ')}`);
  // Colors: the cell in the first frame against the cell when the photo is back.
  const mean = (f, [x, y, w, h]) => { const s = [0, 0, 0]; let n = 0; for (let j = Math.ceil(y) + 2; j < y + h - 2; j++) for (let k = Math.ceil(x) + 2; k < x + w - 2; k++, n++) for (let c = 0; c < 3; c++) s[c] += f.data[j * f.stride + k * 3 + c]; return s.map((v) => (v / n).toFixed(1)).join('/'); };
  console.log(`  mean color of the cell: first frame ${mean(frames[0], from)}, last frame ${mean(frames.at(-1), from)}`);
}
// Where the photo really is: a free fit of the photo FILE (a square of side s around cx, cy) to one frame. A constant
// color difference is taken out and printed, so place and color cannot be mixed up.
const { createRequire } = await import('node:module');
const { execFileSync } = await import('node:child_process');
const { mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { PNG } = createRequire(join(checkout, 'tests/e2e/zoom-check.cjs'))('pngjs');
let png = process.argv[4];
if (!png) {
  png = join(mkdtempSync(join(tmpdir(), 'zoom-')), 'photo.png');
  execFileSync('sips', ['-s', 'format', 'png', join(checkout, 'examples/brownfield-embed/src/gallery-photos/mountains.jpg'), '--out', png], { stdio: 'ignore' });
}
const image = PNG.sync.read(readFileSync(png));
const full = { width: image.width, height: image.height, stride: image.width * 3, data: Buffer.alloc(image.width * image.height * 3) };
for (let i = 0, j = 0; i < image.data.length; i += 4, j += 3) image.data.copy(full.data, j, i, i + 3);
const photo = thumbnail(full, [0, 0, full.width, full.height], 128);
function place(f, [x, y, w, h], start, reach) {
  const points = [];
  for (let j = 0; j < 24; j++) for (let i = 0; i < 24; i++) {
    const px = Math.round(x + w * (0.06 + (0.88 * i) / 23)), py = Math.round(y + h * (0.06 + (0.88 * j) / 23));
    const o = py * f.stride + px * 3;
    points.push([px + 0.5, py + 0.5, f.data[o], f.data[o + 1], f.data[o + 2]]);
  }
  const judge = ([s, cx, cy]) => {
    const d = points.map(([px, py, ...c]) => { const q = photo.at((px - cx) / s + 0.5, (py - cy) / s + 0.5); return c.map((v, k) => v - q[k]); });
    const color = [0, 1, 2].map((k) => d.reduce((a, v) => a + v[k], 0) / d.length);
    return { error: d.reduce((a, v) => a + Math.abs(v[0] - color[0]) + Math.abs(v[1] - color[1]) + Math.abs(v[2] - color[2]), 0) / d.length / 3, color };
  };
  let best = { at: start, ...judge(start) };
  for (let a = -6; a <= 6; a++) for (let b = -4; b <= 4; b++) for (let c = -6; c <= 6; c++) {
    const q = [start[0] + (reach * a) / 6, start[1] + (reach * b) / 8, start[2] + (reach * c) / 6];
    const v = judge(q); if (v.error < best.error) best = { at: q, ...v };
  }
  for (let step = reach / 6; step > 0.2; step /= 2) for (let moved = true; moved; ) {
    moved = false;
    for (let k = 0; k < 3; k++) for (const sign of [-1, 1]) {
      const q = [...best.at]; q[k] += sign * step;
      const v = judge(q); if (v.error < best.error) { best = { at: q, ...v }; moved = true; }
    }
  }
  const text = (q, v) => `side ${q[0].toFixed(1)}, centre ${q[1].toFixed(1)} ${q[2].toFixed(1)}: error ${v.error.toFixed(1)}, color ${v.color.map((n) => n.toFixed(1)).join('/')}`;
  return `expected ${text(start, judge(start))} | found ${text(best.at, best)}`;
}
for (const r of JSON.parse(readFileSync(join(folder, 'report.json'), 'utf8'))) {
  const frames = parseRawFrames(gunzipSync(readFileSync(join(folder, `run-${r.run + 1}.rgb.gz`))));
  const { width: W, height: H } = frames[0];
  const [x, y, w, h] = r.cell.map((v) => (v * W) / r.screen[2]);
  const cell = [w, x + w / 2, y + h / 2];
  console.log(`run ${r.run + 1}, free fit (side and centre in pixels of the ${W}x${H} recording)`);
  console.log(`  cell, first frame: ${place(frames[0], [x, y, w, h], cell, 18)}`);
  console.log(`  cell, last frame:  ${place(frames.at(-1), [x, y, w, h], cell, 18)}`);
  const end = Number(process.argv[5] ?? 48);
  console.log(`  screen, frame ${end}: ${place(frames[end], [0, 0, W, H * 0.6], [H, W / 2, H / 2], 90)}`);
}
