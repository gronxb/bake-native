// What the Android screen showed, by the OS: `screenrecord --output-format=frames` streams one raw
// RGB frame each time the display's content changes (no change, no frame), so the frames from a
// tap on are what the user saw, composited by SurfaceFlinger, transitions included.
//   record(serial, { size }) -> { stop(): Promise<Frame[]> }   frames with their host arrival time
//   parse(buffer)                                              the frames of a recorded stream
//   analyze(frames, tapMs, { before })                         tap -> first change, first content
//                                                              frame, blank frames between
// The format of the stream: support/raw-frames.ts.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { parseRawFrames } from '../support/raw-frames.ts';

/** Frames of a raw stream, with their host arrival time where `times` has it. */
export function parse(buf, times = []) {
  return parseRawFrames(buf).map((f) => ({ ...f, at: times.find((t) => t.offset >= f.end)?.ms }));
}

/** Starts recording the display of device `serial`; `stop()` ends it and returns its frames. */
export function record(serial, { size = '216x468', adb = 'adb', evidence } = {}) {
  const child = spawn(adb, ['-s', serial, 'exec-out', 'screenrecord', '--output-format=frames', '--size', size, '-'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const chunks = [];
  const times = [];
  let total = 0;
  child.stdout.on('data', (c) => {
    chunks.push(c);
    total += c.length;
    times.push({ offset: total, ms: performance.now() });
  });
  const started = new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('error', reject);
    child.once('close', (code) => reject(new Error(`screenrecord exited ${code} before its first frame`)));
  });
  return {
    started,
    stop: () =>
      new Promise((resolve, reject) => {
        const finish = () => {
          try {
            const raw = Buffer.concat(chunks);
            if (evidence) {
              writeFileSync(`${evidence}.rgb.gz`, gzipSync(raw));
              writeFileSync(`${evidence}.times.json`, JSON.stringify(times));
            }
            resolve(parse(raw, times));
          } catch (error) {
            reject(error);
          }
        };
        if (child.exitCode !== null || child.signalCode !== null) return finish();
        child.once('close', finish);
        child.kill();
      }),
  };
}

/** Mean RGB difference of two same-size frames, over rows [y0, y1). */
function diff(a, b, y0, y1) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = 0; x < a.width; x += 2) {
      const i = y * a.stride + x * 3;
      sum +=
        Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2]);
      n++;
    }
  }
  return n ? sum / n / 3 : 0;
}

/** Nothing drawn in rows [y0, y1): under 0.3 % of the pixels differ from the middle one by over 48. */
export function blank(f, y0 = Math.floor(f.height * 0.13), y1 = Math.floor(f.height * 0.94)) {
  const m = Math.floor((y0 + y1) / 2) * f.stride + Math.floor(f.width / 2) * 3;
  const ref = [f.data[m], f.data[m + 1], f.data[m + 2]];
  let differ = 0;
  let all = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < f.width; x++) {
      const i = y * f.stride + x * 3;
      all++;
      if (
        Math.abs(f.data[i] - ref[0]) > 48 ||
        Math.abs(f.data[i + 1] - ref[1]) > 48 ||
        Math.abs(f.data[i + 2] - ref[2]) > 48
      )
        differ++;
    }
  }
  return differ < all * 0.003;
}

/**
 * From the tap (host time `tapMs`) on: the first frame that differs from the screen before it (the
 * response), each frame after it until the screen settles, and the first one that shows the new
 * screen's content: not blank, and settled (the next frames change it less than the transition
 * did). Returns { changeMs, contentMs, blankFrames, frames }.
 */
export function analyze(frames, tapMs, { settleMs = 1500 } = {}) {
  const before = frames.filter((f) => f.at !== undefined && f.at <= tapMs).at(-1) ?? frames[0];
  const after = frames.filter((f) => f.at !== undefined && f.at > tapMs);
  if (!before || !after.length) return { changeMs: null, contentMs: null, blankFrames: 0, frames: after.length };
  const h = before.height;
  const content = [Math.floor(h * 0.13), Math.floor(h * 0.94)];
  // The first frame that differs from the screen before (a row's press highlight counts).
  const changed = after.find((f) => diff(f, before, content[0], content[1]) > 2);
  // The first frame of the new screen: the content area mostly replaced (a transition draws the
  // new window from its first frame on; the press highlight changes one row only) and not blank.
  const shown = after.find((f) => diff(f, before, content[0], content[1]) > 15 && !blank(f));
  const settled = after.filter((f) => f.at - tapMs <= settleMs);
  // Blank frames anywhere from the tap until the screen settles: white or background only.
  const blankFrames = settled.filter((f) => blank(f)).length;
  return {
    changeMs: changed ? Math.round(changed.at - tapMs) : null,
    contentMs: shown ? Math.round(shown.at - tapMs) : null,
    blankFrames,
    frames: after.length,
  };
}

/** The stage background is #08090e. The body is #050508 and the tiles use brighter colors. */
const stageBackground = (r, g, b) => Math.abs(r - 8) <= 1 && Math.abs(g - 9) <= 1 && Math.abs(b - 14) <= 1;
const stressTile = (r, g, b) => r >= 72 && b >= 94 && r - g >= 27 && b - g >= 27;

/** Locate the settled stage, then check each capture in a 4×4 grid within those bounds. */
export function stressStage(frames, tapMs) {
  const after = frames.filter((f) => f.at > tapMs);
  const last = after.at(-1);
  if (!last) return null;
  // Color matches below the scene can belong to the navigation bar. Use the longest
  // contiguous band of rows that contain a substantial amount of the stage background.
  let band = null,
    stage = null;
  for (let y = 0; y < last.height; y++) {
    let left = last.width,
      right = 0,
      count = 0;
    for (let x = 0; x < last.width; x++) {
      const i = y * last.stride + x * 3;
      if (!stageBackground(last.data[i], last.data[i + 1], last.data[i + 2])) continue;
      left = Math.min(left, x);
      right = x + 1;
      count++;
    }
    if (count < last.width * 0.12) {
      band = null;
      continue;
    }
    band = band ? [Math.min(band[0], left), band[1], Math.max(band[2], right), y + 1] : [left, y, right, y + 1];
    if (!stage || band[3] - band[1] > stage[3] - stage[1]) stage = band;
  }
  if (!stage) return null;
  const [x0, y0, x1, y1] = stage;
  const width = x1 - x0,
    height = y1 - y0;
  if (width < last.width / 2 || width / height < 0.55 || width / height > 0.85) return null;
  const stages = [];
  for (const [index, f] of after.entries()) {
    const background = new Uint32Array(16),
      tiles = new Uint32Array(16);
    for (let y = y0 + 2; y < y1 - 2; y++)
      for (let x = x0 + 2; x < x1 - 2; x++) {
        const cell = Math.floor(((y - y0) * 4) / height) * 4 + Math.floor(((x - x0) * 4) / width);
        const i = y * f.stride + x * 3;
        const r = f.data[i],
          g = f.data[i + 1],
          b = f.data[i + 2];
        if (stageBackground(r, g, b)) background[cell]++;
        if (stressTile(r, g, b)) tiles[cell]++;
      }
    if (background.every((n) => n >= ((width * height) / 16) * 0.04)) {
      stages.push({
        index,
        tileCells: tiles.filter((n) => n >= 3).length,
        tilePixels: tiles.reduce((n, v) => n + v, 0),
      });
    }
  }
  return {
    bounds: [x0, y0, width, height],
    firstStage: stages[0] ?? null,
    firstDistributed: stages.find((f) => f.tileCells === 16) ?? null,
    tileFreeFrames: stages.filter((f) => f.tilePixels === 0).length,
  };
}
