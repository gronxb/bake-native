// What a web `List` costs in Chromium, at a commit compared with another one:
//   node tests/e2e/list-order/time.ts --apps <folder> [--only scroll,reorder,scrollend,tab]
// MEASURING BRANCH: the apps of both sides are built before (bench-mini/build-list-order.sh), and a control that
// misses its limits makes the row CANNOT ANSWER. What is measured is unchanged. 1,000 rows of 40 px in a window of
// 800 px: 62 slots. The rows, for each renderer:
//   scroll     main-thread time of 240 frames that each scroll by 64 px, 12 rounds
//   reorder    rows were added or removed above while the list was scrolled, and it comes back to the top:
//              from the scroll event until the rows have moved and the page is laid out, 100 times
//   scrollend  from the event until the page is laid out, at 100 scroll positions
//   tab        the same from a Tab keydown, 5 rounds (`--tab-rounds`)
// `reorder` and `scrollend` pass with a p95 of at most 8 ms. `scroll` and `tab` compare: base runs twice in
// each round (the control) and the order turns. The change is the median of the paired ratios. Its 95 % range
// draws whole rounds and whole positions, because the values of one position are not independent. It passes
// with an upper end of at most +3 %, fails when the whole range is above, and cannot answer otherwise.
// `--renderer react` measures one of them. `--save <folder>` keeps every value. `--try` shows with few
// rounds that the script works.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { machine, withLoad } from '../../../bench-mini/lib.mjs';
import { serve } from '../../parity/lib/serve.ts';
import { renderers, type Renderer } from './app.ts';

const { values } = parseArgs({
  options: {
    apps: { type: 'string' },
    only: { type: 'string', default: 'scroll,reorder,scrollend,tab' },
    renderer: { type: 'string', default: renderers.join(',') },
    'tab-rounds': { type: 'string', default: '5' },
    save: { type: 'string' },
    try: { type: 'boolean', default: false },
  },
});
if (!values.apps) throw new Error('--apps <folder> is required: the apps of bench-mini/build-list-order.sh');
const FRAMES = 240;
// A trial goes through all positions once: a mistake in them shows only there.
const POSITIONS = 100;
const [SCROLL_ROUNDS, TAB_ROUNDS] = values.try ? [1, 1] : [12, Number(values['tab-rounds'])];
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
    w.ends = { scrollend: [], keydown: [] };
    for (const type of ['scrollend', 'keydown']) {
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

async function scrollTimes(page: Page): Promise<number[]> {
  const client = await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  const busy = async () => {
    const { metrics } = await client.send('Performance.getMetrics');
    return metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
  };
  const before = await busy();
  await page.evaluate(async (frames) => {
    for (let i = 0; i < frames; i++) {
      window.scrollBy(0, 64);
      await new Promise(requestAnimationFrame);
    }
  }, FRAMES);
  return [(await busy()) - before];
}

/** One value for each position, of the event that `act` causes there. */
async function eventTimes(page: Page, type: 'scrollend' | 'keydown', act: (y: number) => Promise<void>) {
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

const tabTimes = (page: Page) =>
  eventTimes(page, 'keydown', async (y) => {
    await page.evaluate(async (top) => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollTo(0, top);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, y);
    await page.keyboard.press('Tab');
  });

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

async function run(url: string, measure: (page: Page) => Promise<number[]>) {
  const page = await open(browser, url);
  try {
    return await measure(page);
  } finally {
    await page.close();
  }
}

/** One run, with the share of one core of each named exception meanwhile. */
async function loaded(name: string, part: () => Promise<number[]>): Promise<number[]> {
  const { value, share } = await withLoad(part);
  console.log(`  ${name}: ${share}`);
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
    middle(rounds.flatMap((r) => positions.map((p) => (other[r]![p]! / base[r]![p]! - 1) * 100)));
  const [rounds, positions] = [base.length, base[0]!.length];
  const range = sorted(Array.from({ length: 4000 }, () => over(draw(rounds), draw(positions))));
  const [low, high] = [range[100]!, range[3899]!];
  let verdict = high <= 3 ? 'PASS' : low > 3 ? 'FAILED' : 'CANNOT ANSWER';
  if (name === 'control') {
    controlGood = high - low <= 3 && low >= -3 && high <= 3;
    verdict = controlGood ? 'control good' : 'control MISSES ITS LIMITS';
  } else {
    if (!controlGood) verdict = `CANNOT ANSWER: the control misses its limits (by itself: ${verdict})`;
    if (verdict !== 'PASS') process.exitCode = 1;
  }
  const change = over([...base.keys()], [...base[0]!.keys()]).toFixed(1);
  const medians = `${middle(base.flat()).toFixed(2)} -> ${middle(other.flat()).toFixed(2)} ms`;
  const text = `${change} %, 95 % range ${low.toFixed(1)} to ${high.toFixed(1)} %, ${medians}`;
  console.log(`${row} (Mac mini) ${name}: ${text}, ${p95s(base.flat(), other.flat())}: ${verdict}`);
}

async function serveSide(side: string) {
  const servers = await Promise.all(renderers.map((r) => serve(join(resolve(values.apps!), side, r))));
  const url = Object.fromEntries(renderers.map((r, i) => [r, servers[i]!.url])) as Record<Renderer, string>;
  return { url, close: () => Promise.all(servers.map((server) => server.close())) };
}
const base = await serveSide('base');
const head = await serveSide('head');
// One browser, one page at a time: nothing else shares the main thread's core.
const browser = await chromium.launch();
try {
  console.log(`machine: ${machine()}`);
  console.log(`chromium ${browser.version()}, 1,000 rows of 40 px, window 800 px${values.try ? ', A TRIAL' : ''}`);
  for (const renderer of renderers.filter((name) => values.renderer.split(',').includes(name))) {
    const keep = (row: string, times: unknown) => {
      if (values.save) writeFileSync(join(values.save, `${renderer}-${row}.json`), JSON.stringify(times));
    };
    for (const [row, rounds, measure] of [
      ['scroll', SCROLL_ROUNDS, scrollTimes],
      ['tab', TAB_ROUNDS, tabTimes],
    ] as const) {
      if (!only.includes(row)) continue;
      const sides = [
        ['base', base],
        ['control', base],
        ['head', head],
      ] as const;
      const times: Record<string, number[][]> = { base: [], control: [], head: [] };
      for (let round = 0; round < rounds; round++) {
        for (const [name, apps] of [...sides.slice(round % 3), ...sides.slice(0, round % 3)])
          times[name]!.push(
            await loaded(`${renderer} ${row} ${round + 1} ${name}`, () => run(apps.url[renderer], measure)),
          );
        keep(row, times);
      }
      for (const name of ['control', 'head']) compare(`${renderer} ${row}`, name, times.base!, times[name]!);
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
      const passed = quantile(times.head, 0.95) <= 8;
      console.log(`${renderer} ${row} (Mac mini): ${p95s(times.base, times.head)}: ${passed ? 'PASS' : 'ABOVE 8 ms'}`);
      if (!passed) process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  await Promise.all([base.close(), head.close()]);
}
