import { expect, test } from 'vitest';
import { counting, firstCommit } from './android.mjs';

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
