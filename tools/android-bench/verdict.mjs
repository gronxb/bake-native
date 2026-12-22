// adb logcat -d -s TextBench | node verdict.mjs   One answer for each row, by the limits in TextBench.kt.
import fs from 'node:fs';
const rows = { control: new Map(), change: new Map() };
const text = fs.readFileSync(0, 'utf8');
for (const m of text.matchAll(/BENCH (control|change) +(.+?) +pairs=(\d+) .*?median=([-+.\d]+)% range95=([-+.\d]+)\.\.([-+.\d]+)%/g))
  rows[m[1]].set(m[2], { pairs: +m[3], median: +m[4], low: +m[5], high: +m[6] });
let bad = 0;
for (const [name, c] of rows.control) {
  const n = rows.change.get(name);
  const noise = c.high - c.low;
  const answer = !n ? 'NO ROW' : noise > 3 || Math.abs(c.median) > 1 ? 'cannot answer' : n.median > 3 ? 'TOO SLOW' : 'ok';
  if (answer !== 'ok') bad++;
  const f = (r) => (r ? `${r.median.toFixed(2)}% [${r.low.toFixed(2)}, ${r.high.toFixed(2)}]` : '-');
  console.log(`${answer.padEnd(14)} ${name.padEnd(40)} base/base ${f(c)}   base/change ${f(n)}`);
}
if (rows.control.size !== 11 || !text.includes('BENCH done')) (bad++, console.log(`NOT COMPLETE: ${rows.control.size} of 11 rows`));
process.exit(bad ? 1 : 0);
