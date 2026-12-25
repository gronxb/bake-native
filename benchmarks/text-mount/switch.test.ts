import { expect, test } from 'vitest';
import { beside, said, spans, step, table, turns } from './switch.mjs';

/** 60 updates of `rest` ms, in which `shown` of the planted `p` ms are seen. */
const line = (mode: string, rest: number, p: number, shown: number) => {
  let at = 100;
  const updates = Array.from({ length: 60 }, (_, i) => {
    const planted = mode === 'every' || (mode === 'even' && (i + 1) % 2 === 0) ? p : 0;
    const one = [at, planted, 0.03, 0.02].map((ms) => Math.round(ms * 1e6)).join(',');
    at += rest + (planted && shown);
    return one;
  });
  return `switch mode=${mode} updates=${updates.join(' ')}\n`;
};

test.each([
  ['alone', ['none', 'every', 'even']],
  ['lease', ['main', 'every', 'none']],
])('%s: each mode is as often first, second and third', (way, modes) => {
  const order = turns(way, 6);
  expect(order).toHaveLength(18);
  for (const place of [0, 1, 2]) {
    const there = order.filter((_, i) => i % 3 === place);
    for (const mode of modes) expect(there.filter((one) => one === mode)).toHaveLength(2);
  }
});

test('the line is read whole, or not at all', () => {
  const { mode, updates } = said(`other\n${line('even', 30, 3.8, 3.8)}`);
  expect(mode).toBe('even');
  expect(spans(updates)).toHaveLength(59);
  expect(() => said('')).toThrow('0 lines');
  expect(() => said(line('even', 30, 3.8, 3.8).replace(/ [\d,]+\n$/, '\n'))).toThrow('not all updates');
});

test.each([3.8, 0.6])('%d ms of 3.8 planted ms are seen inside a process', (shown) => {
  const { shown: seen, planted } = beside(said(line('even', 30, 3.8, shown)).updates);
  expect(seen).toBeCloseTo(shown, 4);
  expect(planted).toBeCloseTo(3.8, 4);
});

/** As the build does: 0.9 ms in each of the first nine updates, then `p`. */
const rising = (p: number, seen: number) => {
  let at = 100;
  const updates = Array.from({ length: 60 }, (_, i) => {
    const planted = i < 9 ? 0.9 : p;
    const one = [at, planted, 0.03, 0.02].map((ms) => Math.round(ms * 1e6)).join(',');
    at += 30 + planted * seen;
    return one;
  });
  return `switch mode=every updates=${updates.join(' ')}\n`;
};

test('the step after update 10 is seen in full or in part', () => {
  for (const seen of [1, 0.2]) {
    const { shown, planted } = step(said(rising(3.9, seen)).updates);
    expect(planted).toBeCloseTo(3, 4);
    expect(shown).toBeCloseTo(3 * seen, 4);
  }
});

test('the table has the differences between the processes of each way', () => {
  const run = (way: string, mode: string, updateMs: number) => ({ way, ...said(line(mode, 30, 3.8, 0.6)), updateMs });
  const said3 = table([
    run('alone', 'none', 30),
    run('alone', 'every', 33.5),
    run('alone', 'even', 31.7),
    run('lease', 'main', 30.1),
    run('lease', 'every', 30.7),
    run('lease', 'none', 30.2),
  ]);
  expect(said3).toContain('alone, every - none, round by round: 3.50; median 3.50 ms');
  expect(said3).toContain('alone, even - odd updates inside a process: 0.60 of 3.80 ms');
  expect(said3).toContain('lease, every - none, round by round: 0.50; median 0.50 ms');
  expect(said3).toContain('lease, every - main, round by round: 0.60; median 0.60 ms');
});
