// frames.mjs <serial> <apk> <out.json>: one observation for scroll.sh. Writes [timestamp s, elapsed s, target interval s] for each
// frame, the input of the shared kit's scroll-adapter.mjs. `elapsed` is the time since the frame before in the same fling.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const APP = 'com.bakenative.examples.brownfield';
const WINDOW_NS = 500e6;
const FRAME_S = 1 / 60;

/** The vsync times in ns of a `dumpsys gfxinfo <app> framestats`, oldest first. Windows other than the list draw nothing here. */
export function vsyncs(dump) {
  const times = new Set();
  let column = -1;
  for (const line of dump.split(/\r?\n/)) {
    const cells = line.split(',');
    if (cells[0] === 'Flags') column = cells.indexOf('IntendedVsync');
    // Flags other than 0 mark a frame whose times say nothing, like the first one of a window.
    else if (column > 0 && cells.length > column && cells[0] === '0') times.add(Number(cells[column]));
  }
  return [...times].sort((a, b) => a - b);
}

/** The frames of one fling, from the finger's lift on. */
export function fling(times, liftNs) {
  const all = times.filter((t) => t >= liftNs && t < liftNs + WINDOW_NS);
  if (all.length < 10)
    throw new Error(`only ${all.length} frames in a fling: the list did not scroll, or the clocks differ`);
  return all.slice(1).map((t, i) => [t / 1e9, (t - all[i]) / 1e9, FRAME_S]);
}

/** Before a campaign: three flings, and a stop if none of them draws frames after the finger's lift. About 15 s with the install. */
async function check(adb, sleep, x, height) {
  if (!/mWakefulness=Awake/.test(adb('shell', 'dumpsys', 'power'))) throw new Error('CHECK: the screen is off');
  if (!/topResumedActivity=.*\.ExampleActivity/.test(adb('shell', 'dumpsys', 'activity', 'activities')))
    throw new Error('CHECK: the list is not in front');
  const seen = [];
  for (let n = 0; n < 3; n++) {
    const lift = adb('shell', `input swipe ${x} ${Math.round(height * 0.75)} ${x} ${Math.round(height * 0.45)} 60; cat /proc/uptime`);
    await sleep(700);
    const at = Number(lift.trim().split(/\s+/)[0]) * 1e9;
    const times = vsyncs(adb('shell', 'dumpsys', 'gfxinfo', APP, 'framestats'));
    const drag = times.filter((t) => t < at && t >= at - 200e6).length;
    seen.push(times.filter((t) => t >= at && t < at + WINDOW_NS).length);
    console.log(`CHECK fling ${n}: ${drag} frames in the 200 ms before the lift, ${seen[n]} in the 500 ms after it`);
    await sleep(900);
  }
  if (seen.every((count) => count < 10)) throw new Error('CHECK: no fling draws frames after the lift');
}

async function main([serial, apk, out]) {
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  adb('install', '-r', apk);
  if (!adb('shell', 'cmd', 'package', 'compile', '-m', 'speed', '-f', APP).includes('Success'))
    throw new Error('not compiled');
  adb('shell', 'am', 'force-stop', APP);
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/.CatalogActivity`, '--es', 'open', 'react/coin-list');
  await sleep(4000);
  const [width, height] = /(\d+)x(\d+)\s*$/
    .exec(adb('shell', 'wm', 'size').trim())
    .slice(1)
    .map(Number);
  const x = width >> 1;
  if (out === '--check') return check(adb, sleep, x, height);
  const frames = [];
  for (let n = 0; n < 12; n++) {
    const [from, to] = n % 4 === 3 ? [0.35, 0.65] : [0.75, 0.45];
    // The time since boot right after the finger has left the screen: the clock of the frames, as an emulator never sleeps.
    const lift = adb(
      'shell',
      `input swipe ${x} ${Math.round(height * from)} ${x} ${Math.round(height * to)} 60; cat /proc/uptime`,
    );
    await sleep(700);
    const dump = adb('shell', 'dumpsys', 'gfxinfo', APP, 'framestats');
    if (n >= 4) {
      const liftNs = Number(lift.trim().split(/\s+/)[0]) * 1e9;
      const times = vsyncs(dump);
      const inWindow = times.filter((t) => t >= liftNs && t < liftNs + WINDOW_NS).length;
      if (inWindow < 10) {
        const file = `${out}.fling-${n}.framestats.txt`;
        writeFileSync(file, dump);
        const uptime = adb('shell', 'cat', '/proc/uptime').trim();
        console.error(
          `BAD FLING ${n} of 0..11 (measured from 4), apk ${apk}, observation ${out}: ${inWindow} frames in the window; ` +
            `lift ${lift.trim()} s, uptime now ${uptime} s, vsyncs ${times.length} from ${times[0] / 1e9} to ${times.at(-1) / 1e9} s; saved ${file}`,
        );
        // Only after a bad fling, just before the run stops: where the list stands.
        try {
          writeFileSync(`${out}.fling-${n}.png`, execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
          adb('shell', 'uiautomator', 'dump', '/sdcard/fling.xml');
          writeFileSync(`${out}.fling-${n}.xml`, adb('shell', 'cat', '/sdcard/fling.xml'));
        } catch (error) {
          console.error(`the state of the list was not read: ${error.message}`);
        }
      }
      frames.push(...fling(times, liftNs));
    }
    await sleep(900);
  }
  const steps = frames.map((frame) => frame[1]).sort((a, b) => a - b);
  const usual = steps[steps.length >> 1];
  if (Math.abs(usual - FRAME_S) > 0.002)
    throw new Error(`the usual step is ${(usual * 1000).toFixed(1)} ms: the display must run at 60 Hz`);
  if (adb('shell', 'pidof', APP).trim() === '') throw new Error('the app has gone');
  adb('shell', 'am', 'force-stop', APP);
  writeFileSync(out, JSON.stringify(frames));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
