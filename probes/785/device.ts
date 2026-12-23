// Is a Compose view visible in a page that loads before it is attached, in a list, a modal and a
// sheet (#785)? One line per case, a screenshot for each. This branch lowers minSdk to 28, for the
// run only.
//
//   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack --abis <abi of the device>
//   adb -s <serial> install -r <the printed APK>
//   node probes/785/device.ts <serial> <output folder>
//
// Every case runs, also after a failure or a crash. The last line is PASSED or FAILED.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [serial, out] = process.argv.slice(2);
if (!serial || !out) throw new Error('usage: node probes/785/device.ts <serial> <output folder>');
const APP = 'com.bakenative.examples.brownfield';
const ACTIVITY = `${APP}/.Compose785Activity`;
const EXPECTED_CASES = 12;
mkdirSync(out, { recursive: true });
const result = join(out, 'result.txt');
writeFileSync(result, '');

const adb = (...args: string[]): Buffer =>
  execFileSync('adb', ['-s', serial, ...args], { maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const shell = (...args: string[]): string => {
  try {
    return adb('shell', ...args).toString();
  } catch (error) {
    // `pidof` fails when the app is gone, and `uiautomator` when the screen does not rest.
    return String((error as { stdout?: Buffer }).stdout ?? '');
  }
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const say = (line: string) => {
  console.log(line);
  appendFileSync(result, `${line}\n`);
};

interface Card {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  whole: boolean;
}

const cards = (): Card[] =>
  [
    ...shell('dumpsys', 'activity', ACTIVITY).matchAll(/CARD\|([^|]*)\|(-?\d+)\|(-?\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)/g),
  ].map(([, label, ...rest]) => {
    const [x, y, width, height, seenWidth, seenHeight] = rest.map(Number);
    return { label, x, y, width, height, whole: height > 0 && seenWidth === width && seenHeight === height };
  });

async function until<T>(what: string, find: () => T | undefined): Promise<T> {
  for (let i = 0; i < 20; i++) {
    const found = find();
    if (found !== undefined) return found;
    await sleep(500);
  }
  throw new Error(`${what} did not come`);
}

const wholeCard = (label: string) =>
  until(`the whole card "${label}"`, () => cards().find((card) => card.label === label && card.whole));

/** The share of the card's pixels that have the colour only Compose draws. */
function pink(card: Card): number {
  const raw = adb('exec-out', 'screencap');
  const width = raw.readUInt32LE(0);
  const height = raw.readUInt32LE(4);
  const start = raw.length - width * height * 4;
  if (start < 12 || start > 16) throw new Error(`a screenshot of ${raw.length} bytes for ${width} x ${height}`);
  let hits = 0;
  for (let y = card.y; y < card.y + card.height; y++) {
    for (let x = card.x; x < card.x + card.width; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const at = start + (y * width + x) * 4;
      const near = (offset: number, want: number) => Math.abs(raw[at + offset] - want) <= 12;
      if (near(0, 0xe1) && near(1, 0x1d) && near(2, 0x8f)) hits++;
    }
  }
  return hits / (card.width * card.height);
}

const pid = () => shell('pidof', APP).trim();
let started = '';

async function start(...extra: string[]) {
  shell('am', 'force-stop', APP);
  adb('logcat', '-c');
  shell('am', 'start', '-W', '-n', ACTIVITY, ...extra);
  started = pid();
  if (!started) throw new Error('the app is not running after the start');
}

/** Taps the button with this text. */
async function tap(text: string) {
  const [left, top, right, bottom] = await until(`the button "${text}"`, () => {
    shell('rm', '-f', '/sdcard/785.xml');
    shell('uiautomator', 'dump', '/sdcard/785.xml');
    const node = shell('cat', '/sdcard/785.xml')
      .split('>')
      .find((line) => line.includes(`"${text}"`));
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    return bounds ? bounds.slice(1).map(Number) : undefined;
  });
  shell('input', 'tap', String((left + right) >> 1), String((top + bottom) >> 1));
  await sleep(1000);
}

let cases = 0;
let failed = 0;

/** One case and its one line. `find` brings the card on the screen. */
async function check(name: string, find: () => Promise<Card>) {
  cases++;
  const id = `${String(cases).padStart(2, '0')}-${name}`;
  let line: string;
  let good = false;
  try {
    let card = await find();
    let share = pink(card);
    // A window may still be moving in.
    for (let i = 0; i < 6 && share < 0.6; i++) {
      await sleep(500);
      card = await wholeCard(card.label);
      share = pink(card);
    }
    good = share >= 0.6;
    line = `card "${card.label}" ${card.width} x ${card.height}, ${Math.round(share * 100)} % drawn by Compose`;
  } catch (error) {
    line = (error as Error).message.split('\n')[0];
  }
  const crash = adb('logcat', '-d').toString();
  writeFileSync(join(out, `${id}.log`), crash);
  if (/FATAL EXCEPTION/.test(crash) || pid() !== started) {
    good = false;
    const cause = crash.match(/AndroidRuntime: (?!FATAL|Process|\s*at )(.*)/)?.[1] ?? 'the process ended';
    line = `crash: ${cause.trim()}`;
  }
  writeFileSync(join(out, `${id}.png`), adb('exec-out', 'screencap', '-p'));
  if (!good) failed++;
  say(`RESULT ${id}: ${good ? 'ok' : 'FAILED'}: ${line}`);
}

/** The next cases need a fresh app, also when the last one crashed. */
async function fresh(...extra: string[]) {
  try {
    await start(...extra);
  } catch (error) {
    say(`SETUP: ${(error as Error).message.split('\n')[0]}`);
  }
}

// The list's own box, from its first rows: the page makes it 192 high with rows of 48. A row that
// sticks out of the list still says that it is whole, so the box decides.
let list = { top: 0, bottom: 0 };
const shownRows = () => cards().filter((card) => card.label.startsWith('row '));
const rows = () =>
  shownRows()
    .filter((card) => card.whole && card.y >= list.top && card.y + card.height <= list.bottom)
    .sort((a, b) => a.y - b.y);
const places = () =>
  shownRows()
    .sort((a, b) => a.y - b.y)
    .map((card) => `${card.label.slice(4)}@${card.y}`)
    .join(' ');

/** Where the rows are when they no longer move. */
async function rest(): Promise<string> {
  let last = places();
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    const now = places();
    if (now === last) return now;
    last = now;
  }
  throw new Error('the list does not come to rest');
}

/** One swipe that starts and ends inside the list. Says whether the list moved. */
async function swipeRows(direction: 'on' | 'back'): Promise<boolean> {
  const before = await rest();
  const shown = rows();
  if (shown.length < 2) throw new Error(`${shown.length} whole rows are in the list: ${before}`);
  const middle = (card: Card) => String(card.y + (card.height >> 1));
  const x = String(shown[0].x + (shown[0].width >> 1));
  const [top, bottom] = [middle(shown[0]), middle(shown[shown.length - 1])];
  const [start, end] = direction === 'on' ? [bottom, top] : [top, bottom];
  shell('input', 'swipe', x, start, x, end, '250');
  await sleep(400);
  const after = await rest();
  say(`  swipe ${direction} ${start} -> ${end}: ${before} | ${after}`);
  return after !== before;
}

say(`API ${shell('getprop', 'ro.build.version.sdk').trim()}, ${shell('getprop', 'ro.product.model').trim()}`);

await fresh('--ez', 'early', 'true');
await check('page-loaded-before-attach', async () => {
  const card = await wholeCard('page');
  const before = adb('logcat', '-d', '-s', 'Compose785')
    .toString()
    .match(/views before the attach: (\d+)/)?.[1];
  if (!before || before === '0') throw new Error(`not tested: ${before ?? 'no'} Compose views before the attach`);
  return card;
});

// Nothing else on the screen changes when the view is shown.
await fresh('--ez', 'early', 'true', '--ez', 'hidden', 'true');
await check('hidden-root-shown-by-the-host', async () => {
  await sleep(3000);
  if (cards().length > 0) throw new Error('not tested: a card was shown before the host showed the root');
  const card = await wholeCard('page');
  const ready = adb('logcat', '-d', '-s', 'Compose785')
    .toString()
    .match(/hidden views in the window: (\d+)/)?.[1];
  if (!ready || ready === '0') throw new Error(`not tested: ${ready ?? 'no'} hidden Compose views had a size`);
  return card;
});

await fresh('--ez', 'late', 'true');
await check('hidden-view-shown-by-the-page', async () => {
  await wholeCard('page');
  if (cards().some((card) => card.label === 'late')) throw new Error('not tested: the late card was shown at once');
  return wholeCard('late');
});

await fresh();
await check('list-first-rows', async () => {
  const card = await wholeCard('row 0');
  list = { top: card.y, bottom: card.y + 4 * card.height };
  if (rows().length !== 4) throw new Error(`${rows().length} whole rows are in the list, not 4: ${places()}`);
  return card;
});
await check('list-scrolled-on', async () => {
  for (let i = 0; i < 6; i++) if (!(await swipeRows('on'))) throw new Error(`swipe ${i + 1} did not move the list`);
  if (cards().some((card) => card.label === 'row 0')) throw new Error('row 0 is still in the window');
  return until('a whole row', () => rows()[0]);
});
await check('list-row-back', async () => {
  let swipes = 1;
  while (await swipeRows('back')) if (++swipes > 60) throw new Error('the list moves on after 60 swipes');
  if (swipes === 1) throw new Error('the first swipe did not move the list');
  const card = rows().find((row) => row.label === 'row 0');
  if (!card || card.y !== list.top) throw new Error(`row 0 is not at the top of the list: ${places()}`);
  return card;
});

for (const name of ['modal', 'sheet', 'window']) {
  await fresh();
  const label = name === 'window' ? 'sheet-with-own-window' : name;
  await check(`${label}-opened`, async () => {
    await tap(`Show ${name}`);
    return wholeCard(name);
  });
  await check(`${label}-opened-again`, async () => {
    await tap(`Hide ${name}`);
    await until(`the end of the ${name}`, () => (cards().some((card) => card.label === name) ? undefined : true));
    await tap(`Show ${name}`);
    return wholeCard(name);
  });
}

const passed = failed === 0 && cases === EXPECTED_CASES;
say(`${passed ? 'PASSED' : 'FAILED'}: ${cases - failed} of ${EXPECTED_CASES} cases ok`);
process.exitCode = passed ? 0 : 1;
