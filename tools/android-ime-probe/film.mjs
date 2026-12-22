// For film.sh: film.mjs <span ms> <scale>. stdin: one pts_time:<s> for each picture that differs from the one before.
// Prints the time of each picture after the first change, as at normal speed.
import { readFileSync } from 'node:fs';

const [span, scale] = process.argv.slice(2).map(Number);
const times = (readFileSync(0, 'utf8').match(/[0-9.]+(?=\s|$)/g) ?? []).map((s) => Number(s) * 1000);
// Picture 1 is the still page before the input.
const start = times[1];
if (start === undefined) {
  console.log('FAIL: nothing moved in the film');
  process.exitCode = 1;
} else {
  const shown = times.slice(1).filter((time) => time - start <= span);
  console.log(
    `picture 1: before. ${shown.map((time, i) => `${i + 2}: ${Math.round((time - start) / scale)} ms`).join(', ')}`,
  );
}
