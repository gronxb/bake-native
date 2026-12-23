// The CPU load of the whole PC, 0 to 100. A busy PC delays the key of an Invoke, so a window waits for a quiet minute.
// The T3 app alone keeps this PC at about 37 percent, so the limit is above that.
import { cpus } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

export const QUIET_PERCENT = 60;

const read = () => {
  const times = cpus().map((cpu) => cpu.times);
  const sum = (pick) => times.reduce((total, t) => total + pick(t), 0);
  return { idle: sum((t) => t.idle), all: sum((t) => t.user + t.nice + t.sys + t.irq + t.idle) };
};

/**
 * Waits until the average load of the last minute is at most QUIET_PERCENT, for `minutes` at most.
 * Returns that average and whether it is quiet.
 */
export async function quietMinute({ minutes = 10, everyMs = 5000, sample = read, wait = delay } = {}) {
  const needed = 60_000 / everyMs;
  const samples = [sample()];
  let percent;
  for (let i = 0; i < (minutes * 60_000) / everyMs; i++) {
    await wait(everyMs);
    samples.push(sample());
    if (samples.length <= needed) continue;
    const [from, to] = [samples.at(-1 - needed), samples.at(-1)];
    percent = Math.round(100 * (1 - (to.idle - from.idle) / (to.all - from.all)));
    if (percent <= QUIET_PERCENT) return { quiet: true, percent };
  }
  return { quiet: false, percent };
}
