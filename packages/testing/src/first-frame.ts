// Tap -> first frame of a screen, read from a screen recording (what the OS put on the display,
// not what the app reports). tests/e2e/first-frame uses it on every device target.
//
//   analyzeFirstFrame(video, { fps, top, bottom, afterMs, startArea }) -> {
//     frames, fps,
//     tapFrame       first frame after `afterMs` that differs from the frame at `afterMs` (the
//                    list reacting to the tap). With `startArea`, only a change in that part of the
//                    picture counts: a mark the system draws for the touch, for an app whose list
//                    shows nothing on a short tap (Android)
//     contentFrame   first frame after it that is the new screen's content: not blank, far
//                    from the list, and changed over most of the content area's height (`band`:
//                    the tapped row's highlight changes one row's band, which on a short screen
//                    such as a folded iPhone Duo is past `content` of the area, not the screen)
//     blankFrames    frames between them that are blank (a flat screen: white, or any one
//                    color: the new screen shown before its first frame was drawn)
//     tapToContentMs (contentFrame - tapFrame) / fps
//     jumpFrames     frames from the content on that differ from the recording's last frame in
//                    more than 10 % of the content area (a static screen: another screen first,
//                    e.g. a snapshot of another build replaced by the app's own)
//   }
// A frame is compared below the status bar and a large-title navigation bar (`top`, share of
// the height: 0.2, an iPhone's large title ends near 0.18) and above
// the home indicator or navigation bar (`bottom`). Only the tap is looked for down to `tapBottom`
// (0: the edge), because the tapped row can stand at the very bottom. Blank frames and content keep
// `bottom`: a navigation bar of another color would make a blank screen look drawn. Needs ffmpeg;
// analyzeFrames takes the frames themselves.
import { execFileSync } from 'node:child_process';

export const W = 72;
export const H = 156;

/** The size `startArea` is read at: enough for a line of small text. */
const START_W = 240;
const START_H = 160;

/** Gray frames of `video` resampled to `fps`, W x H each. */
export function grayFrames(video, fps = 60) {
  return decode(video, `fps=${fps},scale=${W}:${H}`, W * H);
}

/** Gray frames of one part of `video`, given in shares of the picture. */
export function areaFrames(video, { x, y, width, height }, fps = 60) {
  const crop = `crop=iw*${width}:ih*${height}:iw*${x}:ih*${y}`;
  return decode(video, `fps=${fps},${crop},scale=${START_W}:${START_H}`, START_W * START_H);
}

function decode(video, filter, size) {
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', video, '-vf', `${filter},format=gray`, '-f', 'rawvideo', '-'],
    { maxBuffer: 1 << 28 },
  );
  const out = [];
  for (let i = 0; i + size <= raw.length; i += size) out.push(raw.subarray(i, i + size));
  return out;
}

/** Share of the region's pixels within 8 levels of its most common level. */
export function flatness(f, y0, y1) {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = 0; x < W; x++) {
      hist[f[y * W + x]]++;
      n++;
    }
  let mode = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[mode]) mode = v;
  let near = 0;
  for (let v = Math.max(0, mode - 8); v <= Math.min(255, mode + 8); v++) near += hist[v];
  return { flat: near / n, level: mode };
}

/** Share of the region's pixels that moved by more than 24 levels between two frames. */
export function changed(a, b, y0, y1) {
  let c = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = 0; x < W; x++) {
      if (Math.abs(a[y * W + x] - b[y * W + x]) > 24) c++;
      n++;
    }
  return c / n;
}

/** Share of the region's rows between the first and the last row where two frames differ (a few
 *  pixels moved by more than 24 levels): a highlighted list row is a band, a new screen all of it. */
export function changedBand(a, b, y0, y1) {
  let first = -1;
  let last = -1;
  for (let y = y0; y < y1; y++) {
    let c = 0;
    for (let x = 0; x < W; x++) if (Math.abs(a[y * W + x] - b[y * W + x]) > 24) c++;
    if (c >= 2) {
      if (first < 0) first = y;
      last = y;
    }
  }
  return first < 0 ? 0 : (last - first + 1) / (y1 - y0);
}

/** The first frame after `from` in which the start area changed: 0.4 % of it by over 24 levels. */
function firstMark(area, from) {
  const differs = (f) => {
    let n = 0;
    for (let i = 0; i < f.length; i++) if (Math.abs(f[i] - area[from][i]) > 24) n++;
    return n > f.length * 0.004;
  };
  return area.findIndex((f, i) => i > from && differs(f));
}

export function analyzeFirstFrame(video, options: any = {}) {
  const { startArea, ...rest } = options;
  const start = startArea && areaFrames(video, startArea, options.fps);
  return analyzeFrames(grayFrames(video, options.fps), { ...rest, start });
}

/** analyzeFirstFrame on gray frames of W x H; `start`: the same frames of the start area. */
export function analyzeFrames(
  fs,
  {
    fps = 60,
    top = 0.2,
    bottom = 0.05,
    tapBottom = 0,
    blank = 0.985,
    content = 0.15,
    band = 0.6,
    afterMs = 0,
    start = undefined,
  }: any = {},
) {
  const y0 = Math.round(H * top);
  const y1 = H - Math.round(H * bottom);
  const tapY1 = H - Math.round(H * tapBottom);
  const result = {
    frames: fs.length,
    fps,
    tapFrame: -1,
    contentFrame: -1,
    blankFrames: 0,
    blankLevels: [],
    tapToContentMs: null,
    jumpFrames: 0,
  };
  if (fs.length < 2) return result;
  // The list as it was just before the tap could happen (`afterMs` into the recording: the
  // caller taps no earlier), so a change before it (a counter, a scroll settling) is not the tap.
  const from = Math.min(fs.length - 1, Math.floor((afterMs * fps) / 1000));
  const list = fs[from];
  result.tapFrame = start
    ? firstMark(start, from)
    : fs.findIndex((f, i) => i > from && changed(f, list, y0, tapY1) > 0.01);
  if (result.tapFrame < 0) return result;
  for (let i = result.tapFrame; i < fs.length; i++) {
    const { flat, level } = flatness(fs[i], y0, y1);
    if (flat >= blank) {
      result.blankFrames++;
      if (result.blankLevels.length < 8) result.blankLevels.push(level);
      continue;
    }
    if (changed(fs[i], list, y0, y1) >= content && changedBand(fs[i], list, y0, y1) >= band) {
      result.contentFrame = i;
      break;
    }
  }
  if (result.contentFrame >= 0) {
    result.tapToContentMs = Math.round(((result.contentFrame - result.tapFrame) * 1000) / fps);
    const last = fs[fs.length - 1];
    for (let i = result.contentFrame; i < fs.length; i++) if (changed(fs[i], last, y0, y1) > 0.1) result.jumpFrames++;
  }
  return result;
}
