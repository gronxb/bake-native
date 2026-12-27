import { expect, test } from 'vitest';
import { rows } from './compare.mjs';
import { read, MarkedRun, ShortLaunch, assignMarks, recordShort, excess, checkWork, checkBaseline } from './sample.mjs';

test('baseline checks the latest machine reading after the wait and rejects missing data', () => {
  const ok = '12:00:00 8.0 7.5 6.8 38100\n';
  expect(() => checkBaseline(ok)).not.toThrow();
  expect(() => checkBaseline(ok + '12:01:00 8.01 7.5 6.8 38100\n')).toThrow(MarkedRun);
  expect(() => checkBaseline('12:01:00 1 2 3 31000')).toThrow(MarkedRun);
  expect(() => checkBaseline('')).toThrow(MarkedRun);
  expect(() => checkBaseline('12:01:00 NaN 1 1 38100')).toThrow(MarkedRun);
});

const log = [
  'CALLS text=900 matrix=300 opacity=600',
  'PLANT frames=0 cpuNs=0',
  'SAMPLE frames=300 dropped=0 distance=9600 step=32 cpuNs=600000000',
  ...rows.flatMap((key: string) => [
    `BENCH ${key} = ${key === 'frame' ? 3000 : key === 'main thread' ? 2000 : 1000}`,
    `RAN ${key} = ${key === 'sticky ordinary' ? 0 : 1}`,
  ]),
  'BENCH done',
].join('\n');

test('a short launch is distinct from a crash, a missing row or too many frames', () => {
  expect(read(log, 'base').frame).toBe(3000);
  expect(read(log.slice(0, -1), 'base')).toBeUndefined();
  const short = 'FAILED 296 frames instead of 300, 0 lost';
  expect(() => read(short, 'base')).toThrow(ShortLaunch);
  expect(() => read(short + '\nFATAL EXCEPTION: main', 'base')).not.toThrow(ShortLaunch);
  expect(() => read(short + '\nFATAL EXCEPTION: main', 'base')).toThrow();
  expect(() => read('FAILED 304 frames instead of 300, 0 lost', 'head')).toThrow('FAILED');
  expect(() => read(log.replace('RAN frame', 'RAN other'), 'base')).toThrow();
  expect(() => read(log.replace('distance=9600', 'distance=200'), 'base')).toThrow();
});

test('the planted build must execute exactly 300 charges, each at least two milliseconds', () => {
  expect(() => read(log, 'plant')).toThrow();
  const charged = log.replace('PLANT frames=0 cpuNs=0', 'PLANT frames=300 cpuNs=600000000');
  expect(read(charged, 'plant').plant.cpuNs).toBe(600000000);
  expect(() => read(charged, 'control')).toThrow();
  expect(() => read(charged.replace('PLANT frames=300', 'PLANT frames=299'), 'plant')).toThrow();
});

test('the ninth short launch stops, and calibration never gets a replacement', () => {
  const short: object[] = [];
  for (let i = 1; i <= 8; i++) recordShort(short, 'control', i, 'base');
  expect(() => recordShort(short, 'head', 1, 'head')).toThrow(MarkedRun);
  expect(() => recordShort([], 'plant', 1, 'base')).toThrow(MarkedRun);
});

test('four excess shorts invalidate the paired comparison, not a three-launch imbalance', () => {
  const head = Array.from({ length: 4 }, () => ({ block: 'head', side: 'head' }));
  expect(excess([...head, { block: 'control', side: 'base' }])).toBe(true);
  expect(excess([...head, { block: 'head', side: 'base' }])).toBe(false);
});

test('the recorded frame work must reproduce all three reported averages', () => {
  const sample = read(log, 'base');
  const raw = Array.from({ length: 300 }, (_, i) => `WORK ${i},1000000,1000000,1000000`).join('\n');
  expect(() => checkWork(raw, sample)).not.toThrow();
  expect(() => checkWork(raw.replace('1000000', '0'), sample)).toThrow();
  expect(() => checkWork('', sample)).toThrow();
});

test('the installed process check must return the complete block without a closing reason', () => {
  const pairs = Array.from({ length: 40 }, (_, i) => ({ index: i + 1 }));
  const marks = { looks: 40, load: false, unknown: false, closed: null, pairs: [1, 40] };
  expect(assignMarks(pairs, marks).filter((p: { marked: boolean }) => p.marked)).toHaveLength(2);
  for (const change of [{ looks: 39 }, { unknown: true }, { load: true }, { closed: 'void' }, { pairs: [0] },
    { pairs: [1, 1] }, { pairs: [1, 2, 3, 4, 5, 6, 7] }]) {
    expect(() => assignMarks(pairs, { ...marks, ...change })).toThrow(MarkedRun);
  }
});
