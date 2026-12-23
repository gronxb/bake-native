// For scroll.sh. One observation is a new process, 4 swipes to warm up and 8 measured ones in react/rn-migration.
//   frames.mjs <serial> <apk> <out.json>   writes [timestamp s, elapsed s, target interval s] for each frame, the input of the shared kit's
//                                          scroll-adapter.mjs, and beside it out.raw.json with everything the device said
//   frames.mjs replay <out.raw.json>...    judges saved observations again, without a device
// Exit status: 0 done, 1 failed, 3 INVALID: a swipe did not leave the list moving, so the whole observation has to be repeated.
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

/** `now` has to be from before the dump: a frame drawn in between is in the dump then, and never missed. */
export function isStill(times, now) {
  const last = times.at(-1) ?? 0;
  if (last > now + 1e9) throw new Error('the frames and /proc/uptime have different clocks');
  return now - last >= STILL_NS;
}

/**
 * The frames of one swipe for the time after the finger's lift, each with the time since the frame before. The first counts from the last
 * frame before that time and the last one is the first after it, so a long gap at either end is not lost.
 */
export function fling(times, lift) {
  const end = lift + MEASURED_NS;
  const after = times.findIndex((time) => time >= end);
  if (after < 0) {
    const drawn = times.filter((time) => time >= lift).length;
    throw new Invalid(`the list did not move on for ${MEASURED_NS / 1e6} ms after the finger's lift: ${drawn} frames`);
  }
  const before = times.findLastIndex((time) => time < lift);
  if (before < 0) throw new Invalid('no frame while the finger moved');
  return times.slice(before + 1, after + 1).map((time, i) => [time / 1e9, (time - times[before + i]) / 1e9, FRAME_S]);
}

/** The adapter's rows of one observation: `swipes` is [{ lift, dump }], in ns and text. */
export function rows(swipes) {
  if (swipes.length !== SWIPES) throw new Error(`${swipes.length} swipes instead of ${SWIPES}`);
  const flings = swipes.map(({ lift, dump }, n) => {
    try {
      return fling(vsyncs(dump), lift);
    } catch (error) {
      if (error instanceof Invalid) throw new Invalid(`swipe ${n + 1}: ${error.message}`);
      throw error;
    }
  });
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
    throw new Error(`before swipe ${n + 1} the list did not stand still within ${STILL_LIMIT_MS / 1000} s`);
  };
  const x = width >> 1;
  const swipes = [];
  for (let n = 0; n < SWIPES; n++) {
    await standstill(n);
    const [from, to] = n % 4 === 3 ? [0.35, 0.65] : [0.75, 0.45];
    // The time since boot right after the finger has left the screen: the clock of the frames, as an emulator never sleeps.
    const lift = uptime(
      shell(`input swipe ${x} ${Math.round(height * from)} ${x} ${Math.round(height * to)} 60; cat /proc/uptime`),
    );
    // Long enough to have the first frame after the measured time even when some are missing.
    await sleep(800);
    swipes.push({ lift, dump: read().dump });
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
