import { expect, test } from 'vitest';
import { counting, firstCommit, framesOf, lastText, mainCpu, perUpdate } from './android.mjs';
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

test('each update page has a last text of its own', () => {
  const times: [number, number, number] = [0, 60, 60];
  for (const page of ['text-boxes-update', 'text-spans-update']) {
    expect(perUpdate(times, '<node text="step 60 of 60"/>', lastText(page))).toBe(1);
    expect(() => perUpdate(times, '<node text="step 59 of 60"/>', lastText(page))).toThrow('not on the screen');
  }
});

test('every update needs a frame of its own', () => {
  const said = (frames: number) => `Stats since: 1ns\nTotal frames rendered: ${frames}\nJanky frames: 2 (3%)\n`;
  expect(framesOf(said(UPDATE.times))).toBe(60);
  expect(() => framesOf(said(UPDATE.times - 1))).toThrow('59 frames for 60 updates');
  expect(() => framesOf('No process found')).toThrow('no frames');
});

test('one update is the CPU time of all updates, divided', () => {
  const text = lastText('text-wrapped-update');
  expect(text).toBe(updatedText(UPDATE.times, 0));
  const last = `<node text="${text}"/>`;
  expect(perUpdate([100, 100 + 7 * UPDATE.times, 101 + 7 * UPDATE.times], last, text)).toBe(7);
  expect(() => perUpdate([100, 520, 521], `<node text="${updatedText(1, 0)}"/>`, text)).toThrow('not on the screen');
  expect(perUpdate([100, 100 + 7 * UPDATE.times, 101 + 7 * UPDATE.times], '<node text="a b"/>', 'a b')).toBe(7);
  expect(() => perUpdate([100, 520, 620], last, text)).toThrow('still worked');
  expect(mainCpu(() => '5000000 1 2\n', '7')).toBe(5);
  expect(() => mainCpu(() => 'No such file', '7')).toThrow('no CPU time');
});
