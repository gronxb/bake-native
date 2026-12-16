import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'e2e';

// The showcase on a driven clock (pipeline.clock.config.ts: web, macOS, iOS simulator): the app opened
// fresh RUNS times, the same clicks and clock steps each time, one capture per step. Every run
// must draw what the first run drew, byte for byte; each capture must stay the same while real
// time passes and the clock stands still; and motion must follow the clock (captures at different
// clock times differ), so a frozen or model-value screen cannot pass. The steps are the Windows
// host's driven test (bake-windows-demo --driven-test): live ticks (setInterval 100 ms: price
// chips, scrolling charts), the infinite keyframes (live dot, rings, Motion's bars), the tab thumb
// and card transitions mid-way and after they ended, a filter switch.

const RUNS = Number(process.env.BAKE_DRIVEN_RUNS ?? 10);
const OUT = process.env.BAKE_DRIVEN_OUT ?? '.e2e/clock';

type Step = { name: string; click?: [string, string?]; ms: number };
const SCRIPT: Step[] = [
  { name: '00-hydrated', ms: 0 },
  { name: '01-t250', ms: 250 },
  { name: '02-t1500', ms: 1250 },
  { name: '03-motion-mid', click: ['text', 'Motion'], ms: 100 },
  { name: '04-motion-end', ms: 700 },
  { name: '05-card-mid', click: ['text', 'Aurora'], ms: 150 },
  { name: '06-markets', click: ['text', 'Markets'], ms: 60 },
  { name: '07-gainers', click: ['button', 'Gainers'], ms: 200 },
  { name: '08-t5000', ms: 2000 },
];
// Captures that must differ: motion moved with the clock.
const MOVES: [string, string][] = [
  ['01-t250', '02-t1500'],
  ['03-motion-mid', '04-motion-end'],
];

test('showcase on a driven clock draws the same pixels every run', async ({
  app,
  screen,
  clock,
  capture,
  platform,
}) => {
  const dir = join(OUT, platform);
  mkdirSync(dir, { recursive: true });
  // The app writes the PNGs itself: under the temporary directory (a write to an external
  // volume can wait on a privacy prompt).
  const pngs = join(tmpdir(), 'bake-clock', platform);
  mkdirSync(pngs, { recursive: true });
  const shot = async (name: string): Promise<string> => {
    const r = await capture.shot({ path: join(pngs, `${name}.png`) });
    if ((r as { shots?: number }).shots && (r as { shots: number }).shots > 2)
      notes.push(`${name}: stable after ${(r as { shots: number }).shots} screenshots`);
    if (r.hash) return r.hash;
    // web: the page's pixels (animations synced to the clock by capture.shot). Chromium may
    // re-raster a composited layer a frame after its animation paused (the raster scale of a
    // scaled layer): the capture is the page once two screenshots in a row agree.
    const digest = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16);
    let last = digest(await app.screenshot(name));
    for (let i = 1; i <= 5; i++) {
      const next = digest(await app.screenshot(`${name}-${i}`));
      if (next === last) {
        if (i > 1) notes.push(`${name}: stable after ${i} screenshots`);
        return last;
      }
      last = next;
    }
    notes.push(`${name}: not stable after 6 screenshots`);
    return last;
  };
  const runs: Record<string, string>[] = [];
  const notes: string[] = [];
  const failures: string[] = [];
  for (let run = 1; run <= RUNS; run++) {
    await app.open();
    // JS takes the first screen over (hydration) in real time, not on the driven clock: the
    // runs start once it has (the clock stands still meanwhile; on iOS the home indicator also
    // fades out).
    if (platform !== 'web') await new Promise((r) => setTimeout(r, 3000));
    const shots: Record<string, string> = {};
    for (const step of SCRIPT) {
      if (step.click) {
        const [kind, text] = step.click;
        await (kind === 'text' ? screen.getByText(text!) : screen.getByRole('button', text!)).tap();
      }
      await clock.advance(step.ms);
      const hash = await shot(`run${run}-${step.name}`);
      // A frozen clock is a frozen screen.
      await new Promise((r) => setTimeout(r, 300));
      const again = await shot(`run${run}-${step.name}-again`);
      if (again !== hash)
        failures.push(`run ${run} ${step.name}: changed while the clock stood still (${hash} -> ${again})`);
      shots[step.name] = hash;
    }
    for (const [a, b] of MOVES)
      if (shots[a] === shots[b])
        failures.push(`run ${run}: ${a} and ${b} are the same: motion did not follow the clock`);
    if (run > 1) {
      for (const step of SCRIPT) {
        if (shots[step.name] !== runs[0][step.name])
          failures.push(`run ${run} ${step.name}: ${shots[step.name]} differs from run 1 (${runs[0][step.name]})`);
      }
    }
    runs.push(shots);
  }
  writeFileSync(join(dir, 'driven-report.json'), JSON.stringify({ platform, runs, failures, notes }, null, 2));
  assert.deepEqual(failures, [], failures.join('\n'));
  assert.equal(runs.length, RUNS);
});
