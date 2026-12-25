// What a web `List` costs in Chromium, at a commit compared with another one:
//   node tests/e2e/list-order/time.ts --apps <folder> [--only scroll,reorder,scrollend,tab]
// MEASURING BRANCH: the apps of both sides are built before (bench-mini/build-list-order.sh). 1,000 rows of
// 40 px in a window of 800 px: 62 slots. The rows, for each renderer:
//   scroll     240 frames that each scroll by 64 px, 5 runs of each side in turns. COUNTS decide: slots moved, added
//              and removed, layouts, style calculations. None may be higher than on the base, neither the middle
//              nor the highest of the runs. The time of the JavaScript stands beside them and decides nothing
//   reorder    rows were added or removed above while the list was scrolled, and it comes back to the top:
//              from the scroll event until the rows have moved and the page is laid out, 100 times
//   scrollend  from the event until the page is laid out, at 100 scroll positions
//   tab        the work of the main thread for one Tab press from a row to the next one, both in view, at 100
//              scroll positions (`--tab-rounds`): all tasks from before the press until two frames later, without
//              the waiting between them. Both sides go to the same row and nothing scrolls. Where the slots start
//              again the base goes to a wrong row: there only the time of the other side is printed, from
//              the first 3 rounds
// `reorder` and `scrollend` pass with a p95 of at most 8 ms. `tab` runs the base twice in each round (the
// control) and the order turns. For each position the middle of (other - base) over the rounds, then the mean of
// the positions, so that a few expensive positions count. Its 95 % range draws whole rounds and whole positions.
// It passes with an upper end of at most 1 ms. The control is good within 1 ms of 0 and at most 1 ms wide.
// `--renderer react` measures one of them. `--save <folder>` keeps every value. `--try` shows with few
// rounds that the script works.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { closedBy } from '../../../bench-mini/beside.mjs';
import { machine, roundNote, withLoad } from '../../../bench-mini/lib.mjs';
import { joined, watch } from '../../../bench-mini/marks.mjs';
import { startsLine } from '../../../bench-mini/standing.mjs';
import { serve } from '../../parity/lib/serve.ts';
import { renderers, type Renderer } from './app.ts';

const { values } = parseArgs({
  options: {
    apps: { type: 'string' },
    only: { type: 'string', default: 'scroll,reorder,scrollend,tab' },
    renderer: { type: 'string', default: renderers.join(',') },
    'tab-rounds': { type: 'string', default: '12' },
    save: { type: 'string' },
    lanes: { type: 'string' },
    try: { type: 'boolean', default: false },
  },
});
if (!values.apps) throw new Error('--apps <folder> is required: the apps of bench-mini/build-list-order.sh');
const FRAMES = 240;
// A trial goes through all positions once: a mistake in them shows only there.
const POSITIONS = 100;
const [SCROLL_RUNS, TAB_ROUNDS] = values.try ? [1, 1] : [5, Number(values['tab-rounds'])];
const only = values.only.split(',');

const sorted = (all: number[]) => [...all].sort((a, b) => a - b);
const quantile = (all: number[], q: number) => sorted(all)[Math.min(all.length - 1, Math.ceil(all.length * q) - 1)]!;
const middle = (all: number[]) => (quantile(all, 0.5) + sorted(all)[Math.floor(all.length / 2)]!) / 2;
/** Another part of the slots is before the break at each position, and none is at the end of the list. */
const position = (i: number) => (30 + ((i * 23) % 900)) * 40;

async function open(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
  // Before the app's own listeners. The message comes after them and after the renders they start.
  await page.addInitScript(() => {
    const w = window as any;
    w.ends = { scrollend: [] };
    for (const type of ['scrollend']) {
      window.addEventListener(
        type,
        () => {
          const start = performance.now();
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => {
            void document.body.offsetHeight;
            w.ends[type].push(performance.now() - start);
            port1.close();
          };
          port2.postMessage(0);
        },
        true,
      );
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => 'setList' in globalThis);
  await page.evaluate(() => (globalThis as any).setList({ kind: 'page', from: 0 }));
  await page.locator('input[aria-label="Row 0"]').waitFor();
  await page.waitForTimeout(300);
  return page;
}

/** The page's counters: main-thread work, layouts and style calculations since it opened. */
async function counters(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  return async () => {
    const { metrics } = await client.send('Performance.getMetrics');
    const read = (name: string) => metrics.find((m) => m.name === name)!.value;
    return {
      layouts: read('LayoutCount'),
      styles: read('RecalcStyleCount'),
      script: read('ScriptDuration') * 1000,
      tasks: read('TaskDuration') * 1000,
    };
  };
}

const decide = ['moved', 'added', 'removed', 'layouts', 'styles'] as const;
type Counts = Record<(typeof decide)[number] | 'script', number>;
async function scrollCounts(page: Page): Promise<Counts> {
  const read = await counters(page);
  // Whole elements put in or taken out anywhere in the list. One that leaves and comes back has moved.
  await page.evaluate(() => {
    const list = document.querySelector('[data-bake-virtual]')!;
    const seen = { moved: 0, added: 0, removed: 0 };
    const count = (records: MutationRecord[]) => {
      const gone = new Set<Node>();
      for (const r of records) {
        for (const node of r.removedNodes) gone.add(node);
        for (const node of r.addedNodes)
          if (gone.delete(node)) seen.moved++;
          else seen.added++;
      }
      seen.removed += gone.size;
    };
    const observer = new MutationObserver(count);
    observer.observe(list, { childList: true, subtree: true });
    (window as any).slots = () => {
      count(observer.takeRecords());
      return { ...seen };
    };
  });
  const before = await read();
  await page.evaluate(async (frames) => {
    for (let i = 0; i < frames; i++) {
      window.scrollBy(0, 64);
      await new Promise(requestAnimationFrame);
    }
  }, FRAMES);
  const after = await read();
  // The counter has to see one planted move, one new element and one that goes. It is not in the counts.
  const [slots, planted] = await page.evaluate(() => {
    const w = window as any;
    const list = document.querySelector('[data-bake-virtual]')!;
    const scrolled = w.slots();
    if (window.scrollY !== 240 * 64) throw new Error(`scrolled to ${window.scrollY}`);
    list.append(list.firstElementChild!);
    const extra = list.appendChild(document.createElement('i'));
    const first = w.slots();
    extra.remove();
    const last = w.slots();
    return [scrolled, [first.moved - scrolled.moved, first.added - scrolled.added, last.removed - first.removed]];
  });
  if (planted.join() !== '1,1,1') throw new Error(`the counter saw ${planted} of the planted 1,1,1`);
  return {
    ...slots,
    layouts: after.layouts - before.layouts,
    styles: after.styles - before.styles,
    script: after.script - before.script,
  };
}

/** One value for each position, of the event that `act` causes there. */
async function eventTimes(page: Page, type: 'scrollend', act: (y: number) => Promise<void>) {
  const count = () => page.evaluate((t) => (window as any).ends[t].length as number, type);
  for (let i = 0; i < POSITIONS; i++) {
    const seen = await count();
    await act(position(i));
    await page.waitForFunction(([t, n]) => (window as any).ends[t].length > n, [type, seen] as const);
  }
  const times = await page.evaluate((t) => (window as any).ends[t] as number[], type);
  if (times.length !== POSITIONS) throw new Error(`${type}: ${times.length} values for ${POSITIONS} positions`);
  return times;
}

const scrollendTimes = (page: Page) =>
  eventTimes(page, 'scrollend', (y) => page.evaluate((top) => window.scrollTo(0, top), y));

/** `next`: from a row to the row below it, both in view, so nothing scrolls. `seam`: the same where the
 * slots start again (the row after slot 61 is in slot 0). There the base goes to a wrong row. */
type Tabs = { next: number[]; seam: number[]; wrong: string[] };
async function tabWork(page: Page, withSeams: boolean): Promise<Tabs> {
  const read = await counters(page);
  const twoFrames = () =>
    page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const rows = Array.from({ length: POSITIONS }, (_, i) => position(i) / 40 + 5);
  const seams = Array.from({ length: withSeams ? 14 : 0 }, (_, i) => 61 + 62 * i);
  const tabs: Tabs = { next: [], seam: [], wrong: [] };
  const seen = () =>
    page.evaluate(() => [document.activeElement?.getAttribute('aria-label') ?? '', window.scrollY] as const);
  for (const [i, row] of [...rows.map((r) => (r % 62 === 61 ? r + 1 : r)), ...seams].entries()) {
    await page.evaluate((top) => window.scrollTo(0, top), (row - 5) * 40);
    await twoFrames();
    await page.evaluate((name) => {
      document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.focus({ preventScroll: true });
    }, `Row ${row}`);
    await twoFrames();
    const [, top] = await seen();
    const before = await read();
    await page.keyboard.press('Tab');
    await twoFrames();
    tabs[i < POSITIONS ? 'next' : 'seam'].push((await read()).tasks - before.tasks);
    const [stop, now] = await seen();
    if (stop !== `Row ${row + 1}` || now !== top) tabs.wrong.push(`${row} -> ${stop}, scrolled ${now - top}`);
    if (i < POSITIONS && tabs.wrong.length) throw new Error(`Tab from row ${tabs.wrong}`);
  }
  return tabs;
}

/** Stops when the list is not turned before the top, or not in order there. */
const reorderTimes = (page: Page) =>
  page.evaluate(async (count) => {
    const list = document.querySelector('[data-bake-virtual]')!;
    const frames = async (n: number) => {
      while (n--) await new Promise(requestAnimationFrame);
    };
    const breaks = () => {
      const slots = [...list.children].filter((el) => el.hasAttribute('data-bake-slot')) as HTMLElement[];
      const tops = slots.map((el) => parseFloat(el.style.top));
      if (tops.length !== 62) throw new Error(`${tops.length} slots, not 62`);
      return tops.filter((top, i) => i > 0 && top < tops[i - 1]!).length;
    };
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      window.scrollTo(0, 60 * 40);
      await frames(3);
      (window as any).setList({ kind: 'page', from: i % 2 ? 0 : 14 });
      await frames(3);
      window.scrollTo(0, 24 * 40);
      await frames(3);
      if (breaks() !== 1) throw new Error('the list is not turned before the top');
      times.push(
        await new Promise<number>((done, fail) => {
          const late = setTimeout(() => fail(new Error('no reorder at the top')), 3000);
          let start = 0;
          window.addEventListener('scroll', () => (start = performance.now()), { capture: true, once: true });
          const observer = new MutationObserver(() => {
            void document.body.offsetHeight;
            clearTimeout(late);
            observer.disconnect();
            done(performance.now() - start);
          });
          observer.observe(list, { childList: true });
          window.scrollTo(0, 10 * 40);
        }),
      );
      if (breaks() !== 0) throw new Error('the list is not in order at the top');
    }
    return times;
  }, POSITIONS);

async function run<T>(url: string, measure: (page: Page) => Promise<T>) {
  const page = await open(browser, url);
  try {
    return await measure(page);
  } finally {
    await page.close();
  }
}

/** With `--lanes`: what was beside each run, looked at after it (bench-mini/marks.mjs). Started when the browser is up. */
let look: ((run: string) => any) | undefined;
const seen: any[] = [];
const sides = ['base', 'head'];
/** The rows without rounds. Their numbers are said after the last look, and only when no run of the row is marked. */
const later: { row: string; runs: number[]; say: () => void }[] = [];

/** One run, with the share of one core of each named exception meanwhile. */
async function loaded<T>(name: string, part: () => Promise<T>): Promise<T> {
  const { value, share } = await withLoad(part);
  console.log(`  ${name}: ${share}`);
  if (look) seen.push(look(name));
  return value;
}

let seed = 7;
const draw = (n: number) =>
  Array.from({ length: n }, () => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  });

const p95s = (base: number[], head: number[]) =>
  `p95 ${quantile(base, 0.95).toFixed(2)} -> ${quantile(head, 0.95).toFixed(2)} ms`;

let controlGood = false;
function compare(row: string, name: string, base: number[][], other: number[][]) {
  const over = (rounds: number[], positions: number[]) =>
    positions.reduce((sum, p) => sum + middle(rounds.map((r) => other[r]![p]! - base[r]![p]!)), 0) / positions.length;
  const [rounds, positions] = [base.length, base[0]!.length];
  const range = sorted(Array.from({ length: 4000 }, () => over(draw(rounds), draw(positions))));
  const [low, high] = [range[100]!, range[3899]!];
  let verdict = high <= 1 ? 'PASS' : low > 1 ? 'FAILED' : 'CANNOT ANSWER';
  if (name === 'control') {
    controlGood = high - low <= 1 && low >= -1 && high <= 1;
    verdict = controlGood ? 'control good' : 'control MISSES ITS LIMITS';
  } else {
    if (!controlGood) verdict = `CANNOT ANSWER: the control misses its limits (by itself: ${verdict})`;
    if (verdict !== 'PASS') process.exitCode = 1;
  }
  const change = over([...base.keys()], [...base[0]!.keys()]).toFixed(2);
  const medians = `${middle(base.flat()).toFixed(2)} -> ${middle(other.flat()).toFixed(2)} ms`;
  const text = `${change} ms, 95 % range ${low.toFixed(2)} to ${high.toFixed(2)} ms, ${medians}`;
  console.log(`${row} (${where}) ${name}: ${text}, ${p95s(base.flat(), other.flat())}: ${verdict}`);
}

function compareCounts(row: string, base: Counts[], head: Counts[]) {
  for (const key of [...decide, 'script'] as const) {
    const [old, now] = [base, head].map((runs) => runs.map((r) => r[key]));
    const higher = middle(now!) > middle(old!) || Math.max(...now!) > Math.max(...old!);
    const show = (all: number[]) => all.map((n) => (key === 'script' ? n.toFixed(1) : n)).join(' ');
    const verdict = key === 'script' ? 'decides nothing' : higher ? 'HIGHER' : 'PASS';
    if (verdict === 'HIGHER') process.exitCode = 1;
    console.log(`${row} (${where}) ${key}${key === 'script' ? ' ms' : ''}: ${show(old!)} -> ${show(now!)}: ${verdict}`);
  }
}

async function serveSide(side: string) {
  const servers = await Promise.all(renderers.map((r) => serve(join(resolve(values.apps!), side, r))));
  const url = Object.fromEntries(renderers.map((r, i) => [r, servers[i]!.url])) as Record<Renderer, string>;
  return { url, close: () => Promise.all(servers.map((server) => server.close())) };
}
const where = machine();
const base = await serveSide('base');
const head = await serveSide('head');
// One browser, one page at a time: nothing else shares the main thread's core.
const browser = await chromium.launch();
try {
  console.log(`machine: ${where}`);
  if (values.lanes) look = watch(values.lanes);
  console.log(`chromium ${browser.version()}, 1,000 rows of 40 px, window 800 px${values.try ? ', A TRIAL' : ''}`);
  for (const renderer of renderers.filter((name) => values.renderer.split(',').includes(name))) {
    const keep = (row: string, times: unknown) => {
      if (values.save) writeFileSync(join(values.save, `${renderer}-${row}.json`), JSON.stringify(times));
    };
    if (only.includes('scroll')) {
      const counts = { base: [] as Counts[], head: [] as Counts[] };
      for (let i = 0; i < SCROLL_RUNS; i++)
        for (const side of i % 2 ? (['head', 'base'] as const) : (['base', 'head'] as const))
          counts[side].push(await run((side === 'base' ? base : head).url[renderer], scrollCounts));
      keep('scroll', counts);
      compareCounts(`${renderer} scroll`, counts.base, counts.head);
    }
    if (only.includes('tab')) {
      const sides = [
        ['base', base],
        ['control', base],
        ['head', head],
      ] as const;
      const times: Record<string, Tabs[]> = { base: [], control: [], head: [] };
      for (let round = 0; round < TAB_ROUNDS; round++) {
        for (const [name, apps] of [...sides.slice(round % 3), ...sides.slice(0, round % 3)])
          times[name]!.push(
            await loaded(`${renderer} tab ${round + 1} ${name}`, () =>
              run(apps.url[renderer], (page) => tabWork(page, round < 3)),
            ),
          );
        keep('tab', times);
        console.log(`  ${renderer} tab ${round + 1}: ${roundNote()}`);
      }
      for (const name of ['control', 'head'])
        compare(
          `${renderer} tab`,
          name,
          times.base!.map((t) => t.next),
          times[name]!.map((t) => t.next),
        );
      const seam = times.head!.flatMap((t) => t.seam);
      const wrong = (side: string) => times[side]!.flatMap((t) => t.wrong).length;
      console.log(
        `${renderer} tab at the seam (${where}): head ${middle(seam).toFixed(2)} ms, p95 ${quantile(seam, 0.95).toFixed(2)} ms; went wrong ${wrong('base')} -> ${wrong('head')} of ${seam.length}: decides nothing`,
      );
      if (wrong('head')) throw new Error(`Tab from row ${times.head!.flatMap((t) => t.wrong)}`);
    }
    for (const [row, measure] of [
      ['reorder', reorderTimes],
      ['scrollend', scrollendTimes],
    ] as const) {
      if (!only.includes(row)) continue;
      const times = {
        base: await loaded(`${renderer} ${row} base`, () => run(base.url[renderer], measure)),
        head: await loaded(`${renderer} ${row} head`, () => run(head.url[renderer], measure)),
      };
      keep(row, times);
      const say = () => {
        const passed = quantile(times.head, 0.95) <= 8;
        console.log(
          `${renderer} ${row} (${where}): ${p95s(times.base, times.head)}: ${passed ? 'PASS' : 'ABOVE 8 ms'}`,
        );
        if (!passed) process.exitCode = 1;
      };
      later.push({ row: `${renderer} ${row}`, runs: [seen.length - 1, seen.length], say });
    }
  }
  const marks = joined([0], seen);
  for (const { mark, found } of seen) {
    if (mark) console.log(`  ${mark}`);
    for (const one of found) if (!one.listed || one.load) console.log(`  ${JSON.stringify(one)}`);
  }
  if (look)
    for (const { row, runs } of later) {
      const looks = runs.map((run, i) => [sides[i]!, seen[run - 1].found]);
      console.log(`${row}: ${startsLine(looks, sides)}`);
    }
  for (const { row, runs, say } of later) {
    // Two runs and no rounds: without a marked run nothing is left to judge, so one mark closes the row.
    const closed = closedBy({ ...marks, pairs: marks.pairs.filter((pair) => runs.includes(pair)) }, runs.length);
    if (!closed) say();
    else {
      console.log(`${row}: ${closed}`);
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  await Promise.all([base.close(), head.close()]);
}
