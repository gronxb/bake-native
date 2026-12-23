// The real BottomSheet of React and Octane, taller than the window, from an offset, smaller card (#726).
// This branch lowers minSdk to 28, for the run only.
//
//   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack,brownfield-embed --abis <abi>
//   adb -s <serial> install -r <the printed APK>
//   node probes/726-sheet/run.ts <serial> <output folder>
//
// About a minute. It changes the density for two cases and the navigation bar to three buttons, and puts both back.
// The last line is PASSED or FAILED. check.ts holds the expected values.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, type Picture, type Place } from './check.ts';

const [serial, out] = process.argv.slice(2);
if (!serial || !out) throw new Error('usage: node probes/726-sheet/run.ts <serial> <output folder>');
const APP = 'com.bakenative.examples.brownfield';
const ACTIVITY = `${APP}/.TallSheet726Activity`;
const NAVIGATION = 'com.android.internal.systemui.navbar';
const BUNDLES = { react: 'react/screen-stack', octane: 'octane/brownfield-embed' };
mkdirSync(out, { recursive: true });
const result = join(out, 'result.txt');
writeFileSync(result, '');

const adb = (...args: string[]): Buffer =>
  execFileSync('adb', ['-s', serial, ...args], { maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const shell = (...args: string[]): string => {
  try {
    return adb('shell', ...args).toString();
  } catch (error) {
    return String((error as { stdout?: Buffer }).stdout ?? '');
  }
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const say = (line: string) => {
  console.log(line);
  appendFileSync(result, `${line}\n`);
};

function capture(): Picture {
  const raw = adb('exec-out', 'screencap');
  const width = raw.readUInt32LE(0);
  const height = raw.readUInt32LE(4);
  const start = raw.length - width * height * 4;
  if (start < 12 || start > 16) throw new Error(`a screenshot of ${raw.length} bytes for ${width} x ${height}`);
  return {
    width,
    height,
    pixel: (x, y) => {
      const at = start + (y * width + x) * 4;
      return [raw[at], raw[at + 1], raw[at + 2]];
    },
  };
}

function readPlace(): Place | undefined {
  const line = shell('dumpsys', 'activity', ACTIVITY).match(/PLACE\|([\d|]+)/);
  if (!line) return undefined;
  const [dpi, statusBar, navigationBar, x, y, width, height] = line[1].split('|').map(Number);
  return { density: dpi / 160, statusBar, navigationBar, card: { x, y, width, height } };
}

async function run(id: string, bundle: string, show: string): Promise<boolean> {
  shell('am', 'force-stop', APP);
  adb('logcat', '-c');
  shell('am', 'start', '-W', '-n', ACTIVITY, '--es', 'bundle', bundle, '--es', 'show', show);
  // The page opens the sheet after one second. Then nothing moves any more.
  let checks: ReturnType<typeof check> = [];
  for (let i = 0; i < 12; i++) {
    await sleep(i === 0 ? 2500 : 1000);
    const place = readPlace();
    if (!place) continue;
    checks = check(capture(), place, show === 'open');
    if (checks.every(({ ok }) => ok)) break;
  }
  writeFileSync(join(out, `${id}.png`), adb('exec-out', 'screencap', '-p'));
  const log = adb('logcat', '-d').toString();
  writeFileSync(join(out, `${id}.log`), log);
  const crash = log.includes('FATAL EXCEPTION') || !shell('pidof', APP).trim();
  const good = !crash && checks.length > 0 && checks.every(({ ok }) => ok);
  say(
    `RESULT ${id}: ${good ? 'ok' : 'FAILED'}${crash ? ': the app crashed' : checks.length ? '' : ': the activity is not there'}`,
  );
  for (const { name, want, got, ok } of checks) say(`  ${ok ? 'ok    ' : 'FAILED'} ${name}: want ${want}; got ${got}`);
  return good;
}

say(`API ${shell('getprop', 'ro.build.version.sdk').trim()}, ${shell('getprop', 'ro.product.model').trim()}`);
const gestures = shell('cmd', 'overlay', 'list').includes(`[ ] ${NAVIGATION}.threebutton`);
const density = shell('wm', 'density').match(/Override density: (\d+)/)?.[1];
const results: boolean[] = [];
try {
  // The handle of the gesture navigation picks its own color, so the three buttons are needed.
  if (gestures) shell('cmd', 'overlay', 'enable-exclusive', '--category', `${NAVIGATION}.threebutton`);
  await sleep(gestures ? 3000 : 0);
  for (const [name, bundle] of Object.entries(BUNDLES)) {
    results.push(await run(`${name}-1-closed`, bundle, 'closed'));
    results.push(await run(`${name}-2-tall`, bundle, 'open'));
  }
  // 720 dp wide, so the 40rem (640 dp) maximum shows.
  const size = Number(shell('wm', 'size').match(/(\d+)x\d+\s*$/)?.[1]);
  shell('wm', 'density', String(Math.floor((size * 160) / 720)));
  await sleep(4000);
  for (const [name, bundle] of Object.entries(BUNDLES)) results.push(await run(`${name}-3-wide`, bundle, 'open'));
} finally {
  shell('wm', 'density', density ?? 'reset');
  if (gestures) shell('cmd', 'overlay', 'enable-exclusive', '--category', `${NAVIGATION}.gestural`);
}
const passed = results.filter(Boolean).length;
say(`${passed === 6 ? 'PASSED' : 'FAILED'}: ${passed} of 6 cases ok`);
process.exitCode = passed === 6 ? 0 : 1;
