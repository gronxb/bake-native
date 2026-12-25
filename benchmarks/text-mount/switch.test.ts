import { expect, test } from 'vitest';
import { beside, said, spans, table, turns } from './switch.mjs';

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

test('each mode is as often first, second and third', () => {
  const order = turns(6);
  for (const place of [0, 1, 2]) {
    const there = order.filter((_, i) => i % 3 === place);
    for (const mode of ['none', 'every', 'even']) expect(there.filter((one) => one === mode)).toHaveLength(2);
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

test('the table has the difference between the processes', () => {
  const runs = [
    ['none', 30],
    ['every', 30.6],
    ['even', 30.3],
  ].map(([mode, updateMs]) => ({ ...said(line(String(mode), 30, 3.8, 0.6)), updateMs: Number(updateMs) }));
  expect(table(runs)).toContain('every - none, round by round: 0.60; median 0.60 ms');
  expect(table(runs)).toContain('0.60 of 3.80; median 0.60 of 3.80 ms');
});
