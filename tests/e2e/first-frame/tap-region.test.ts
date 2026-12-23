// The analyzer on made-up frames, with the options of first-frame.e2e.ts. No ffmpeg, no device.
import { analyzeFrames, H, W } from '@bake-native/testing/first-frame';
import { expect, test } from 'vitest';

type Paint = [y0: number, y1: number, level: number, x0?: number, x1?: number];
const OPTIONS = { afterMs: 400 };
const HIGHLIGHT = 209; // iOS systemGray4 on a white row
const BAR = H - 8; // a 48 dp navigation bar on a 915 dp screen

function frame(base: (x: number, y: number) => number, ...paints: Paint[]): Uint8Array {
  const f = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = base(x, y);
  for (const [y0, y1, level, x0 = 0, x1 = W] of paints)
    for (let y = y0; y < y1; y++) f.fill(level, y * W + x0, y * W + x1);
  return f;
}
const list = (...p: Paint[]) => frame((x, y) => (y % 10 === 4 && x > 5 && x < 40 ? 60 : 255), ...p);
const screen = (...p: Paint[]) => frame((x, y) => (((x >> 3) + (y >> 3)) % 2 ? 40 : 180), ...p);
const flat = (...p: Paint[]) => frame(() => 255, ...p);
const times = (n: number, f: Uint8Array) => Array.from({ length: n }, () => f);
/** 36 frames at rest (600 ms), then what follows the tap. */
const run = (rest: Uint8Array, ...after: Uint8Array[][]) =>
  analyzeFrames([...times(36, rest), ...after.flat()], OPTIONS);

test.each([
  ['in the middle', 80, 90],
  ['at the very bottom', H - 7, H],
])('the clock starts at the highlight of a row %s', (_, y0, y1) => {
  const r = run(list(), times(10, list([y0, y1, HIGHLIGHT])), times(30, screen()));
  expect(r).toMatchObject({ tapFrame: 36, contentFrame: 46, tapToContentMs: 167, blankFrames: 0 });
  expect(r.fault).toBeNull();
});

test('a highlight that is nowhere in the recording is "start not seen", not 0 ms', () => {
  const fault = (...after: Uint8Array[][]) => {
    const r = run(list(), ...after);
    expect(r.tapToContentMs).toBeNull();
    return r.fault;
  };
  expect(fault(times(30, screen()))).toBe('start not seen');
  expect(fault(times(5, flat()), times(30, screen()))).toBe('start not seen');
  expect(fault(times(30, list()))).toBe('no tap seen');
  expect(fault(times(30, list([80, 90, HIGHLIGHT])))).toBe('no content seen');
});

// API 34, 3-button bar, `input tap` on the bottom row: at rest until 1192 ms, the row 18 levels
// darker from 1207 to 1242 ms, the new screen at 1258 ms. 18 levels are under the analyzer's 24.
test('a highlight too faint to see is an error, not 0 ms', () => {
  const faint = list([H - 14, H - 8, 255 - 18]);
  const r = analyzeFrames([...times(72, list()), ...times(3, faint), ...times(30, screen())], OPTIONS);
  expect(r).toMatchObject({ tapFrame: 75, contentFrame: 75, fault: 'start not seen', tapToContentMs: null });
});

test('a list that shows nothing on a tap may start with the new screen (macOS)', () => {
  const r = analyzeFrames([...times(36, list()), ...times(30, screen())], { ...OPTIONS, tapShows: false });
  expect(r).toMatchObject({ fault: null, tapToContentMs: 0 });
});

// 139 of 393 pt on iOS, 108 of 412 dp on Android: one row of the picture, 25 and 19 pixels wide.
test.each([
  ['iOS home indicator', 25],
  ['Android gesture handle', 19],
])('%s: a change of its color does not start the clock', (_, width) => {
  const handle = (level: number): Paint => [H - 3, H - 2, level, 23, 23 + width];
  const lit: Paint = [80, 90, HIGHLIGHT];
  const r = run(list(handle(0)), times(6, list(handle(255))), times(10, list(handle(255), lit)), times(30, screen()));
  expect(r).toMatchObject({ tapFrame: 42, contentFrame: 52 });
});

test('a blank screen above an Android navigation bar of another color is still blank', () => {
  const bar: Paint = [BAR, H, 0];
  const frames = [
    ...times(36, list(bar)),
    ...times(4, list([80, 90, HIGHLIGHT], bar)),
    ...times(5, flat(bar)),
    ...times(30, screen(bar)),
  ];
  expect(analyzeFrames(frames, OPTIONS)).toMatchObject({ tapFrame: 36, blankFrames: 5, contentFrame: 45 });
  // Why `bottom` stays: with the bar in the area, the blank frames are not seen.
  expect(analyzeFrames(frames, { ...OPTIONS, bottom: 0 }).blankFrames).toBe(0);
});
