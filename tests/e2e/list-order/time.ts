// What scrolling a web `List` costs, and what the end of a scroll costs, in Chromium:
//   node tests/e2e/list-order/time.ts --base <repo> [--head <repo>]
// Both repositories must be built (`pnpm install`, `pnpm build`). 1,000 rows of 40 px in a window of
// 800 px: 62 slots. Two rows a renderer:
//   scroll  main-thread time of 240 frames that each scroll by 64 px, base and head in turns; the median
//           of the rounds. Limit: head at most 3% above base.
//   end     from the event until the page is laid out again, for `scrollend` and for a Tab keydown, each
//           at 100 scroll positions. Limit: p95 of head at most 8 ms.
// It exits with 1 when a limit is broken.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApps, renderers, repo, type Renderer } from './app.ts';

const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string', default: repo } } });
if (!values.base) throw new Error('--base <repo> is required: a built checkout of the commit to compare with');
const [ROUNDS, FRAMES, POSITIONS] = [5, 240, 100];
const quantile = (all: number[], q: number) =>
  [...all].sort((a, b) => a - b)[Math.min(all.length - 1, Math.ceil(all.length * q) - 1)]!;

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

async function scrollTime(browser: Browser, url: string): Promise<number> {
  const page = await open(browser, url);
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
  const time = (await busy()) - before;
  await page.close();
  return time;
}

async function endTimes(browser: Browser, url: string): Promise<{ scrollend: number[]; keydown: number[] }> {
  const page = await open(browser, url);
  const count = (type: string) => page.evaluate((t) => (window as any).ends[t].length as number, type);
  for (let i = 0; i < POSITIONS; i++) {
    // 23 rows on: another part of the slots is before the break each time.
    const seen = await count('scrollend');
    await page.evaluate(() => window.scrollBy(0, 23 * 40));
    await page.waitForFunction((n) => (window as any).ends.scrollend.length > n, seen);
  }
  // The same with a Tab in the middle of a scroll.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('input[aria-label="Row 0"]').waitFor({ state: 'attached' });
  for (let i = 0; i < POSITIONS; i++) {
    const seen = await count('keydown');
    await page.evaluate(async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollBy(0, 23 * 40);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await page.keyboard.press('Tab');
    await page.waitForFunction((n) => (window as any).ends.keydown.length > n, seen);
  }
  const ends = await page.evaluate(() => (window as any).ends as { scrollend: number[]; keydown: number[] });
  await page.close();
  return { scrollend: ends.scrollend.slice(0, POSITIONS), keydown: ends.keydown };
}

const base = await buildApps(resolve(values.base), 40);
const head = await buildApps(resolve(values.head), 40);
// One browser, one page at a time: nothing else shares the main thread's core.
const browser = await chromium.launch();
try {
  console.log(`chromium ${browser.version()}, 1,000 rows of 40 px, window 800 px`);
  for (const renderer of renderers as readonly Renderer[]) {
    const times: { base: number[]; head: number[] } = { base: [], head: [] };
    for (let round = 0; round < ROUNDS; round++) {
      const turn = [
        ['base', base],
        ['head', head],
      ] as const;
      for (const [name, apps] of round % 2 ? [...turn].reverse() : turn) {
        times[name].push(await scrollTime(browser, apps.url[renderer]));
      }
    }
    const [was, is] = [quantile(times.base, 0.5), quantile(times.head, 0.5)];
    const change = (is / was - 1) * 100;
    const spread = (all: number[]) => `${Math.min(...all).toFixed(0)}-${Math.max(...all).toFixed(0)}`;
    console.log(
      `${renderer} scroll: base ${was.toFixed(1)} ms (${spread(times.base)}), head ${is.toFixed(1)} ms ` +
        `(${spread(times.head)}), ${change >= 0 ? '+' : ''}${change.toFixed(1)}% ${change <= 3 ? 'ok' : 'ABOVE +3%'}`,
    );
    if (change > 3) process.exitCode = 1;
    const ends = {
      base: await endTimes(browser, base.url[renderer]),
      head: await endTimes(browser, head.url[renderer]),
    };
    for (const type of ['scrollend', 'keydown'] as const) {
      const p95 = quantile(ends.head[type], 0.95);
      console.log(
        `${renderer} ${type}: base p50 ${quantile(ends.base[type], 0.5).toFixed(2)} p95 ${quantile(ends.base[type], 0.95).toFixed(2)} ms, ` +
          `head p50 ${quantile(ends.head[type], 0.5).toFixed(2)} p95 ${p95.toFixed(2)} ms ${p95 <= 8 ? 'ok' : 'ABOVE 8 ms'}`,
      );
      if (p95 > 8) process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  await Promise.all([base.close(), head.close()]);
}
