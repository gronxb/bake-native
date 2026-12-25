import { expect, test } from 'vitest';
import { counting, densityOf, firstCommit, mainCpu, perUpdate, rowsPassed, textsIn } from './android.mjs';
import { UPDATE, updatedText } from './page/rows.ts';

const LINE = 'I BakeNative: firstCommit=8123 views=2003 visited=2004 hostCalls=9000 layoutMs=70.1 firstCommitMs=93.25';

test('the first mount is read from the one line of the host', () => {
  expect(firstCommit(`x\n${LINE}\r\ny\n`)).toEqual({ views: 2003, ms: 93.25 });
  expect(firstCommit('D BakeNative: first frame committed\n')).toBeUndefined();
  expect(() => firstCommit(`${LINE}\n${LINE}\n`)).toThrow('2 first screens');
});

test('the CPU time runs from before the swipe to the first read after it', () => {
  let ns = 5e6;
  const asked: string[] = [];
  const spent: number[] = [];
  const shell = counting(
    (command: string) => {
      asked.push(command);
      ns += 2e6;
      return command.startsWith('cat /proc/7/task/7/schedstat; ') ? `${ns} 1 2\nsaid\n` : 'said\n';
    },
    '7',
    spent,
  );
  const read = 'cat /proc/uptime; dumpsys gfxinfo app framestats';
  const said = [read, 'CLASSPATH=x app_process / Fling 1 2 3', read, read, 'app_process / Screen'].map(shell);
  expect(said).toEqual(Array(5).fill('said\n'));
  expect(spent).toEqual([2]);
  expect(asked.filter((command) => command.includes('schedstat'))).toHaveLength(2);
});

test('a device without that number ends the run', () => {
  expect(() => counting(() => 'cat: No such file\nx', '7', [])('app_process / Fling')).toThrow('no CPU time');
});

test('one update is the CPU time of all updates, divided', () => {
  const last = `<node text="${updatedText(UPDATE.times, 0)}"/>`;
  expect(perUpdate([100, 100 + 7 * UPDATE.times, 101 + 7 * UPDATE.times], last)).toBe(7);
  expect(() => perUpdate([100, 520, 521], `<node text="${updatedText(1, 0)}"/>`)).toThrow('not on the screen');
  expect(() => perUpdate([100, 520, 620], last)).toThrow('still worked');
  expect(mainCpu(() => '5000000 1 2\n', '7')).toBe(5);
  expect(() => mainCpu(() => 'No such file', '7')).toThrow('no CPU time');
});

test('the rows that a measured swipe passed come from the positions of the list', () => {
  const density = densityOf('Physical density: 480\r\nOverride density: 420\r\n');
  expect(density).toBe(2.625);
  const rowPx = 48 * density; // 126
  const swipes = [0, 0, 0, 0, 1260, 1261, -1260].map((way) => ({ from: 5000, to: 5000 + way }));
  // The four swipes to warm up do not count, and a row that is passed in part does.
  expect(rowsPassed(swipes, rowPx)).toEqual([10, 11, 10]);
  expect(() => densityOf('Error')).toThrow('no density');
});

test('the texts are read from the window dump', () => {
  expect(textsIn('  BakeNativeRootView{a1 V.E...... 0,0-1080,2280} gateTexts=22\n    x')).toBe(22);
  expect(() => textsIn('BakeNativeRootView{a1}')).toThrow('no gateTexts');
});
