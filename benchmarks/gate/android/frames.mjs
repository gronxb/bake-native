// For scroll.sh. One observation is a new process, 4 swipes to warm up and 8 measured ones in react/coin-list.
// From tools/android-bench/scroll at 9d3c8c115. What differs: the page, and rows are known by their ticker, which no other coin has.
// The page draws while its list stands still: about once a second some prices change, with 400 ms of colour after 600 ms. So a frame does not
// prove that the list moved; only its position does. "Still" is a gap of 300 ms between two frames, which the page has in every second.
// COINS is the file with the page's data (examples/showcase/src/data.js of the old commit).
//   frames.mjs <serial> <apk> <out.json> <fling.jar>   writes { frames, work } and beside it out.raw.json with everything the device said.
//                                          frames: [timestamp s, elapsed s, target interval s] for each frame, as the shared kit's
//                                          scroll-adapter.mjs reads them. work: see workTimes, null with WORK_TIMES=none
//   frames.mjs replay <out.raw.json>...    judges saved observations again, without a device
// Exit status: 0 done, 1 failed, 3 INVALID: a swipe did not leave the list coasting, so the whole observation has to be repeated. Only the
// list's position decides that, never a frame: a build that draws no frame while its list has to move is slow, and that is a result.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CODE = 'com.bakenative.examples.brownfield';
/** scroll.sh sets it for builds with an application ID of their own. */
export const APP = process.env.APP_ID || CODE;
const WARM_UP = 4;
const SWIPES = 12;
const MEASURED_NS = 500e6;
const STILL_NS = 300e6;
const STILL_LIMIT_MS = 10_000;
const READ_LIMIT_MS = 10_000;
const AFTER_READ_MS = 500;
const FRAME_S = 1 / 60;
/**
 * `input swipe` does not always leave a list coasting. Fling.java of the device tools does: a move every 8 ms at constant speed, and the lift
 * 8 ms after the last one. It prints "LIFT <ns> late <ms> ms, <n> moves", the lift on the clock of the frames.
 */
export const TOOL = '/data/local/tmp/fling.jar';
/** The part of the screen's height that the finger moves over, down or up again. */
const swipe = (n) => (n % 4 === 3 ? [0.35, 0.65] : [0.75, 0.45]);
/** Of the screen's height. Android moves a list for about 0.8 s over such a way, so it still moves when the measured time ends. */
const COAST = 0.5;

export class Invalid extends Error {}

/** The window with the list. The catalog's window behind it is in the same process, and its frames say nothing about the list. */
const WINDOW = `${APP}/${CODE}.ExampleActivity`;

/** The process of a `dumpsys gfxinfo <app> framestats`. */
export function processOf(dump) {
  const pids = [...dump.matchAll(/^\*\* Graphics info for pid (\d+) \[(.+)\] \*\*/gm)].filter(
    ([, , name]) => name === APP,
  );
  if (pids.length !== 1) throw new Error(`the frames are from ${pids.length} processes of ${APP}, not from one`);
  return Number(pids[0][1]);
}

/**
 * The work of a frame, from Android's own time stamps in ns. Main thread: input, animation (the list moves here), layout and recording.
 * Render thread: from the hand-over to the swap, without the wait for a free buffer. IntendedVsync to FrameCompleted is not used: it has waiting
 * in it. What a thread does outside a frame is not in these numbers.
 */
export const WORK_FIELDS = {
  main: 'HandleInputStart to SyncQueued',
  render: 'SyncStart to SwapBuffers, minus DequeueBufferDuration',
};
const COLUMNS = ['HandleInputStart', 'SyncQueued', 'SyncStart', 'SwapBuffers', 'DequeueBufferDuration'];

/**
 * The vsync times in ns of the list's window in a `dumpsys gfxinfo <app> framestats`, oldest first. The page draws only while its list moves.
 * Frames with a flag count as well: their durations say nothing, but they were drawn, and leaving one out would look like a missed frame.
 */
export const vsyncs = (dump) => framesOf(dump).map(({ vsync }) => vsync);

/** The same frames as { vsync, flags, cell }, where cell(name) is a number, or undefined without such a column. */
function framesOf(dump) {
  const windows = dump.split(/^(?=\s*\S+\/android\.view\.ViewRootImpl@)/m).slice(1);
  const shown = windows.filter((text) => /^.*\(visibility=0\)/.test(text.trimStart()));
  if (shown.length !== 1 || !shown[0].trimStart().startsWith(`${WINDOW}/`))
    throw new Error(
      `not only ${WINDOW} is on the screen: ${shown.map((text) => text.trim().split('/android')[0]).join(', ') || 'no window'}`,
    );
  const found = new Map();
  let head;
  for (const line of shown[0].split(/\r?\n/)) {
    const cells = line.split(',');
    if (cells[0] === 'Flags') head = cells;
    else if (head && cells.length >= head.filter(Boolean).length && /^\d+$/.test(cells[0])) {
      const cell = (name) => (head.includes(name) ? Number(cells[head.indexOf(name)]) : undefined);
      found.set(cell('IntendedVsync'), { vsync: cell('IntendedVsync'), flags: Number(cells[0]), cell });
    }
  }
  if (!head?.includes('IntendedVsync')) throw new Error(`no frame list of ${WINDOW}`);
  return [...found.values()].sort((a, b) => a.vsync - b.vsync);
}

/** The columns for the work times that this device does not give. There has to be a frame in the dump. */
export function missingColumns(dump) {
  const [frame] = framesOf(dump);
  if (!frame) throw new Error('no frame in the dump');
  return COLUMNS.filter((name) => !Number.isFinite(frame.cell(name)));
}

/** The p-th part of a list, by nearest rank. */
const part = (list, p) => list.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(list.length * p) - 1)];

/**
 * The median and the 90th percentile in ms of the work of the measured frames. Android marks unusual frames with a flag, and their durations are
 * not to be trusted: they are counted here, they stay in the missed frames, and they are not in the times.
 */
export function workTimes(swipes) {
  const all = swipes.slice(WARM_UP).flatMap(({ lift, dump }) => {
    const missing = missingColumns(dump);
    if (missing.length) throw new Error(`this device does not give ${missing.join(', ')}`);
    return framesOf(dump).filter(({ vsync }) => vsync >= lift && vsync < lift + MEASURED_NS);
  });
  const usual = all.filter(({ flags }) => flags === 0);
  if (usual.length < all.length / 2 || !usual.length)
    throw new Error(`only ${usual.length} of ${all.length} frames are without a flag`);
  const main = usual.map(({ cell }) => cell('SyncQueued') - cell('HandleInputStart'));
  const render = usual.map(({ cell }) => cell('SwapBuffers') - cell('SyncStart') - cell('DequeueBufferDuration'));
  if (![...main, ...render].every((ns) => ns > 0 && ns < 10e9)) throw new Error('a frame has no plausible work time');
  const ms = (list, p) => part(list, p) / 1e6;
  return {
    mainMedian: ms(main, 0.5),
    main90: ms(main, 0.9),
    renderMedian: ms(render, 0.5),
    render90: ms(render, 0.9),
    unusual: all.length - usual.length,
  };
}

let numbers = new Map();
/** `coins` in the order of the list. */
export function useCoins(coins) {
  numbers = new Map(coins.map(({ ticker }, i) => [ticker, i]));
  if (numbers.size !== coins.length) throw new Error('two coins have the same ticker');
}
export const loadCoins = async () => {
  if (!process.env.COINS) throw new Error('COINS is not set');
  useCoins((await import(pathToFileURL(process.env.COINS).href)).makeCoins(5000));
};

/**
 * The rows of the list in what `screenOf` gives: number, from 0 -> [left, top, right, bottom] of the ticker in px of the screen, which are those
 * of a touch. A row that is read as one text has the ticker as one of its words.
 */
export function rowsOnScreen(xml) {
  const found = new Map();
  for (const [node] of xml.matchAll(/<node [^>]*>/g)) {
    const said = /\btext="([^"]+)"/.exec(node)?.[1] ?? /content-desc="([^"]+)"/.exec(node)?.[1] ?? '';
    const words = said.split(/[\s,]+/).filter((word) => numbers.has(word));
    const at = /bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(node);
    if (words.length !== 1 || !at) continue;
    const row = numbers.get(words[0]);
    if (!found.has(row)) found.set(row, at.slice(1).map(Number));
  }
  return found;
}

/** Where the finger goes: over the middle of the rows. The page may be smaller than the screen, so the whole way has to be on the list. */
export function finger(n, xml, height) {
  const boxes = [...rowsOnScreen(xml).values()];
  if (boxes.length === 0) throw new Error(`swipe ${n + 1}: no row of the list is on the screen`);
  const top = Math.min(...boxes.map((box) => box[1]));
  const bottom = Math.max(...boxes.map((box) => box[3]));
  const [start, end] = swipe(n).map((part) => Math.round(height * part));
  if (Math.min(start, end) < top || Math.max(start, end) > bottom)
    throw new Error(
      `swipe ${n + 1}: the finger would go from ${start} to ${end}, but the list is from ${top} to ${bottom}`,
    );
  const x = (Math.min(...boxes.map((box) => box[0])) + Math.max(...boxes.map((box) => box[2]))) >> 1;
  return { x, start, end };
}

/**
 * How far the list is scrolled, in px from an origin that never changes, by what `screenOf` gives. All rows have the same height. The first and
 * the last row on the screen may be cut off, so two rows between them count.
 */
export function position(xml) {
  const all = [...rowsOnScreen(xml)].map(([row, box]) => [row, box[1]]).toSorted(([a], [b]) => a - b);
  const rows = all.slice(1, -1);
  if (rows.length < 2) throw new Error(`${all.length} rows of the list are on the screen: its position is not known`);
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
  if (new Set(swipes.map(({ dump }) => processOf(dump))).size !== 1)
    throw new Error('the app was started again during the swipes');
  for (const [n, one] of swipes.entries()) coasted(n, one);
  const flings = swipes.map(({ lift, read, dump }) => fling(vsyncs(dump), lift, read));
  const frames = flings.slice(WARM_UP).flat();
  const steps = frames.map(([, elapsed]) => elapsed).toSorted((a, b) => a - b);
  const usual = steps[steps.length >> 1];
  if (Math.abs(usual - FRAME_S) > 0.002)
    throw new Error(`the usual step is ${(usual * 1000).toFixed(1)} ms: the display must run at 60 Hz`);
  return frames;
}

/** The lift in ns, from what the fling tool prints. */
export function liftOf(said) {
  const [, lift] = /^LIFT (\d+) late \d+ ms, \d+ moves\s*$/.exec(said) ?? [];
  if (!lift) throw new Error(`the fling tool did not say when the finger left: ${said.trim()}`);
  return Number(lift);
}

const uptime = (text) => Number(text.trim().split(/\s+/)[0]) * 1e9;

/** The pause is between two reads: they are at least 300 ms apart. */
const READ = `sleep 0.3; CLASSPATH=${TOOL}:/system/framework/uiautomator.jar app_process / Screen /data/local/tmp/scroll.xml 2>&1 || true`;
const places = (xml) => JSON.stringify([...rowsOnScreen(xml)].toSorted(([a], [b]) => a - b));

/**
 * What is on the screen, in the format of `uiautomator dump`. That command waits for a second without a change, and this page never has one: a
 * price changes every second and its colour ends 600 ms later. Screen.java of the device tools reads the same without the wait. So this waits
 * until two reads at least 300 ms apart, each by a process of its own, have the same rows at the same positions; prices and colours may differ. When this
 * returns, the last reader has disconnected and ended. `clock` gives ms.
 */
export function screenOf(shell, clock = Date.now) {
  const end = clock() + READ_LIMIT_MS;
  let before;
  let why = '';
  do {
    const said = shell(READ);
    const xml = said.slice(Math.max(0, said.indexOf('<?xml')));
    const now = xml.includes('</hierarchy>') ? places(xml) : undefined;
    if (now === undefined) why = `Screen.java gave no tree: ${said.trim().slice(0, 300) || 'nothing'}`;
    else if (now === '[]') why = 'no row of the list is in the tree';
    else if (now === before) return xml;
    else why = 'no two reads in a row had the same rows at the same positions';
    before = now;
  } while (clock() < end);
  throw new Error(`screen reader: ${why}, within ${READ_LIMIT_MS / 1000} s`);
}

/** All swipes of an open page. `shell` runs one command on the device, `sleep` waits for ms. */
export async function observe(shell, sleep, height) {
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
  const look = () => screenOf(shell);
  const swipes = [];
  await standstill(0);
  let xml = look();
  let from = position(xml);
  for (let n = 0; n < SWIPES; n++) {
    // An open accessibility connection makes Android do more work. The reader has ended; this lets the app hear of it before the swipe.
    await sleep(AFTER_READ_MS);
    const { x, start, end } = finger(n, xml, height);
    const said = shell(`CLASSPATH=${TOOL} app_process / Fling ${x} ${start} ${end}`);
    const lift = liftOf(said);
    // Long enough to have the first frame after the measured time even when some are missing.
    await sleep(800);
    const { now, dump } = read();
    // At rest again, and outside the measured time: reading the position takes two processes on the device.
    await standstill(n + 1);
    xml = look();
    const to = position(xml);
    swipes.push({ lift, said, read: now, dump, from, to, height });
    from = to;
  }
  return swipes;
}

/** Installs the APK, opens the page in a new process and gives { adb, shell, sleep, height }. */
export async function open(serial, apk, jar) {
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  adb('push', jar, TOOL);
  adb('install', '-r', apk);
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
  shell(`am force-stop ${APP}`);
  shell(`am start -W -n ${APP}/${CODE}.CatalogActivity --es open react/coin-list`);
  await sleep(4000);
  if (rowsOnScreen(screenOf(shell)).size < 4)
    throw new Error('the coins are not on the screen: is react/coin-list in this app?');
  const [height] = /\d+x(\d+)\s*$/.exec(shell('wm size').trim()).slice(1).map(Number);
  return { adb, shell, sleep, height };
}

async function main([serial, apk, out, jar]) {
  const { shell, sleep, height } = await open(serial, apk, jar);
  const swipes = await observe(shell, sleep, height);
  writeFileSync(out.replace(/\.json$/, '.raw.json'), JSON.stringify(swipes));
  const pid = shell(`pidof ${APP} || true`).trim();
  shell(`am force-stop ${APP}`);
  if (pid === '') throw new Error('the app has gone');
  writeFileSync(out, JSON.stringify(result(swipes)));
}

const result = (swipes) => ({
  frames: rows(swipes),
  work: process.env.WORK_TIMES === 'none' ? null : workTimes(swipes),
});

function replay(files) {
  for (const file of files) {
    let verdict;
    try {
      const { frames, work } = result(JSON.parse(readFileSync(file, 'utf8')));
      verdict = `valid, ${frames.length} frames, ${JSON.stringify(work)}`;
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
    await loadCoins();
    if (first === 'replay') replay(rest);
    else await main([first, ...rest]);
  } catch (error) {
    console.error(error instanceof Invalid ? `INVALID: ${error.message}` : error);
    process.exitCode = error instanceof Invalid ? 3 : 1;
  }
}
