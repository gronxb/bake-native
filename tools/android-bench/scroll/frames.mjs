// For scroll.sh. One observation is a new process, 4 swipes to warm up and 8 measured ones in react/rn-migration.
//   frames.mjs <serial> <apk> <out.json>   writes [timestamp s, elapsed s, target interval s] for each frame, the input of the shared kit's
//                                          scroll-adapter.mjs, and beside it out.raw.json with everything the device said
//   frames.mjs replay <out.raw.json>...    judges saved observations again, without a device
// Exit status: 0 done, 1 failed, 3 INVALID: a swipe did not leave the list coasting, so the whole observation has to be repeated. Only the
// list's position decides that, never a frame: a build that draws no frame while its list has to move is slow, and that is a result.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CODE = 'com.bakenative.examples.brownfield';
/** scroll.sh sets it for builds with an application ID of their own. */
const APP = process.env.APP_ID || CODE;
/** On the page all the time. Without it another screen is open, and the catalog's own list would scroll too. */
const TITLE = 'RN Drop-in Markets';
const WARM_UP = 4;
const SWIPES = 12;
const MEASURED_NS = 500e6;
const STILL_NS = 300e6;
const STILL_LIMIT_MS = 10_000;
const FRAME_S = 1 / 60;
/** The part of the screen's height that the finger moves over, down or up again. */
const swipe = (n) => (n % 4 === 3 ? [0.35, 0.65] : [0.75, 0.45]);
/** Of the screen's height. Android moves a list for about 0.8 s over such a way, so it still moves when the measured time ends. */
const COAST = 0.5;

export class Invalid extends Error {}

/**
 * The vsync times in ns of a `dumpsys gfxinfo <app> framestats`, oldest first. The page draws only while its list moves. Frames with a flag
 * count as well: their durations say nothing, but they were drawn, and leaving one out would look like a missed frame.
 */
export function vsyncs(dump) {
  const times = new Set();
  let column = -1;
  for (const line of dump.split(/\r?\n/)) {
    const cells = line.split(',');
    if (cells[0] === 'Flags') column = cells.indexOf('IntendedVsync');
    else if (column > 0 && cells.length > column && /^\d+$/.test(cells[0])) times.add(Number(cells[column]));
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * How far the list is scrolled, in px from an origin that never changes, by a `uiautomator dump`. All rows have the same height. The first and
 * the last row on the screen may be cut off, so two rows between them count.
 */
export function position(xml) {
  const tops = new Map();
  for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
    const row = /(?:text|content-desc)="[^"]*Asset #(\d+)/.exec(node);
    const top = /bounds="\[-?\d+,(-?\d+)\]/.exec(node);
    if (row && top && !tops.has(Number(row[1]))) tops.set(Number(row[1]), Number(top[1]));
  }
  const rows = [...tops].toSorted(([a], [b]) => a - b).slice(1, -1);
  if (rows.length < 2) throw new Error(`${tops.size} rows of the list are on the screen: its position is not known`);
  const [[first, top], [last, bottom]] = [rows[0], rows.at(-1)];
  return (first * (bottom - top)) / (last - first) - top;
}

/** Throws when the list did not go on by itself in the finger's direction. `from` and `to` are its positions at rest, before and after. */
export function coasted(n, { from, to, height }) {
  if (![from, to, height].every(Number.isFinite)) throw new Error(`swipe ${n + 1}: the list's position was not saved`);
  const [start, end] = swipe(n);
  const finger = (start - end) * height;
  const coast = Math.sign(finger) * (to - from) - Math.abs(finger);
  if (coast < COAST * height)
    throw new Invalid(`swipe ${n + 1}: the list did not coast: ${Math.round(coast)} px beyond the finger's way`);
}

/** `now` has to be from before the dump: a frame drawn in between is in the dump then, and never missed. */
export function isStill(times, now) {
  const last = times.at(-1) ?? 0;
  if (last > now + 1e9) throw new Error('the frames and /proc/uptime have different clocks');
  return now - last >= STILL_NS;
}

/**
 * The frames of one swipe for the time after the finger's lift, each with the time since the frame before. The first counts from the last
 * frame before that time and the last one is the first after it, so a long gap at either end is not lost. Without a frame before, the first
 * counts from the lift, and without one after, the gap lasts until `read`, the time of the dump: the true gap is at least as long.
 */
export function fling(times, lift, read) {
  const end = lift + MEASURED_NS;
  if (!(read >= end)) throw new Error('the frames were read before the measured time was over');
  const inside = times.filter((time) => time >= lift && time < end);
  const all = [times.findLast((time) => time < lift) ?? lift, ...inside, times.find((time) => time >= end) ?? read];
  return all.slice(1).map((time, i) => [time / 1e9, (time - all[i]) / 1e9, FRAME_S]);
}

/** The adapter's rows of one observation: `swipes` is [{ lift, read, dump, from, to, height }], in ns, text and px. */
export function rows(swipes) {
  if (swipes.length !== SWIPES) throw new Error(`${swipes.length} swipes instead of ${SWIPES}`);
  for (const [n, one] of swipes.entries()) coasted(n, one);
  const flings = swipes.map(({ lift, read, dump }) => fling(vsyncs(dump), lift, read));
  const frames = flings.slice(WARM_UP).flat();
  const steps = frames.map(([, elapsed]) => elapsed).toSorted((a, b) => a - b);
  const usual = steps[steps.length >> 1];
  if (Math.abs(usual - FRAME_S) > 0.002)
    throw new Error(`the usual step is ${(usual * 1000).toFixed(1)} ms: the display must run at 60 Hz`);
  return frames;
}

const uptime = (text) => Number(text.trim().split(/\s+/)[0]) * 1e9;

/** All swipes of an open page. `shell` runs one command on the device, `sleep` waits for ms. */
export async function observe(shell, sleep, width, height) {
  const read = () => {
    const [now, ...dump] = shell(`cat /proc/uptime; dumpsys gfxinfo ${APP} framestats`).split('\n');
    return { now: uptime(now), dump: dump.join('\n') };
  };
  const standstill = async (n) => {
    for (let waited = 0; waited <= STILL_LIMIT_MS; waited += 100) {
      const { now, dump } = read();
      if (isStill(vsyncs(dump), now)) return;
      await sleep(100);
    }
    throw new Error(
      `${n === 0 ? 'before the first swipe' : `after swipe ${n}`} the list did not stand still within ${STILL_LIMIT_MS / 1000} s`,
    );
  };
  const where = () => position(shell('uiautomator dump /sdcard/scroll.xml >/dev/null 2>&1; cat /sdcard/scroll.xml'));
  const x = width >> 1;
  const swipes = [];
  await standstill(0);
  let from = where();
  for (let n = 0; n < SWIPES; n++) {
    const [start, end] = swipe(n);
    // The time since boot right after the finger has left the screen: the clock of the frames, as an emulator never sleeps.
    const lift = uptime(
      shell(`input swipe ${x} ${Math.round(height * start)} ${x} ${Math.round(height * end)} 60; cat /proc/uptime`),
    );
    // Long enough to have the first frame after the measured time even when some are missing.
    await sleep(800);
    const { now, dump } = read();
    // At rest again, and outside the measured time: reading the position takes about 2 s.
    await standstill(n + 1);
    const to = where();
    swipes.push({ lift, read: now, dump, from, to, height });
    from = to;
  }
  return swipes;
}

async function main([serial, apk, out]) {
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  adb('install', '-r', apk);
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  shell(`am force-stop ${APP}`);
  shell(`am start -W -n ${APP}/${CODE}.CatalogActivity --es open react/rn-migration`);
  await sleep(4000);
  if (!shell('uiautomator dump /sdcard/scroll.xml >/dev/null 2>&1; cat /sdcard/scroll.xml').includes(TITLE))
    throw new Error(`"${TITLE}" is not on the screen: is react/rn-migration in this app?`);
  const [width, height] = /(\d+)x(\d+)\s*$/.exec(shell('wm size').trim()).slice(1).map(Number);
  const swipes = await observe(shell, sleep, width, height);
  writeFileSync(out.replace(/\.json$/, '.raw.json'), JSON.stringify(swipes));
  const pid = shell(`pidof ${APP} || true`).trim();
  shell(`am force-stop ${APP}`);
  if (pid === '') throw new Error('the app has gone');
  writeFileSync(out, JSON.stringify(rows(swipes)));
}

function replay(files) {
  for (const file of files) {
    let verdict;
    try {
      verdict = `valid, ${rows(JSON.parse(readFileSync(file, 'utf8'))).length} frames`;
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      verdict = `INVALID, ${error.message}`;
    }
    console.log(`${file}: ${verdict}`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [first, ...rest] = process.argv.slice(2);
  try {
    if (first === 'replay') replay(rest);
    else await main([first, ...rest]);
  } catch (error) {
    console.error(error instanceof Invalid ? `INVALID: ${error.message}` : error);
    process.exitCode = error instanceof Invalid ? 3 : 1;
  }
}
