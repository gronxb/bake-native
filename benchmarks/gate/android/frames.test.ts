import { expect, test } from 'vitest';
import {
  coasted,
  finger,
  liftOf,
  missingColumns,
  fling,
  isStill,
  observe,
  position,
  processOf,
  rows,
  rowsOnScreen,
  screenOf,
  useCoins,
  vsyncs,
  workTimes,
} from './frames.mjs';

const coins = Array.from({ length: 5000 }, (_, i) => ({ ticker: `Q${i}` }));
useCoins(coins);

const MS = 1e6;
const STEP = 1e9 / 60;
const HEADER = 'Flags,IntendedVsync,Vsync,Other,';
const frame = (ns: number, flags = 0) => `${flags},${Math.round(ns)},${Math.round(ns) + 5},9,`;
const ID = 'com.bakenative.examples.brownfield';
const view = (name: string, visibility: number, lines: string[]) =>
  [
    `\t${ID}/${ID}.${name}/android.view.ViewRootImpl@c45f090 (visibility=${visibility})`,
    `Window: ${ID}/${ID}.${name}`,
    HEADER,
    ...lines,
  ].join('\n');
/** As the device says it: the catalog's window is behind the page, in the same process. */
const gfxinfo = (lines: string[], pid = 6225) =>
  [
    `** Graphics info for pid ${pid} [${ID}] **`,
    '',
    'Profile data in ms:',
    '',
    view('CatalogActivity', 8, [frame(77)]),
    view('ExampleActivity', 0, lines),
    '',
    'View hierarchy:',
  ].join('\n');
const every = (from: number, to: number) =>
  Array.from({ length: Math.ceil((to - from) / STEP) }, (_, i) => from + i * STEP);

test('reads the vsync of every frame once, also of one with a flag', () => {
  const dump = gfxinfo([frame(32), frame(16), frame(16), frame(48, 1), '---PROFILEDATA---']).replaceAll('\n', '\r\n');
  expect(vsyncs(dump)).toEqual([16, 32, 48]);
  expect(vsyncs(gfxinfo(['Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,', '0,99,16000000,5,']))).toEqual([16e6]);
});

test('counts only the frames of the window with the list, and stops when another one is in front', () => {
  expect(vsyncs(gfxinfo([]))).toEqual([]);
  const catalog = `Profile data in ms:\n${view('CatalogActivity', 0, [frame(16)])}\n${view('ExampleActivity', 8, [frame(32)])}`;
  expect(() => vsyncs(catalog)).toThrow('ExampleActivity is on the screen');
  expect(() => vsyncs(`${gfxinfo([])}\n${view('PopupWindow:1', 0, [])}`)).toThrow('not only');
  expect(() => vsyncs('No process found')).toThrow('no window');
});

test('counts only one process of the app', () => {
  expect(processOf(gfxinfo([], 41))).toBe(41);
  expect(() => processOf(`${gfxinfo([], 41)}\n${gfxinfo([], 42)}`)).toThrow('2 processes');
  expect(() => processOf(gfxinfo([]).replaceAll(ID, 'com.other'))).toThrow('0 processes');
});

test('still is 300 ms without a frame', () => {
  expect(isStill([1000 * MS], 1299 * MS)).toBe(false);
  expect(isStill([1000 * MS], 1300 * MS)).toBe(true);
  expect(isStill([], 5000 * MS)).toBe(true);
  expect(() => isStill([9000 * MS], 1000 * MS)).toThrow('different clocks');
});

test('a missed frame is a longer step, wherever it is', () => {
  const lift = 100 * MS;
  const times = every(0, 1000 * MS);
  const longer = (list: number[]) =>
    fling(list, lift, 900 * MS)
      .map(([, elapsed]) => Math.round(elapsed! * 60))
      .filter((n) => n !== 1);
  expect(longer(times)).toEqual([]);
  expect(longer(times.filter((_, i) => i !== 20))).toEqual([2]);
  // Around the lift (6 frames missing), and around the end of the measured time (10 missing).
  expect(longer(times.filter((t) => t < 90 * MS || t > 190 * MS))).toEqual([7]);
  expect(longer(times.filter((t) => t < 550 * MS || t > 700 * MS))).toEqual([11]);
});

test('a build that draws nothing gets the whole gap, and no repeat', () => {
  const gaps = (times: number[]) => fling(times, 100 * MS, 900 * MS).map(([, elapsed]) => Math.round(elapsed! * 1000));
  expect(gaps([90 * MS])).toEqual([810]);
  expect(gaps([])).toEqual([800]);
  expect(gaps([90 * MS, 300 * MS])).toEqual([210, 600]);
  expect(() => fling([], 100 * MS, 500 * MS)).toThrow('before the measured time was over');
});

const ROW = 168;
/** Rows as the page shows them, scrolled by `at` px. */
const screen = (at: number, name = 'text') =>
  Array.from({ length: 12 }, (_, i) => Math.floor(at / ROW) + i)
    .map((n) => {
      const top = 500 + n * ROW - at;
      return `<node ${name}="${name === 'text' ? `Q${n}` : `V, Volta, Q${n}, $1.00, +2.00%`}" class="x" bounds="[40,${Math.max(500, top)}][900,${top + ROW}]" />`;
    })
    .join('');

test('the position comes from whole rows, whatever row is cut off at the edge', () => {
  for (const name of ['text', 'content-desc'])
    for (const at of [0, 100, 168, 7130, 90_001])
      expect(position(screen(at, name)) - position(screen(0, name))).toBe(at);
  expect(() => position('<node text="Other page" bounds="[0,0][1,1]" />')).toThrow('0 rows');
});

test('the finger stays on the list, also when the page is smaller than the screen', () => {
  // The rows are 860 px wide from 40, and reach from 500 to 2516.
  expect(finger(0, screen(0), 2400)).toEqual({ x: 470, start: 1800, end: 1080 });
  expect(() => finger(0, screen(0), 3600)).toThrow('from 2700 to 1620, but the list is from 500 to 2516');
  expect(() => finger(3, screen(0), 1200)).toThrow('from 420 to 780, but the list is from 500');
  expect(() => finger(0, '<node text="Other page" bounds="[0,0][1,1]" />', 2400)).toThrow('no row');
});

test('only the position says whether the list coasted', () => {
  const height = 2400;
  // The finger moves 720 px, and 1200 px more have to follow. Every fourth swipe goes back.
  expect(() => coasted(0, { from: 0, to: 1920, height })).not.toThrow();
  expect(() => coasted(3, { from: 5000, to: 3080, height })).not.toThrow();
  expect(() => coasted(0, { from: 0, to: 1919, height })).toThrow('swipe 1: the list did not coast: 1199 px');
  expect(() => coasted(0, { from: 5000, to: 3000, height })).toThrow('did not coast');
  expect(() => coasted(3, { from: 0, to: 9000, height })).toThrow('did not coast');
  expect(() => coasted(0, { from: 0, to: undefined, height } as never)).toThrow('was not saved');
});

/** A phone with a list: a swipe that comes while the list moves only stops it, as on the device. */
function phone({ momentum = 2500, prices = false, dead = -1, frozen = -1, restart = -1 } = {}) {
  let now = 50_000 * MS;
  let drawn: number[] = [];
  let until = 0;
  let count = 0;
  let at = 10_000;
  let blank = false;
  const run = (ms: number) => {
    const to = now + ms * MS;
    for (let t = Math.ceil(now / STEP) * STEP; t < to; t += STEP) if (prices || (t < until && !blank)) drawn.push(t);
    now = to;
  };
  const shell = (command: string) => {
    if (command.startsWith('CLASSPATH=/data/local/tmp/fling.jar app_process / Fling ')) {
      const moving = now < until;
      const [from, to] = command.split(' ').slice(-2).map(Number) as [number, number];
      until = now + 104 * MS;
      run(104);
      const lift = now;
      const stops = moving || count === dead;
      blank = count++ === frozen;
      until = stops ? 0 : now + momentum * MS;
      at += from - to + (stops ? 0 : Math.sign(from - to) * 3000);
      // The tool's process ends after it has said when the finger left.
      run(20);
      return `LIFT ${lift} late 0 ms, 12 moves\n`;
    }
    if (command.includes('uiautomator')) {
      run(2000);
      return `<hierarchy>${screen(at)}</hierarchy>`;
    }
    const before = now;
    run(40);
    drawn = drawn.slice(-120);
    return `${before / 1e9} 1.0\n${gfxinfo(
      drawn.map((t) => frame(t)),
      restart >= 0 && count > restart ? 2 : 1,
    )}\n`;
  };
  return { shell, sleep: async (ms: number) => run(ms) };
}

test('no swipe starts while the screen is read, nor within 500 ms after it', async () => {
  const { shell, sleep } = phone();
  const seen: string[] = [];
  await observe(
    (command: string) => (
      seen.push(command.includes('/ Fling ') ? 'fling' : command.includes('/ Screen ') ? 'read' : 'other'),
      shell(command)
    ),
    async (ms: number) => (seen.push(`sleep ${ms}`), sleep(ms)),
    2400,
  );
  const flings = seen.flatMap((what, i) => (what === 'fling' ? [i] : []));
  expect(flings.length).toBe(12);
  expect(
    flings.every((i) => seen[i - 1] === 'sleep 500' && seen[i - 2] === 'read' && seen[i + 1] === 'sleep 800'),
  ).toBe(true);
});

test('waits for the momentum of the swipe before, however long it takes', async () => {
  for (const momentum of [900, 2500, 6000]) {
    const { shell, sleep } = phone({ momentum });
    const frames = rows(await observe(shell, sleep, 2400));
    expect(frames.length).toBeGreaterThan(8 * 29);
    expect(frames.every(([, elapsed]) => Math.round(elapsed! * 60) === 1)).toBe(true);
  }
});

test('one swipe without momentum makes the whole observation invalid, also a warm-up one', async () => {
  for (const dead of [0, 7, 11]) {
    const { shell, sleep } = phone({ dead });
    const swipes = await observe(shell, sleep, 2400);
    expect(() => rows(swipes)).toThrow(`swipe ${dead + 1}: the list did not coast`);
  }
});

test('a list that coasts without a frame counts as a long gap of its build', async () => {
  const { shell, sleep } = phone({ frozen: 7 });
  const longest = Math.max(...rows(await observe(shell, sleep, 2400)).map(([, elapsed]) => elapsed!));
  expect(longest).toBeGreaterThan(0.8);
});

test('an app that starts again during the swipes ends the run', async () => {
  const { shell, sleep } = phone({ restart: 5 });
  const swipes = await observe(shell, sleep, 2400);
  expect(() => rows(swipes)).toThrow('started again');
});

test('a page that never stands still ends the run', async () => {
  const { shell, sleep } = phone({ prices: true });
  await expect(observe(shell, sleep, 2400)).rejects.toThrow('did not stand still within 10 s');
});

test('a gesture that the tool does not confirm ends the run', () => {
  expect(liftOf('LIFT 123456789 late 1 ms, 12 moves\n')).toBe(123456789);
  for (const said of ['', 'Error: event 3 refused', 'LIFT  late 0 ms, 12 moves'])
    expect(() => liftOf(said)).toThrow('did not say');
});

/** A read of the list as Screen.java gives it: the nodes of `uiautomator dump`, with a price and a colour that differ from read to read. */
const read = (at: number, price: string, rows = 6) =>
  `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${Array.from(
    { length: rows },
    (_, i) =>
      `<node index="${i}" text="" class="android.view.ViewGroup" bounds="[0,${i * 168 - at}][1080,${i * 168 - at + 168}]">` +
      `<node index="0" text="Q${i}" content-desc="" bounds="[180,${i * 168 - at + 30}][300,${i * 168 - at + 80}]" />` +
      `<node index="1" text="${price}" content-desc="" selected="${price.length % 2 === 0}" bounds="[800,${i * 168 - at + 30}][1040,${i * 168 - at + 80}]" />` +
      `</node>`,
  ).join('')}</hierarchy>\n`;
/** Gives these reads, then the last one again and again. Each takes 600 ms. */
const reader = (...reads: string[]) => {
  let n = 0;
  const shell = (command: string) => {
    expect(command).toMatch(/^sleep 0\.3; /);
    expect(command).toContain(
      'CLASSPATH=/data/local/tmp/fling.jar:/system/framework/uiautomator.jar app_process / Screen ',
    );
    return reads[Math.min(n++, reads.length - 1)]!;
  };
  return { shell, clock: () => n * 600, count: () => n };
};

test('two reads with the same rows at the same positions are a screen at rest, whatever the prices do', () => {
  const prices = reader(read(0, '$1.00'), read(0, '$1.013'));
  const xml = screenOf(prices.shell, prices.clock);
  expect(prices.count()).toBe(2);
  expect(position(xml)).toBe(position(read(0, '$9')));
  expect(rowsOnScreen(xml).size).toBe(6);
  const moving = reader(read(0, '$1'), read(40, '$1'), read(60, '$1'), read(60, '$2'));
  expect(position(screenOf(moving.shell, moving.clock))).toBe(position(read(60, '$1')));
  expect(moving.count()).toBe(4);
});

test('the same positions with a read in between that failed do not count', () => {
  const { shell, clock, count } = reader(read(0, '$1'), 'no active window', read(0, '$1'), read(0, '$1'));
  screenOf(shell, clock);
  expect(count()).toBe(4);
});

test('a list that keeps moving, an empty tree and a reader that fails each end with an error that names itself', () => {
  const moving = reader(...Array.from({ length: 40 }, (_, i) => read(i, '$1')));
  expect(() => screenOf(moving.shell, moving.clock)).toThrow('screen reader: no two reads in a row');
  expect(moving.count()).toBe(17);
  const empty = reader('<hierarchy rotation="0"></hierarchy>');
  expect(() => screenOf(empty.shell, empty.clock)).toThrow('screen reader: no row of the list is in the tree');
  const cut = reader(read(0, '$1').slice(0, 400));
  expect(() => screenOf(cut.shell, cut.clock)).toThrow('screen reader: Screen.java gave no tree');
  const failed = reader('java.lang.IllegalStateException: no active window within 5000 ms');
  expect(() => screenOf(failed.shell, failed.clock)).toThrow('no active window within 5000 ms, within 10 s');
});

test('a row is known by its ticker only', () => {
  const node = (text: string) => `<node text="${text}" bounds="[1,2][3,4]" />`;
  expect([...rowsOnScreen(node('Q7') + node('Q7') + node('Volta') + node('Q9 Q8') + node('$1.00'))]).toEqual([
    [7, [1, 2, 3, 4]],
  ]);
  expect(() => useCoins([{ ticker: 'A' }, { ticker: 'A' }])).toThrow('the same ticker');
});

const WORK = 'Flags,IntendedVsync,HandleInputStart,SyncQueued,SyncStart,SwapBuffers,DequeueBufferDuration,';
/** A frame with `main` and `render` ms of work and `wait` ms for a buffer. */
const worked = (t: number, main: number, render: number, wait = 0, flags = 0) =>
  [flags, t, t + 3 * MS, t + (3 + main) * MS, t + 20 * MS, t + (20 + render + wait) * MS, wait * MS, ''].join(',');
const dumpOf = (lines: string[]) => gfxinfo(lines).replaceAll(HEADER, WORK);
/** 12 swipes; the frames of the measured ones are `lines`, the warm-up ones have 99 ms frames. */
const twelve = (lines: string[]) =>
  Array.from({ length: 12 }, (_, n) => ({
    lift: 0,
    read: 900 * MS,
    dump: dumpOf(n < 4 ? [worked(5 * MS, 99, 99)] : lines),
    from: 0,
    to: 0,
    height: 2400,
  }));

test('the work of a frame has no wait in it, and the warm-up and frames after the measured time are left out', () => {
  const lines = Array.from({ length: 10 }, (_, i) => worked((i + 1) * 16 * MS, i + 1, 2 * (i + 1), 7));
  expect(workTimes(twelve([...lines, worked(500 * MS, 88, 88)]))).toEqual({
    mainMedian: 5,
    main90: 9,
    renderMedian: 10,
    render90: 18,
    unusual: 0,
  });
});

test('a frame with a flag is counted and not timed, and most frames must be without one', () => {
  const good = [1, 2, 3].map((i) => worked(i * 16 * MS, 4, 6));
  const odd = [4, 5].map((i) => worked(i * 16 * MS, 70, 70, 0, 1));
  expect(workTimes(twelve([...good, ...odd]))).toMatchObject({ mainMedian: 4, render90: 6, unusual: 16 });
  expect(() => workTimes(twelve([good[0]!, ...odd]))).toThrow('only 8 of 24 frames');
});

test('a missing column or an impossible time ends the run', () => {
  expect(missingColumns(dumpOf([worked(16 * MS, 4, 6)]))).toEqual([]);
  expect(missingColumns(gfxinfo([frame(16)]))).toHaveLength(5);
  const less = twelve([worked(16 * MS, 4, 6)]).map((one) => ({
    ...one,
    dump: one.dump.replaceAll('SwapBuffers', 'X'),
  }));
  expect(() => workTimes(less)).toThrow('does not give SwapBuffers');
  expect(() => workTimes(twelve([worked(16 * MS, -1, 6)]))).toThrow('plausible');
});
