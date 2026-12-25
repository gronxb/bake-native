// node chance.mjs <control>.json   Whether the judged run may start: the chance that the whole table gets an answer within 120 rounds.
// node chance.mjs --selftest
// Method, fixed before the control-only run:
// - Data: 30 rounds of `main` against `main` with the judged run's own program, calls and passes. So the noise between program runs and the noise inside them
//   are both in the values as they will be; nothing is scaled and nothing is assumed about their shares.
// - A made-up judged run is drawn from these rounds: whole rounds (rows that are loud together stay together), in blocks of 5 that follow each other in the data
//   (a slow spell over several rounds stays one). Nothing is centered: a shift between two equal programs counts against the control.
// - It is looked at as the judged run is, and it ends at the first look (30, 45, ... 120 rounds) where the control of every row that needs one is good.
// - The table is answered when that happens and when, at that look, the 13 default repaint and scroll rows are quiet enough to show the planted 6 us:
//   the range of (control - main) lies within -3..+3 us. For the 13 named rows this cannot be known before: the head draws them in another way than `main`.
// - 2,000 made-up runs. The start needs 90 %. The 95 % range of a median comes from its order numbers here; the self-test compares it with the script's bootstrap.
// - Below 90 % (Audit, 25 Dec): rows are left out, the loudest first (the widest half width at 120 rounds, of the rows whose control fails in any made-up run),
//   at most 4, until the rest reaches 90 %. Only named rows; every row with an absolute limit is a named one. Never a default row: when one of those is too
//   loud, the rest does not reach 90 % and nothing starts. A row left out stops no look and gets no verdict. The choice is written to <control>.left.json.
// - For each row under 90 % at 120 rounds: the first number of rounds (up to 960) at which this row alone would reach 90 %, drawn from the same 30 rounds.
import { readFileSync, writeFileSync } from 'node:fs';
import { LAST, LOOKS, alone, good, middle, range } from './control.mjs';
export const NEEDED = 90;
const RUNS = 2000, BLOCK = 5, OUT = 4;
const order = (d) => { const s = Float64Array.from(d).sort(), n = s.length, h = 0.98 * Math.sqrt(n), at = (x) => s[Math.min(n - 1, Math.max(0, Math.round(x)))]; return { lo: at(n / 2 - h - 0.5), hi: at(n / 2 + h - 0.5) }; };
const shows = (row) => /^(repaint|scroll).*, default, /.test(row), quiet = (c) => c.lo >= -3 && c.hi <= 3;
let seed = 11; const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const draw = (from, n) => { const pick = []; while (pick.length < n) { const first = random(from); for (let i = 0; i < BLOCK && pick.length < n; i++) pick.push((first + i) % from); } return pick; };
function chance(rounds, runs = RUNS) {
  seed = 11;
  const need = Object.keys(rounds[0].before).filter((row) => !alone(row, middle(rounds.map((r) => r.before[row]))));
  const d = need.map((row) => rounds.map((r) => (r.control[row] / r.before[row] - 1) * 100)), us = need.map((row) => shows(row) && rounds.map((r) => r.control[row] - r.before[row]));
  const answers = (i, pick) => good(order(pick.map((p) => d[i][p])));
  const share = (n) => (n / runs) * 100;
  // Of each made-up run and look: the rows whose control is not good, and the default rows that are too loud for the planted 6 us.
  const last = need.map(() => 0), half = need.map(() => []), left = [], drawn = [];
  for (let k = 0; k < runs; k++) {
    const pick = draw(rounds.length, LAST);
    drawn.push(LOOKS.map((n) => { const first = pick.slice(0, n), bad = new Set(), loud = new Set();
      need.forEach((_, i) => { const c = order(first.map((p) => d[i][p])); if (!good(c)) bad.add(i); if (n === LAST) half[i].push((c.hi - c.lo) / 2); if (us[i] && !quiet(order(first.map((p) => us[i][p])))) loud.add(i); });
      return { bad, loud }; }));
    const { bad } = drawn[k].at(-1); need.forEach((_, i) => { if (!bad.has(i)) last[i]++; }); left.push(bad.size);
  }
  const table = (out) => { const byLook = LOOKS.map(() => 0), loud = need.map(() => 0);
    for (const looks of drawn) { const look = looks.findIndex(({ bad }) => [...bad].every((i) => out.includes(i))), at = looks.at(look); at.loud.forEach((i) => loud[i]++); if (look >= 0 && !at.loud.size) for (let j = look; j < LOOKS.length; j++) byLook[j]++; }
    return { all: byLook.map(share), loud }; };
  const widths = half.map(middle), out = [], may = need.map((_, i) => i).filter((i) => need[i].includes(', named, ') && last[i] < runs).sort((x, y) => widths[y] - widths[x]);
  const whole = table([]), steps = [whole.all.at(-1)]; let rest = whole;
  while (rest.all.at(-1) < NEEDED && out.length < Math.min(OUT, may.length)) { out.push(may[out.length]); rest = table(out); steps.push(rest.all.at(-1)); }
  const start = rest.all.at(-1) >= NEEDED;
  const rows = need.map((row, i) => { let rounds90 = share(last[i]) >= NEEDED ? LAST : null;
    for (let n = LAST + 30; rounds90 === null && n <= 960; n += 30) { let ok = 0; for (let k = 0; k < 200; k++) if (answers(i, draw(rounds.length, n))) ok++; if (ok >= 180) rounds90 = n; }
    return { row, half: widths[i], chance: share(last[i]), loud: us[i] ? share(whole.loud[i]) : null, rounds90 }; });
  return { need, rows, all: whole.all, left: middle(left), start, steps, rest: rest.all, out: out.map((i) => ({ row: need[i], half: +widths[i].toFixed(2) })) };
}
if (process.argv[2] === '--selftest') {
  let wrong = 0, state = 5; const part = () => (state = (state * 48271) % 2147483647) / 2147483647, normal = () => Math.sqrt(-2 * Math.log(part())) * Math.cos(2 * Math.PI * part());
  const make = (spread, extra = () => 0) => Array.from({ length: 30 }, (_, i) => { const before = {}, control = {}; for (let k = 0; k < 46; k++) { const row = `row ${k}`; before[row] = 100; control[row] = 100 * (1 + (spread(k) * normal()) / 100) + extra(i, k); } before['press, named, url 2000'] = 400; control['press, named, url 2000'] = 900; return { before, control }; });
  const named = 'scroll, named, latin 200', plain = 'click, default, latin 200', called = (rounds, from, to) => rounds.map((r) => Object.fromEntries(Object.entries(r).map(([side, rows]) => [side, Object.fromEntries(Object.entries(rows).map(([row, us]) => [from.includes(row) ? to(row) : row, us]))])));
  const cases = [
    ['all rows quiet (1 %)', make(() => 1), (c) => c.all.at(-1) > 99 && c.need.length === 46 && c.start && !c.out.length],
    ['one row far too loud (30 %)', make((k) => (k === 7 ? 30 : 1)), (c) => c.all.at(-1) < 1 && c.rows[7].chance < 1 && c.rows[8].chance > 99],
    ['one named row too loud: starts without it', called(make((k) => (k === 7 ? 30 : 1)), ['row 7'], () => named), (c) => c.start && c.out.length === 1 && c.out[0].row === named && c.rest.at(-1) > 99],
    ['one default row too loud: no start', called(make((k) => (k === 7 ? 30 : 1)), ['row 7'], () => plain), (c) => !c.start && !c.out.some((r) => r.row === plain)],
    ['one named and one default row too loud: no start', called(make((k) => (k === 7 || k === 8 ? 30 : 1)), ['row 7', 'row 8'], (row) => (row === 'row 7' ? named : plain)), (c) => !c.start],
    ['four named rows too loud: starts without them', called(make((k) => (k < 4 ? 30 + k : 1)), ['row 0', 'row 1', 'row 2', 'row 3'], (row) => 'click, named, ' + row), (c) => c.start && c.out.length === 4 && c.out[0].half >= c.out[3].half],
    ['five named rows too loud: no start', called(make((k) => (k < 5 ? 30 : 1)), ['row 0', 'row 1', 'row 2', 'row 3', 'row 4'], (row) => 'click, named, ' + row), (c) => !c.start && c.out.length === 4],
    ['all rows loud (20 %)', make(() => 20), (c) => c.all.at(-1) < 1],
    ['a slow spell of 4 rounds in quiet rows', make(() => 1, (i) => (i >= 10 && i < 14 ? 80 : 0)), (c) => c.all.at(-1) > 90],
    ['half of the rounds slow', make(() => 1, (i) => (i < 15 ? 40 : 0)), (c) => c.all.at(-1) < NEEDED / 2],
    ['two equal programs 4 % apart', make(() => 1, () => 4), (c) => c.all.at(-1) < 1 && c.rows[0].rounds90 === null],
    ['one row that needs more than 120 rounds (evenly spread over +-12 %)', make((k) => (k === 7 ? 0 : 1), (i, k) => (k === 7 ? (((i * 7) % 30) - 14.5) / 14.5 * 12 : 0)), (c) => c.all.at(-1) < NEEDED && c.rows[7].rounds90 > LAST && c.rows[8].rounds90 === LAST],
    ['a long default repaint: quiet in %, too loud for 6 us', make(() => 1).map((r, i) => ({ before: { ...r.before, 'repaint, default, latin 10000': 4000 }, control: { ...r.control, 'repaint, default, latin 10000': 4000 + ((i * 7) % 11 - 5) * 20 } })), (c) => !c.start && c.all.at(-1) < NEEDED && c.rows.at(-1).chance > 99],
  ];
  for (const [name, rounds, right] of cases) { const c = chance(rounds, 200), ok = right(c); if (!ok) wrong++; console.log(`${ok ? 'ok   ' : 'WRONG'} ${name}: whole table ${c.all.map((x) => x.toFixed(0)).join(' ')} %, ${c.start ? `start, ${c.out.length} rows left out` : 'NO START'}`); }
  // The quick range against the bootstrap of the judged run, on noise of several sizes and lengths.
  let far = 0, sum = 0, n = 0; for (const length of [30, 60, 120]) for (let k = 0; k < 25; k++) { const d = Array.from({ length }, () => 3 * normal()), a = order(d), b = range(d); const q = (a.hi - a.lo) / (b.hi - b.lo); sum += q; n++; far = Math.max(far, Math.abs(q - 1)); }
  const same = Math.abs(sum / n - 1) < 0.05; if (!same) wrong++; console.log(`${same ? 'ok   ' : 'WRONG'} the quick range is ${(sum / n * 100).toFixed(1)} % as wide as the bootstrap's on average, at most ${(far * 100).toFixed(0)} % apart`);
  console.log(`${cases.length + 1} cases, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
}
const rounds = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (rounds.length !== 30 || rounds.some((r) => r.new || r.plant || !r.before || !r.control)) { console.log('NO START: this is no control-only run of 30 rounds'); process.exit(2); }
const c = chance(rounds);
console.log(`| Row | half width at ${LAST} rounds | chance that its control is good there | too loud for the planted 6 us | rounds it needs alone for ${NEEDED} % |\n|---|---|---|---|---|`);
for (const r of c.rows.toSorted((a, b) => a.chance - b.chance || b.half - a.half)) console.log(`| ${r.row} | ${r.half.toFixed(2)} | ${r.chance.toFixed(1)} % | ${r.loud === null ? '-' : r.loud.toFixed(1) + ' %'} | ${r.rounds90 === null ? 'more than 960' : r.rounds90 === LAST ? `${LAST} or fewer` : r.rounds90} |`);
console.log(`whole table (${c.need.length} rows with a control): ${LOOKS.map((n, i) => `by ${n} rounds ${c.all[i].toFixed(1)} %`).join(', ')}; rows whose control is not good after ${LAST}, median: ${c.left}`);
if (c.out.length) console.log(`left out, the loudest first: ${c.out.map((r, i) => `"${r.row}" (half width ${r.half}; then ${c.steps[i + 1].toFixed(1)} %)`).join(', ')}`);
if (c.start) writeFileSync(process.argv[2].replace(/\.json$/, '.left.json'), JSON.stringify(c.out));
const now = c.rest.at(-1).toFixed(1); console.log(c.start ? `START ALLOWED: ${now} % is at least ${NEEDED} %, ${c.out.length} rows left out` : `NO START: ${now} % is below ${NEEDED} %, also without ${c.out.length} named rows`); process.exit(c.start ? 0 : 3);
