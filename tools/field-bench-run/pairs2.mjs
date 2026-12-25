// The second judged run of #1049: main, main again (control) and the new program, in turning order. The rules are in rules.md.
// Each round ends with a fourth program: the new one with 6 us more per frame in the paint code. The run has to see that, or it counts for nothing.
// node pairs2.mjs <out> <main> <new> <plant> [--stub]   Rounds only in the gaps of DevDiskLRU (gaps.mjs). `--selftest`: the verdicts on made-up rounds.
// node pairs2.mjs <out> <main> --control-only [--stub]   30 rounds of main against main, no other program. For chance.mjs, which decides whether the judged run may start.
// `--left-out=<file>`: the rows that chance.mjs left out before this run. They are measured and printed, stop no look and get no verdict.
// `--stub`: no bench program, each one is a pause of 1 s with made-up times; for the gaps, the watch and the end of a run.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { FIRST, LAST, STEP, alone, good, middle, range } from './control.mjs';
import { inGaps, readTask } from './gaps.mjs';
import { readAll, say, selftest, strangers } from './ours.mjs';
const dir = 'C:\\scratch\\runs\\field-bench\\', [out, main, fresh, plant] = process.argv.slice(2);
const stub = process.argv.includes('--stub'), self = process.argv.includes('--selftest');
const only = process.argv.includes('--control-only');
// The planted cost in us, the range that counts as seen, and the rows that have to show it.
const PLANT = 6, SEEN = [3, 9], ENOUGH = 20, TEXTS = ['latin 20', 'latin 200', 'korean 20', 'area 50 lines', 'url 2000', 'latin 10000', 'korean 10000'];
const SHOW = ['default', 'named'].flatMap((kind) => TEXTS.flatMap((text) => ['repaint', ...(text.endsWith(' 20') ? [] : ['scroll']), ...(text.startsWith('area') ? ['repaint with the lines in view'] : [])].map((what) => `${what}, ${kind}, ${text}`)));
const sides = [['before', main], ['control', main], ...(only ? [] : [['new', fresh]])];
const program = (exe) => (execFileSync('cmd', ['/d', '/c', 'start', '/b', '/wait', '/high', '/affinity', '100', dir + exe + '\\field_bench.exe', 'judge', ...(exe === plant ? ['plant'] : [])], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PATH: 'C:\\src\\bn-hermes-artifacts\\windows\\x64;' + process.env.PATH } }));
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const run = (exe) => stub ? (pause(1000), Object.fromEntries(SHOW.map((row) => [row, 40 + Math.random() / 10 + (exe === plant ? PLANT : 0)]))) : measured(program(exe), exe === plant);
// The frames that a row has to have, of all four passes. The planted program does no clicks beside one a pass.
const PRESS = { 'latin 20': 800, 'latin 200': 800, 'korean 20': 800, 'area 50 lines': 400, 'url 2000': 200, 'latin 10000': 160, 'korean 10000': 160 }, CLICK = { ...PRESS, 'url 2000': 800 };
const frames = (row, plants) => { const [what, , text] = row.split(', '); return what === 'press' ? PRESS[text] : what === 'click' ? (plants ? 4 : CLICK[text]) : 1600; };
const measured = (text, plants) => { const r = JSON.parse(text); if (String(r.window) !== '400,300') throw new Error(`the bench window is ${r.window}, not 400 x 300`); const rows = Object.keys(r.us), off = rows.filter((row) => r.calls[row] !== frames(row, plants)); if (rows.length !== 54 || off.length) throw new Error(`${rows.length} rows, ${off.length} with another number of frames`); return r.us; };
const percent = (rounds, name, row) => range(rounds.map((r) => (r[name][row] / r.before[row] - 1) * 100));
const micros = (rounds, name, row) => range(rounds.map((r) => r[name][row] - r.before[row]));
const leftFile = process.argv.find((a) => a.startsWith('--left-out='))?.slice(11), leftOut = new Map((leftFile ? JSON.parse(readFileSync(dir + leftFile, 'utf8')) : []).map((r) => [r.row, r.half]));
if (leftOut.size > 4 || [...leftOut.keys()].some((row) => !row.includes(', named, '))) { console.log('NOT STARTED: at most 4 rows, all of a named font, can be left out'); process.exit(44); }
const base = (rounds, row) => middle(rounds.map((r) => r.before[row]));
const bad = (rounds) => Object.keys(rounds[0].before).filter((row) => !leftOut.has(row) && !alone(row, base(rounds, row)) && !good(percent(rounds, 'control', row)));
function verdict(rounds, row) {
  const c = percent(rounds, 'control', row), n = percent(rounds, 'new', row), u = micros(rounds, 'new', row), b = base(rounds, row), own = middle(rounds.map((r) => r.new[row]));
  const v = alone(row, b) ? (own > 1000 ? 'NOT PASSED: above 1 ms' : own > 2 * b ? "PASS, but more than twice main's time: name it" : 'PASS')
    : !good(c) ? 'CANNOT ANSWER: control'
    : /^press, named, (latin 20|latin 200|korean 20|area 50 lines)$/.test(row) ? (u.hi <= 500 ? 'PASS: at most 0.5 ms more' : 'NOT PASSED: above 0.5 ms more')
    : n.hi <= 3 ? 'PASS'
    : /^(scroll|repaint with the lines in view), named, area 50 lines$/.test(row) && u.hi <= 5 ? 'PASS: at most 5 us more'
    : 'NOT PASSED: above +3 %';
  return { row, b, own, c, n, u, v };
}
// The planted program against the new one, by the same `verdict`. The control is main's own, as a share of the row.
const planted = (rounds) => rounds.map((r) => ({ before: r.new, new: r.plant, control: Object.fromEntries(Object.keys(r.new).map((row) => [row, r.new[row] * (r.control[row] / r.before[row])])) }));
// The size alone decides: a row can be so long that 6 us is rightly under its limit. The row's own verdict is only printed beside it.
const seen = (rounds, row) => { const r = verdict(planted(rounds), row), { lo, hi } = r.u; return { ...r, word: lo >= SEEN[0] && hi <= SEEN[1] ? 'SEEN' : lo <= PLANT && PLANT <= hi ? 'CANNOT ANSWER' : 'NOT SEEN' }; };
// Why the whole run counts for nothing, or ''. A loud row alone does not void it.
const voids = (words) => { const n = words.filter((w) => w === 'SEEN').length; return words.includes('NOT SEEN') ? 'the range of a row leaves out the planted 6 us' : n < ENOUGH ? `only ${n} of ${words.length} rows show the planted slowdown, ${ENOUGH} are needed` : ''; };
// The head's verdict of a row, after the plant: a row that is too loud to show 6 us cannot answer, whatever its own rule says.
const final = (v, word, row) => leftOut.has(row) ? `NOT MEASURED, too loud (half width ${leftOut.get(row)} in the control-only run)` : word === 'CANNOT ANSWER' ? 'CANNOT ANSWER: too loud for the planted 6 us' : v;
// The load, a record only: how much of the processor time since the last read was busy, in all and without processor 8, where the bench runs.
// Windows' own counters for each processor, read in this process.
const OWN = 8, counters = () => cpus().map(({ times: t }) => ({ busy: t.user + t.nice + t.sys, all: t.user + t.nice + t.sys + t.idle }));
const busy = (from, to) => { const part = (use) => { let b = 0, a = 0; to.forEach((c, i) => { if (use(i)) { b += c.busy - from[i].busy; a += c.all - from[i].all; } }); return a ? +((b / a) * 100).toFixed(2) : null; }; return { all: part(() => true), others: part((i) => i !== OWN) }; };
if (self) {
  const made = (row, add, noise = 0.005, b = 10) => { const w = (i, k) => 1 + noise * (((i * 7 + k * 5) % 11) / 5 - 1); return Array.from({ length: 30 }, (_, i) => ({ before: { [row]: b * w(i, 0) }, control: { [row]: b * w(i, 1) }, new: { [row]: (b + add) * w(i, 2) } })); };
  const cases = [['repaint, default, latin 20', 0.1, 0.005, 10, 'PASS'], ['repaint, default, latin 20', 0.6, 0.005, 10, 'NOT PASSED: above +3 %'], ['repaint, default, latin 20', 0, 0.2, 10, 'CANNOT ANSWER: control'],
    ['scroll, named, area 50 lines', 3, 0.005, 15, 'PASS: at most 5 us more'], ['scroll, named, area 50 lines', 6, 0.005, 15, 'NOT PASSED: above +3 %'], ['scroll, default, area 50 lines', 3, 0.005, 15, 'NOT PASSED: above +3 %'],
    ['press, named, latin 20', 300, 0.005, 85, 'PASS: at most 0.5 ms more'], ['press, named, latin 20', 600, 0.005, 85, 'NOT PASSED: above 0.5 ms more'], ['press, default, latin 20', 300, 0.005, 85, 'NOT PASSED: above +3 %'],
    ['press, named, url 2000', 100, 0.005, 300, 'PASS'], ['press, named, url 2000', 800, 0.005, 300, 'NOT PASSED: above 1 ms'], ['press, named, url 2000', 400, 0.2, 300, "PASS, but more than twice main's time: name it"], ['press, named, latin 10000', -400, 0.005, 1400, 'PASS'], ['press, named, latin 10000', 100, 0.005, 1400, 'NOT PASSED: above +3 %']];
  let wrong = 0; for (const [row, add, noise, b, want] of cases) { const got = verdict(made(row, add, noise, b), row).v; if (got !== want) { wrong++; console.log('WRONG', row, add, got, 'want', want); } }
  // A row that was left out: a bad control stops no look, and it gets no verdict; the same row without that does both.
  { const row = 'click, named, latin 200', loud = made(row, 0, 0.2); const plain = [bad(loud).length, verdict(loud, row).v]; leftOut.set(row, 2.5); const without = [bad(loud).length, final(verdict(loud, row).v, undefined, row)]; leftOut.delete(row);
    if (plain.join() !== '1,CANNOT ANSWER: control' || without.join() !== '0,NOT MEASURED, too loud (half width 2.5 in the control-only run)') { wrong++; console.log('WRONG left out', plain, without); } }
  // The load: 12 processors, only the bench's one is busy; then another one is half busy too.
  const none = Array.from({ length: 12 }, () => ({ busy: 0, all: 0 })), after = (work) => none.map((_, i) => ({ busy: work[i] ?? 0, all: 1000 }));
  for (const [work, all, others] of [[{ 8: 1000 }, 8.33, 0], [{ 8: 1000, 3: 500 }, 12.5, 4.55]]) { const got = busy(none, after(work)); if (got.all !== all || got.others !== others) { wrong++; console.log('WRONG load', got); } }
  // The plant: seen at its size; not seen when the paint code did not run or when it shows half or double; no answer when the range is too wide but holds 6 us.
  const plants = [[6, 0.005, 'SEEN'], [0, 0.005, 'NOT SEEN'], [2, 0.005, 'NOT SEEN'], [12, 0.005, 'NOT SEEN'], [6, 0.3, 'CANNOT ANSWER'], [6, 0.2, 'CANNOT ANSWER']];
  for (const row of SHOW) for (const [add, noise, want] of plants) { const got = seen(made(row, 1, noise, 40).map((r, i) => ({ ...r, plant: { [row]: r.new[row] + add * (1 + noise * ((i % 5) / 2 - 1)) + 40 * noise * (((i * 3) % 7) / 3 - 1) } })), row); if (got.word !== want) { wrong++; console.log('WRONG', row, add, noise, got); } }
  // Whole runs: every row quiet with 6 us, then some rows changed. A loud plant with a quiet control is the case of one loud row.
  const whole = (change) => { const parts = SHOW.map((row, k) => { const [add, loud, control, b = 40] = change(row, k) ?? [6, 0, 0.005]; return made(row, b === 40 ? 1 : 0, control, b).map((r, i) => ({ ...r, plant: { [row]: r.new[row] + add + loud * (((i * 7) % 11) / 5 - 1) } })); });
    const rounds = parts[0].map((_, i) => Object.fromEntries(['before', 'control', 'new', 'plant'].map((side) => [side, Object.assign({}, ...parts.map((p) => p[i][side]))])));
    const words = SHOW.map((row) => seen(rounds, row).word); return { words, why: voids(words), plant: (row) => seen(rounds, row).v, v: (row) => final(verdict(rounds, row).v, words[SHOW.indexOf(row)], row) }; };
  const area = 'scroll, named, area 50 lines', long = 'scroll, named, latin 10000', LOUD = [6, 30, 0.005], count = (w, word) => w.words.filter((x) => x === word).length;
  const runs = [
    ['all quiet', () => null, (w) => !w.why && count(w, 'SEEN') === 26 && w.v(area).startsWith('PASS')],
    ['one loud row', (row) => row === area && LOUD, (w) => !w.why && count(w, 'SEEN') === 25 && w.v(area).startsWith('CANNOT ANSWER') && w.v(long).startsWith('PASS')],
    ['one loud long named row', (row) => row === long && LOUD, (w) => !w.why && w.v(long).startsWith('CANNOT ANSWER') && w.v(area).startsWith('PASS')],
    ['a quiet row at 0 us', (row) => row === area && [0, 0, 0.005], (w) => w.why.startsWith('the range of a row')],
    ['a quiet long named row at 0 us', (row) => row === long && [0, 0, 0.005], (w) => w.why.startsWith('the range of a row')],
    ['one loud row and a quiet one at 0 us', (row) => row === area ? LOUD : row === long && [0, 0, 0.005], (w) => w.why.startsWith('the range of a row')],
    ['20 rows seen, 6 loud', (row, k) => k < 6 && LOUD, (w) => !w.why && count(w, 'SEEN') === 20],
    ['19 rows seen, 7 loud', (row, k) => k < 7 && LOUD, (w) => w.why.startsWith('only 19 of 26') && count(w, 'SEEN') === 19],
    ['a wide row that leaves out 6 us', (row) => row === area && [-20, 12, 0.005], (w) => w.why.startsWith('the range of a row')],
    ['a row of 400 us, where 6 us is under its limit', (row) => row === 'repaint, default, latin 20' && [6, 0, 0.0005, 400], (w) => !w.why && count(w, 'SEEN') === 26 && w.plant('repaint, default, latin 20') === 'PASS'],
    ['the same plant in a row of 40 us', () => null, (w) => w.plant('repaint, default, latin 20').startsWith('NOT PASSED')],
    ['one row with a bad control', (row, k) => k === 0 && [6, 0, 0.2], (w) => !w.why && w.v(SHOW[0]).startsWith('CANNOT ANSWER')],
  ];
  for (const [name, change, right] of runs) { const w = whole((row, k) => change(row, k) || null); const ok = right(w); if (!ok) { wrong++; console.log('WRONG', name, w.why, w.words.join(), w.v(area), w.v(long)); } console.log(`${ok ? 'ok   ' : 'WRONG'} ${name}: ${count(w, 'SEEN')} SEEN, ${count(w, 'CANNOT ANSWER')} CANNOT ANSWER, ${count(w, 'NOT SEEN')} NOT SEEN -> ${w.why || 'the run counts'}`); }
  const lists = selftest(); wrong += lists.wrong;
  console.log(`${lists.count} made-up lists of processes, ${cases.length} made-up rows, ${runs.length} made-up runs and ${SHOW.length * plants.length} made-up plants, ${wrong} wrong`); process.exit(wrong ? 1 : 0);
}
const file = dir + out + '.json';
if (existsSync(file)) { console.log(`NOT STARTED: ${file} exists`); process.exit(42); }
const flag = dir + out + '.front';
spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', dir + 'front.ps1', '-Flag', flag, '-Parent', String(process.pid), ...(stub ? ['-Stub'] : [])], { stdio: 'ignore', windowsHide: true }).unref();
for (const end = Date.now() + 20000; !existsSync(flag + '.ready'); ) { if (Date.now() > end) { console.log('NOT STARTED: nothing watches the front window'); process.exit(43); } await new Promise((r) => setTimeout(r, 100)); }
const load = []; let last = counters();
const readLoad = () => { const now = counters(); const got = busy(last, now); last = now; return got; };
const rounds = [], armed = flag + '.armed', on = flag + '.on'; let gap = 0;
const ended = () => { if (existsSync(flag)) { console.log(`STOPPED after ${rounds.length} whole rounds, NOT MEASURED: ${readFileSync(flag, 'utf8').trim()}`); process.exit(4); } };
const each = (exe) => { let us; try { us = run(exe); } catch (e) { if (!existsSync(flag)) throw e; } ended(); return us; }; // The watcher ends the program that runs.
const sleep = async (ms) => { for (const end = Date.now() + ms; Date.now() < end; ) { ended(); await new Promise((r) => setTimeout(r, Math.min(500, Math.max(1, end - Date.now())))); } };
const report = (what) => console.log(`${new Date().toTimeString().slice(0, 8)} ${what}`);
try {
  await inGaps({
    now: Date.now, sleep, readTask: () => { const task = readTask(); report(`the task's next start is ${new Date(task.next).toTimeString().slice(0, 8)}`); return task; },
    disarm: () => rmSync(armed, { force: true }),
    arm: async () => {
      // Before the first pair, in the gap itself, so that the task's own programs are gone: nothing of ours runs that is not on the list of ours.mjs.
      if (!gap) { const why = say(strangers(readAll(), process.pid)); report(why || 'our processes: only what is on the list'); if (why && !stub) { console.log('NOT STARTED: see the line above'); process.exit(10); } }
      writeFileSync(armed, String(++gap)); for (const end = Date.now() + 10000; !(existsSync(on) && readFileSync(on, 'utf8').trim() === String(gap)); ) { ended(); if (Date.now() > end) throw new Error('nothing watches the front window'); await sleep(50); }
    },
    // Never counted and never looked at: the times are thrown away here.
    warmUp: () => { for (const exe of only ? [main] : [main, fresh, plant]) each(exe); readLoad(); report(`gap ${gap}: warm-up done, not counted`); },
    round: () => {
      const order = [...sides]; for (let k = 0; k < rounds.length % sides.length; k++) order.push(order.shift());
      const round = {}; for (const [name, exe] of order) round[name] = each(exe);
      if (!only) round.plant = each(plant); // Always last, so the order of the three judged programs stays as it was.
      rounds.push(round); writeFileSync(file, JSON.stringify(rounds));
      load.push({ round: rounds.length, gap, end: new Date().toTimeString().slice(0, 8), ...readLoad() }); writeFileSync(dir + out + '.load.json', load.map((l) => JSON.stringify(l)).join('\n')); // Stops and drops nothing.
      if (only) return rounds.length >= FIRST; // No look at anything: chance.mjs reads the file afterwards.
      if (rounds.length < FIRST || (rounds.length - FIRST) % STEP) return false;
      // Only the control is looked at here, never the new program.
      const left = bad(rounds); report(`${rounds.length} rounds: the control of ${left.length} rows is not good yet`);
      return !left.length || rounds.length >= LAST;
    },
  });
} catch (e) { console.log(`STOPPED after ${rounds.length} whole rounds, NOT MEASURED: ${e.message}`); process.exit(6); }
const s = (x, d) => (x >= 0 ? '+' : '') + x.toFixed(d), count = {};
const most = load.reduce((a, b) => (b.others > a.others ? b : a)); console.log(`load beside processor ${OWN}, a record only: median ${middle(load.map((l) => l.others)).toFixed(1)} % of the other processors busy, most ${most.others} % in round ${most.round} (${most.end}); every round is in ${out}.load.json`);
if (only) { console.log(`${rounds.length} rounds of main against main, for chance.mjs`); process.exit(0); }
const shown = SHOW.map((row) => seen(rounds, row)), why = voids(shown.map((r) => r.word)), words = new Map(shown.map((r) => [r.row, r.word]));
for (const r of shown) console.log(`plant, ${r.row}: ${s(r.u.m, 2)} us (${s(r.u.lo, 2)}..${s(r.u.hi, 2)}) for ${PLANT} us planted, ${s(r.n.m, 1)} % (${s(r.n.lo, 1)}..${s(r.n.hi, 1)}) -> ${r.word}. Beside it, the rule of the row says "${r.v}"`);
if (why) { console.log(`${rounds.length} rounds: ${why}, so the RUN COUNTS FOR NOTHING. No row is printed.`); process.exit(7); }
console.log('| Row | main us | new us | new - main % | new - main us | control % | plant | verdict |\n|---|---|---|---|---|---|---|---|');
for (const row of Object.keys(rounds[0].before)) { const r = verdict(rounds, row), word = words.get(row); r.v = final(r.v, word, row); const k = r.v.split(/[:,]/)[0]; count[k] = (count[k] ?? 0) + 1;
  console.log(`| ${row} | ${r.b.toFixed(1)} | ${r.own.toFixed(1)} | ${s(r.n.m, 1)} (${s(r.n.lo, 1)}..${s(r.n.hi, 1)}) | ${s(r.u.m, 2)} (${s(r.u.lo, 2)}..${s(r.u.hi, 2)}) | ${s(r.c.m, 1)} (${s(r.c.lo, 1)}..${s(r.c.hi, 1)}) | ${word ?? '-'} | ${r.v} |`); }
console.log(`${rounds.length} rounds`, count);
