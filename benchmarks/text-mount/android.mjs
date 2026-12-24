// For run.py: one observation of the text pages in the example app. It installs the APK and starts a new process for each page.
//   android.mjs mount|update|scroll <serial> <text.apk> <fling.jar> <page>...
// mount prints "<page> views=<n> firstCommitMs=<ms>", the host's own numbers for the first screen (build.sh adds the ms to its log line).
// update prints "<page> updateMs=<ms> frames=<n>": the CPU time of the main thread for one update of all texts of the page, the mean of its 60 updates.
// scroll prints "<page> mainCpuMs=<ms>": the CPU time of the main thread over the 8 measured swipes of ../gate/android/frames.mjs, each from
// before the finger goes down until 800 ms after it lifts. Work outside a frame, as binding a row, is in it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { APP, CODE, Invalid, observe, rows, TOOL, useCoins } from '../gate/android/frames.mjs';
import { stepText } from './page/boxes.ts';
import { nameOf, ROWS, UPDATE, updatedText } from './page/rows.ts';

const WARM_UP = 4; // of frames.mjs
const TRIES = 3; // a swipe that did not coast repeats the page, as in scroll.sh
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The host's line for the first screen, once: { views, ms }. Undefined while it is not there. */
export function firstCommit(log) {
  const found = [...log.matchAll(/firstCommit=\d+ views=(\d+) .* firstCommitMs=([\d.]+(?:E-?\d+)?)\s*$/gm)];
  if (found.length > 1) throw new Error(`${found.length} first screens in the log, not one`);
  return found[0] && { views: Number(found[0][1]), ms: Number(found[0][2]) };
}

/** The main thread's CPU time in ms. */
export function mainCpu(shell, pid) {
  const [, ns] = /^(\d+) \d+ \d+\s*$/.exec(shell(`cat /proc/${pid}/task/${pid}/schedstat`)) ?? [];
  if (!ns) throw new Error('no CPU time of the main thread');
  return Number(ns) / 1e6;
}

/** What a page shows after its last update. */
export const lastText = (page) =>
  page === 'text-wrapped-update' ? updatedText(UPDATE.times, 0) : stepText(UPDATE.times);

/** The frames the app has drawn since the last reset. Fewer than updates: some of them were never painted. */
export function framesOf(gfxinfo) {
  const [, frames] = /^Total frames rendered: (\d+)\s*$/m.exec(gfxinfo) ?? [];
  if (!frames || Number(frames) < UPDATE.times) throw new Error(`${frames ?? 'no'} frames for ${UPDATE.times} updates`);
  return Number(frames);
}

/** ms for one update. The updates run between the first two times; after the second one the page has to rest for a second. */
export function perUpdate([before, after, rested], screen, page) {
  if (!screen.includes(`"${lastText(page)}"`)) throw new Error('the last text is not on the screen');
  const each = (after - before) / UPDATE.times;
  if (rested - after > each) throw new Error(`the page still worked after its updates: ${rested - after} ms`);
  return each;
}

/**
 * `shell` for `observe`, which also reads the main thread's CPU time: before each swipe, and with the frames that are read after it.
 * `spent` gets one number in ms for each swipe.
 */
export function counting(shell, pid, spent) {
  let before;
  const withTime = (command) => {
    const said = shell(`cat /proc/${pid}/task/${pid}/schedstat; ${command}`);
    const end = said.indexOf('\n');
    const [, ns] = /^(\d+) \d+ \d+\s*$/.exec(said.slice(0, end)) ?? [];
    if (!ns) throw new Error(`no CPU time of the main thread: ${said.slice(0, 200)}`);
    return [Number(ns), said.slice(end + 1)];
  };
  return (command) => {
    const swipe = command.includes('app_process / Fling');
    if (!swipe && (before === undefined || !command.includes('framestats'))) return shell(command);
    const [now, said] = withTime(command);
    if (!swipe) spent.push((now - before) / 1e6);
    before = swipe ? now : undefined;
    return said;
  };
}

async function main([action, serial, apk, jar, ...pages]) {
  if (!['mount', 'update', 'scroll'].includes(action) || !pages.length)
    throw new Error('mount|update|scroll <serial> <apk> <fling.jar> <page>...');
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const shell = (command) => adb('shell', command);
  adb('push', jar, TOOL);
  adb('install', '-r', apk);
  const path = /^package:(.+)$/m.exec(shell(`pm path ${APP}`))[1].trim();
  const wanted = createHash('sha256').update(readFileSync(apk)).digest('hex');
  if (!shell(`sha256sum ${path}`).startsWith(wanted)) throw new Error('another build is installed');
  if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');

  const open = async (page) => {
    shell(`am force-stop ${APP}`);
    adb('logcat', '-c');
    // The first screen of the build, not a frame that an earlier run saved.
    shell(
      `am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open octane/${page}`,
    );
    for (let waited = 0; waited < 20_000; waited += 200) {
      const found = firstCommit(adb('logcat', '-d'));
      if (found) return found;
      await sleep(200);
    }
    throw new Error(`${page}: no first screen in 20 s`);
  };
  const picture = (page) => {
    if (!process.env.GATE_PICTURE) return;
    writeFileSync(
      `${process.env.GATE_PICTURE}-${page}.png`,
      execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }),
    );
  };
  const height = Number(/\d+x(\d+)\s*$/.exec(shell('wm size').trim())[1]);

  for (const page of pages) {
    for (let n = 1; ; n++) {
      const { views, ms } = await open(page);
      if (action === 'update') {
        const pid = shell(`pidof ${APP}`).trim();
        await sleep(UPDATE.startMs / 2 - 500);
        shell(`dumpsys gfxinfo ${APP} reset`);
        await sleep(500);
        const times = [mainCpu(shell, pid)];
        // An update can take longer than its turn: twice the time, and a second more.
        await sleep(UPDATE.startMs / 2 + 2 * UPDATE.times * UPDATE.everyMs + 1000);
        times.push(mainCpu(shell, pid));
        await sleep(1000);
        times.push(mainCpu(shell, pid));
        const frames = framesOf(shell(`dumpsys gfxinfo ${APP}`));
        const screen = shell(
          // A failed dump also exits with 0. Without `rm` the screen of the run before would be read.
          'rm -f /data/local/tmp/text.xml; uiautomator dump /data/local/tmp/text.xml >/dev/null; cat /data/local/tmp/text.xml',
        );
        picture(page);
        console.log(`${page} updateMs=${perUpdate(times, screen, page)} frames=${frames}`);
        break;
      }
      await sleep(action === 'mount' ? 1000 : 4000);
      picture(page);
      if (action === 'mount') {
        console.log(`${page} views=${views} firstCommitMs=${ms}`);
        break;
      }
      useCoins(Array.from({ length: ROWS[page.split('-')[1]] }, (_, row) => ({ ticker: nameOf(row) })));
      const pid = shell(`pidof ${APP}`).trim();
      const spent = [];
      const swipes = await observe(counting(shell, pid, spent), sleep, height);
      if (spent.length !== swipes.length) throw new Error(`${spent.length} CPU times for ${swipes.length} swipes`);
      try {
        rows(swipes); // the same process, 60 Hz, and each swipe left the list coasting
      } catch (error) {
        if (!(error instanceof Invalid) || n === TRIES) throw error;
        console.log(`INVALID ${page}, try ${n}: ${error.message}`);
        continue;
      }
      console.log(`${page} mainCpuMs=${spent.slice(WARM_UP).reduce((a, b) => a + b, 0)}`);
      break;
    }
  }
  shell(`am force-stop ${APP}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
