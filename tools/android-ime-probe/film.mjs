// For film.sh.
//   film.mjs <span ms> <scale>              stdin: one pts_time:<s> for each picture that differs from the one before.
//                                           Prints the time of each picture after the first change, as at normal speed.
//   film.mjs covered|gap <file> <first> <last>  for how many ms the pictures <first> to <last> were on the screen:
//                                           the keyboard covers the field, or there is empty space where it was.
import { readFileSync } from 'node:fs';

if (process.argv[2] === 'covered' || process.argv[2] === 'gap') {
  const [file, first, last] = [process.argv[3], Number(process.argv[4]), Number(process.argv[5])];
  const at = new Map(
    [...readFileSync(file, 'utf8').matchAll(/(\d+): (\d+) ms/g)].map((m) => [Number(m[1]), Number(m[2])]),
  );
  if (!(first <= last) || ![first, last, last + 1].every((picture) => at.has(picture))) {
    console.log(`FAIL: ${file} needs the pictures ${first} to ${last + 1}, the first one in which it is over`);
    process.exit(1);
  }
  // A picture stays on the screen until the next one.
  console.log(
    `${file}: ${process.argv[2]} for ${at.get(last + 1) - at.get(first)} ms, from ${at.get(first)} to ${at.get(last + 1)} ms`,
  );
  process.exit();
}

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
