// Test only (#785): where does the list stand after every swipe? No verdict, only the numbers.
//   node probes/785/list.ts <serial> <output folder>
// Three rounds: the swipes of device.ts (250 ms), slow swipes (1000 ms), and 250 ms again. Each round
// starts the app, swipes on six times and then back until row 0 is whole, at most 20 times.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [serial, out] = process.argv.slice(2);
if (!serial || !out) throw new Error('usage: node probes/785/list.ts <serial> <output folder>');
const APP = 'com.bakenative.examples.brownfield';
const ACTIVITY = `${APP}/.Compose785Activity`;
mkdirSync(out, { recursive: true });
const log = join(out, 'list.txt');
writeFileSync(log, '');
const say = (line: string) => {
  console.log(line);
  appendFileSync(log, `${line}\n`);
};
const adb = (...args: string[]): Buffer =>
  execFileSync('adb', ['-s', serial, ...args], { maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Row {
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  whole: boolean;
  seen: number;
}
const rows = (): Row[] =>
  [
    ...adb('shell', 'dumpsys', 'activity', ACTIVITY)
      .toString()
      .matchAll(/CARD\|row (\d+)\|(-?\d+)\|(-?\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)/g),
  ]
    .map((found) => {
      const [row, x, y, width, height, seenWidth, seen] = found.slice(1).map(Number);
      return { row, x, y, width, height, seen, whole: height > 0 && seenWidth === width && seen === height };
    })
    .sort((a, b) => a.y - b.y);
const text = (list: Row[]) => list.map((r) => `${r.row}@${r.y}${r.whole ? '' : `(${r.seen}/${r.height})`}`).join(' ');
const picture = (name: string) => writeFileSync(join(out, `${name}.png`), adb('exec-out', 'screencap', '-p'));

async function swipe(name: string, back: boolean, ms: number) {
  const before = rows();
  const whole = before.filter((r) => r.whole);
  if (whole.length < 2) return say(`${name}: ${whole.length} whole rows: ${text(before)}`);
  const middle = (r: Row) => r.y + (r.height >> 1);
  const [top, bottom] = [middle(whole[0]), middle(whole[whole.length - 1])];
  const [from, to] = back ? [top, bottom] : [bottom, top];
  const x = String(whole[0].x + (whole[0].width >> 1));
  adb('shell', 'input', 'swipe', x, String(from), x, String(to), String(ms));
  await sleep(700);
  const after = rows();
  await sleep(500);
  const rest = rows();
  say(
    `${name}: ${from} -> ${to} in ${ms} ms: ${text(after)}${text(rest) === text(after) ? '' : ` | later ${text(rest)}`}`,
  );
}

for (const [round, ms] of [250, 1000, 250].entries()) {
  adb('shell', 'am', 'force-stop', APP);
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-W', '-n', ACTIVITY);
  await sleep(3000);
  say(`round ${round + 1}, ${ms} ms, start: ${text(rows())}`);
  for (let i = 1; i <= 6; i++) await swipe(`on ${i}`, false, ms);
  picture(`${round + 1}-on`);
  let i = 0;
  while (i < 20 && !rows().some((r) => r.row === 0 && r.whole)) await swipe(`back ${++i}`, true, ms);
  await sleep(2000);
  say(`round ${round + 1}, end after ${i} swipes back: ${text(rows())}`);
  picture(`${round + 1}-back`);
  writeFileSync(join(out, `${round + 1}.log`), adb('logcat', '-d'));
}
