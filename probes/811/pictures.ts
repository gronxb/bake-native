// The bar icons over a white page, a modal and sheets (#811): one picture and one line per case.
// This branch lowers minSdk to 28, for the run only.
//
//   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack --abis <abi of the device>
//   adb -s <serial> install -r <the printed APK>
//   node probes/811/pictures.ts <serial> <output folder>
//
// The last line is PASSED, FAILED, or NO BARS when the device draws no system bars (exit code 2).
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [serial, out] = process.argv.slice(2);
if (!serial || !out) throw new Error('usage: node probes/811/pictures.ts <serial> <output folder>');
const APP = 'com.bakenative.examples.brownfield';
const ACTIVITY = `${APP}/.BarIcons811Activity`;
const BUTTONS = 'com.android.internal.systemui.navbar.threebutton';
interface Case {
  name: string;
  show: string;
  icons: string;
  black?: boolean;
}
const CASES: Case[] = [
  { name: 'page', show: '', icons: 'dark' },
  { name: 'modal', show: 'modal', icons: 'dark' },
  { name: 'sheet', show: 'sheet', icons: 'dark' },
  // Android draws white icons itself while a window that is not full screen dims the page.
  { name: 'sheet-with-own-window', show: 'window', icons: 'white' },
  // As tall as the root, the window is full screen and Android obeys what it asks for.
  { name: 'tall-sheet-with-own-window', show: 'tall', icons: 'white' },
  { name: 'black-page', show: '', icons: 'white', black: true },
  { name: 'black-modal', show: 'modal', icons: 'white', black: true },
];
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

interface Picture {
  width: number;
  height: number;
  pixel: (x: number, y: number) => [number, number, number];
}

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

/** The share of the screen in the colour of an open modal or sheet. */
function pink({ width, height, pixel }: Picture): number {
  let hits = 0;
  for (let y = 0; y < height; y += 4)
    for (let x = 0; x < width; x += 4) {
      const [r, g, b] = pixel(x, y);
      if (Math.abs(r - 0xe1) <= 12 && Math.abs(g - 0x1d) <= 12 && Math.abs(b - 0x8f) <= 12) hits++;
    }
  return hits / ((width * height) / 16);
}

/** The icons in the rows from `top` to `bottom`, against the most common brightness there. */
function icons({ width, pixel }: Picture, top: number, bottom: number): { icons: string; text: string } {
  const counts = new Array<number>(256).fill(0);
  for (let y = top; y < bottom; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      counts[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
    }
  const total = width * (bottom - top);
  const ground = counts.indexOf(Math.max(...counts));
  const share = (from: number, to: number) => counts.slice(Math.max(0, from), Math.max(0, to)).reduce((a, b) => a + b, 0) / total;
  const dark = share(0, ground - 50);
  const white = share(ground + 51, 256);
  const found = Math.max(dark, white) < 0.001 ? 'none' : dark > white ? 'dark' : 'white';
  const percent = (value: number) => `${(value * 100).toFixed(1)} %`;
  return { icons: found, text: `${found} (ground ${ground}, darker ${percent(dark)}, brighter ${percent(white)})` };
}

async function run(index: number, { name, show, icons: wanted, black = false }: Case): Promise<boolean | 'no bars'> {
  const id = `${String(index + 1).padStart(2, '0')}-${name}`;
  shell('am', 'force-stop', APP);
  adb('logcat', '-c');
  const extras = ['--ez', 'black', String(black), ...(show ? ['--es', 'show', show] : [])];
  shell('am', 'start', '-W', '-n', ACTIVITY, ...extras);
  let picture = capture();
  for (let i = 0; show && i < 20 && pink(picture) < 0.005; i++) {
    await sleep(500);
    picture = capture();
  }
  // A window may still be moving in, and the bars fade from one colour to the other.
  await sleep(2000);
  picture = capture();
  writeFileSync(join(out, `${id}.png`), adb('exec-out', 'screencap', '-p'));
  const log = adb('logcat', '-d').toString();
  writeFileSync(join(out, `${id}.log`), log);
  const crash = log.includes('FATAL EXCEPTION') || !shell('pidof', APP).trim();
  const bars = shell('dumpsys', 'activity', ACTIVITY).match(/BARS\|(\d+)\|(\d+)/);
  const [top, bottom] = bars ? bars.slice(1).map(Number) : [0, 0];
  if (crash || !bars) {
    say(`RESULT ${id}: FAILED: ${crash ? 'the app crashed' : 'the activity is not there'}`);
    return false;
  }
  if (!top || !bottom) {
    say(`RESULT ${id}: the bars are ${top} and ${bottom} px high`);
    return 'no bars';
  }
  const status = icons(picture, 0, top);
  const navigation = icons(picture, picture.height - bottom, picture.height);
  if (index === 0 && status.icons === 'none' && navigation.icons === 'none') {
    say(`RESULT ${id}: nothing is drawn in the bars`);
    return 'no bars';
  }
  const opened = !show || pink(picture) >= 0.005;
  const good = opened && status.icons === wanted && navigation.icons === wanted;
  const line = `want ${wanted}; status bar ${status.text}; navigation bar ${navigation.text}`;
  say(`RESULT ${id}: ${good ? 'ok' : 'FAILED'}: ${opened ? '' : `the ${show} did not open; `}${line}`);
  return good;
}

say(`API ${shell('getprop', 'ro.build.version.sdk').trim()}, ${shell('getprop', 'ro.product.model').trim()}`);
// The handle of the gesture navigation picks its own colour, so the three buttons are needed.
const gestures = shell('cmd', 'overlay', 'list').includes(`[ ] ${BUTTONS}`);
if (gestures) {
  shell('cmd', 'overlay', 'enable-exclusive', '--category', BUTTONS);
  await sleep(3000);
}
let passed = 0;
let noBars = false;
try {
  for (const [index, test] of CASES.entries()) {
    const good = await run(index, test);
    if (good === 'no bars') {
      noBars = true;
      break;
    }
    if (good) passed++;
  }
} finally {
  if (gestures)
    shell('cmd', 'overlay', 'enable-exclusive', '--category', 'com.android.internal.systemui.navbar.gestural');
}
if (noBars) say('NO BARS: this device cannot show the icons, use an emulator');
else say(`${passed === CASES.length ? 'PASSED' : 'FAILED'}: ${passed} of ${CASES.length} cases ok`);
process.exitCode = noBars ? 2 : passed === CASES.length ? 0 : 1;
