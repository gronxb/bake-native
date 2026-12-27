// The timed pairs of #1498. See README.md.
//   pairs.mjs trial|run android|ios <builds> <results> <row>...
//   pairs.mjs judge <results> [<words>]    the answer. The words (words.mjs) are needed for Android
//   pairs.mjs minutes [<trial results> <row>...] and pairs.mjs word    for run-android.sh, which starts Android
// <builds> has the folders old, new and planted of build.sh. Android rows: price wrapped arabic korean coins. iOS rows: arabic korean.
// Android needs SERIAL, API (the level that the device must have) and, for coins, FLING_JAR. iOS needs SIM, a booted simulator.
// trial: one observation of each side. It says that each works, how long it takes and whether a run fits, and no other number.
// run: 10 pairs of old and old give the spread and so the number of pairs, which is written down (plan.json) before anything else runs.
// Then 10 pairs of old and planted, which must be seen, then old and new. Nothing is repeated or dropped: a failure makes the run void.
// It prints no time of a page and no change. Only judge does, when it is known what ran beside each pair.
// Exit status: 0 done, or every row is ok; 1 void or not started; 4 judge: a row is above its limit or cannot be answered; 5 a run does not fit in a lease.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP, CODE, Invalid, observe, rows as judgeSwipes, TOOL, useCoins } from '../gate/android/frames.mjs';
import { counting, firstCommit } from '../text-mount/android.mjs';
import { besideLine, closedBy, judgedTwice, marksOf } from '../text-mount/beside.mjs';
import { turns } from './hold.mjs';
import { ROWS as TEXTS } from './page/rows.ts';
import {
  changesOf,
  CONTROL,
  median,
  PLANTED,
  planned,
  range,
  seen,
  spread,
  timeFor,
  TRIAL_MINUTES,
  verdict,
} from './pairs-math.mjs';
import { calm, looksOf, wordsOf } from './words.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SIDES = {
  old: 'ba70d1514e31b841428afc402b24a1084d6f7891',
  new: 'c43175552a7a0b49fdf7efac3bbb3bed4814b2e4',
  planted: '2f5a5ca299d89794af4276522b80ede79354a628',
};
/** The limit in %. */
export const LIMITS = { price: 1, wrapped: 1, arabic: 3, korean: 3, coins: 3 };
const TARGETS = { android: Object.keys(LIMITS), ios: ['arabic', 'korean'] };
const STARTS = 3; // of each page in one observation. The middle one counts
const WARM_UP = 4; // swipes, of frames.mjs
const TRIES = 3; // of a scroll whose swipe left the list standing, as in the #980 kit

/** Why this cannot run, or undefined. `read(side, file)` gives a file of a build, or undefined. */
export function problem(target, rows, read) {
  const unknown = rows.filter((row) => !TARGETS[target]?.includes(row));
  if (!rows.length || unknown.length || new Set(rows).size !== rows.length)
    return `rows for ${target}: ${TARGETS[target]?.join(' ')}`;
  for (const [side, commit] of Object.entries(SIDES)) {
    const found = read(side, `${target}-commit`)?.trim();
    if (found !== commit) return `${side} is ${found ?? 'not built'}, not ${commit}`;
    if (read(side, `${target}-pages.sha256`) !== read('old', `${target}-pages.sha256`))
      return `${side} has other pages than old`;
  }
}

/** The sides of pair `n` in the order they run: every second pair turns round. */
export const orderOf = (n, other) => (n % 2 ? [other, 'old'] : ['old', other]);

/** The lines of gate.py `launch` for one page: "text-<kind> BAKE_IOS_HYDRATED ...". */
export function iosStarts(said, kind) {
  const found = said
    .split('\n')
    .filter((line) => line.startsWith(`text-${kind} `))
    .map((line) =>
      Object.fromEntries(
        line
          .split(' ')
          .filter((part) => part.includes('='))
          .map((part) => part.split('=')),
      ),
    );
  return found.map((one) => {
    if (one.baked !== 'true' || one.viewsCreatedOnAdopt !== '0')
      throw new Error(`${kind}: the first screen was not taken over`);
    return { views: Number(one.viewsBeforeHermes), ms: Number(one.firstCommitMs) };
  });
}

/** One number of the starts of a page. `views` keeps how many views a page has, over all sides. */
export function mounted(kind, starts, views) {
  if (starts.length !== STARTS) throw new Error(`${kind}: ${starts.length} starts, not ${STARTS}`);
  for (const { views: count, ms } of starts) {
    if (!(count >= TEXTS[kind]) || !(ms > 0)) throw new Error(`${kind}: ${count} views, or no time`);
    if ((views[kind] ??= count) !== count) throw new Error(`${kind}: ${count} views, and ${views[kind]} before`);
  }
  return median(starts.map(({ ms }) => ms));
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function ios(builds) {
  const views = {};
  return async (side, rows) => {
    const pages = rows.flatMap((row) => Array(STARTS).fill(`text-${row}`));
    const program = `import sys; sys.path.insert(0, sys.argv[1]); import gate
gate.APPS["1498"] = ("BakeTextIOS.app", tuple(sys.argv[3:]), "cold-norrow", "BAKE_IOS_HYDRATED ", 30)
gate.launch("1498", sys.argv[2])`;
    const said = execFileSync('python3', ['-c', program, join(HERE, '../gate'), join(builds, side), ...pages], {
      encoding: 'utf8',
    });
    return Object.fromEntries(rows.map((row) => [row, mounted(row, iosStarts(said, row), views)]));
  };
}

function android(builds, wanted) {
  const { SERIAL: serial, API: api, FLING_JAR: jar } = process.env;
  if (!serial || !api) throw new Error('SERIAL and API are not set');
  // A tunnel that hangs ends the run too: nothing here takes 5 minutes.
  const adb = (...args) =>
    execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 5 * 60_000 });
  const shell = (command) => adb('shell', command);
  const level = shell('getprop ro.build.version.sdk').trim();
  if (level !== api) throw new Error(`the device has API ${level}, not ${api}`);
  if (wanted.includes('coins')) {
    if (!jar) throw new Error('FLING_JAR is not set');
    adb('push', jar, TOOL);
    useCoins(JSON.parse(readFileSync(join(builds, 'old', 'tickers.json'), 'utf8')).map((ticker) => ({ ticker })));
  }
  const height = Number(/\d+x(\d+)\s*$/.exec(shell('wm size').trim())[1]);
  const views = {};
  const open = async (page) => {
    shell(`am force-stop ${APP}`);
    adb('logcat', '-c');
    // The first screen of the build, not a frame that an earlier start saved.
    shell(
      `am start -W -n ${APP}/${CODE}.CatalogActivity --es BakeE2EClearFrames 1 --es BakeE2EClearScreen 1 --es open ${page}`,
    );
    for (let waited = 0; waited < 20_000; waited += 200) {
      const found = firstCommit(adb('logcat', '-d'));
      if (found) return found;
      await sleep(200);
    }
    throw new Error(`${page}: no first screen in 20 s`);
  };
  const scroll = async () => {
    for (let n = 1; ; n++) {
      await open('react/coin-list');
      await sleep(4000);
      const spent = [];
      const pid = shell(`pidof ${APP}`).trim();
      try {
        const swipes = await observe(counting(shell, pid, spent), sleep, height);
        if (spent.length !== swipes.length) throw new Error(`${spent.length} CPU times for ${swipes.length} swipes`);
        judgeSwipes(swipes); // one process, 60 Hz, and each swipe left the list coasting
        return spent.slice(WARM_UP).reduce((a, b) => a + b, 0);
      } catch (error) {
        if (!(error instanceof Invalid) || n === TRIES) throw error;
        console.log(`a swipe did not coast, try ${n}: ${error.message}`);
      }
    }
  };
  return async (side, rows) => {
    const apk = join(builds, side, 'text.apk');
    adb('install', '-r', apk);
    const path = /^package:(.+)$/m.exec(shell(`pm path ${APP}`))[1].trim();
    const sum = createHash('sha256').update(readFileSync(apk)).digest('hex');
    if (!shell(`sha256sum ${path}`).startsWith(sum)) throw new Error('another build is installed');
    if (!shell(`cmd package compile -m speed -f ${APP}`).includes('Success')) throw new Error('not compiled');
    const found = {};
    const texts = rows.filter((row) => row !== 'coins');
    if (texts.length) await open(`octane/text-${texts[0]}`); // the first start after an install counts for nothing
    const starts = Object.fromEntries(texts.map((row) => [row, []]));
    for (let n = 0; n < STARTS; n++)
      for (const row of texts) {
        starts[row].push(await open(`octane/text-${row}`));
        await sleep(500);
      }
    for (const row of texts) found[row] = mounted(row, starts[row], views);
    if (rows.includes('coins')) found.coins = await scroll();
    shell(`am force-stop ${APP}`);
    return found;
  };
}

const FREE = { now: () => 0, until: Infinity, rest: async () => {} };

/**
 * The whole run, without an answer. `observation(side, rows)` gives { row: ms }; `note(name, value)` keeps something, and fails when it is there.
 * `guard`: { now, until } in ms, and `rest()` before each pair. Gives what `judge` needs.
 */
export async function campaign(rows, observation, note, say, guard = FREE) {
  let slowest = 0; // ms of a pair
  let waited = 0; // ms of the merge queue's turns. They are not in the time limit: it is about our own work
  const pairsOf = async (kind, other, count, wanted) => {
    const pairs = [];
    for (let n = 0; n < count; n++) {
      const asked = guard.now();
      await guard.rest();
      const began = guard.now();
      waited += began - asked;
      if (began + slowest > guard.until + waited)
        throw new Error(`the time is over after ${n} of ${count} pairs of ${kind}`);
      const pair = { began };
      const sides =
        other === 'old' ? ['first', 'other'] : orderOf(n, 'other').map((side) => (side === 'old' ? 'first' : side));
      for (const side of sides) pair[side] = await observation(side === 'first' ? 'old' : other, wanted);
      pair.ended = guard.now();
      slowest = Math.max(slowest, pair.ended - began);
      pairs.push(pair);
      note(`${kind}-${String(n + 1).padStart(2, '0')}`, { ...pair, order: sides });
    }
    say(`${kind}: ${count} pairs`);
    return pairs;
  };
  const control = await pairsOf('control', 'old', CONTROL, rows);
  const plan = Object.fromEntries(rows.map((row) => [row, planned(changesOf(control, row), LIMITS[row])]));
  let open = rows.filter((row) => !plan[row].closed);
  // Before the planted side and the new side run, so no time of theirs decides about it.
  const most = Math.max(0, ...open.map((row) => plan[row].pairs));
  const needed = (PLANTED + most) * slowest;
  if (open.length && guard.now() + needed > guard.until + waited) {
    const minutes = (ms) => Math.ceil(ms / 60_000);
    const why = `CANNOT ANSWER (${PLANTED + most} more pairs need ${minutes(needed)} minutes, ${minutes(guard.until + waited - guard.now())} are left)`;
    for (const row of open) plan[row].closed = why;
    open = [];
  }
  note('plan', plan);
  const found = { plan, control, planted: [], compare: [] };
  if (open.length) found.planted = await pairsOf('planted', 'planted', PLANTED, open);
  open = open.filter((row) => seen(changesOf(found.planted, row), LIMITS[row]));
  // One number for all: the largest. More pairs than a row needs make its answer no looser.
  if (open.length)
    found.compare = await pairsOf('compare', 'new', Math.max(...open.map((row) => plan[row].pairs)), open);
  return found;
}

/**
 * The answer: { answers, lines }. `looksAt(pairs)` gives what was found beside each pair, see beside.mjs. A mark drops no pair: every step is judged
 * with all pairs and without the marked ones, and has to say the same. When it does not, or a row is closed, no line has its numbers.
 */
export function judge({ plan, control, planted, compare }, looksAt = (pairs) => pairs.map(() => [])) {
  const looks = looksAt([...control, ...planted, ...compare]);
  const lines = [besideLine(looks.flat())];
  const answers = {};
  const whole = marksOf(looks);
  // Load of ours, or a pair that nobody knows about, closes every row, wherever it was.
  const shut = whole.load || whole.unknown ? closedBy(whole, looks.length) : undefined;
  const marksIn = (start, count) => marksOf(looks.slice(start, start + count));
  const twice = (pairs, start, row, answerOf) =>
    judgedTwice(marksIn(start, pairs.length), pairs.length, (keep) => ({
      answer: answerOf(
        changesOf(
          pairs.filter((_, i) => keep(i + 1)),
          row,
        ),
      ),
    }));
  for (const row of Object.keys(plan)) {
    const limit = LIMITS[row];
    const marks = marksIn(0, control.length);
    const enough = planned(
      changesOf(
        control.filter((_, i) => !marks.pairs.includes(i + 1)),
        row,
      ),
      limit,
    );
    const pairs = compare.filter((pair) => row in pair.first);
    answers[row] =
      shut ??
      closedBy(marks, control.length) ??
      plan[row].closed ??
      enough.closed ??
      (pairs.length && enough.pairs > pairs.length
        ? `CANNOT ANSWER (without its marked pairs the control asks for ${enough.pairs} pairs)`
        : undefined);
    if (answers[row]) continue;
    const fault = twice(planted, control.length, row, (changes) => seen(changes, limit));
    if (fault.closed || !fault.all.answer) {
      answers[row] = fault.closed ?? 'CANNOT ANSWER (the planted fault is not seen)';
      continue;
    }
    const { closed, all } = twice(pairs, control.length + planted.length, row, (changes) => verdict(changes, limit));
    answers[row] = closed ?? all.answer;
    if (closed) continue;
    const said = (list) => {
      const { mean, low, high } = range(changesOf(list, row));
      return `${mean.toFixed(2)} % [${low.toFixed(2)}, ${high.toFixed(2)}], ${list.length} pairs`;
    };
    const ms = (side) => median(pairs.map((pair) => pair[side][row])).toFixed(2);
    lines.push(
      `${row}: spread of the control ${spread(changesOf(control, row)).toFixed(2)} %`,
      `${row}, planted: ${said(planted)}`,
      `${row}, old to new: ${ms('first')} -> ${ms('other')} ms, ${said(pairs)}`,
    );
  }
  for (const [row, answer] of Object.entries(answers)) lines.push(`== ${row} (limit ${LIMITS[row]} %): ${answer}`);
  return { answers, lines };
}

const json = (...path) => JSON.parse(readFileSync(join(...path), 'utf8'));

/** What a finished run kept. A void one has no answer, and nobody opens its files. */
export function keptIn(results) {
  const files = readdirSync(results).toSorted();
  if (!files.includes('done.json')) throw new Error('this run is not whole: it is void, and its numbers stay closed');
  const pairs = (kind) => files.filter((name) => name.startsWith(`${kind}-`)).map((name) => json(results, name));
  const { at, load, ...plan } = json(results, 'plan.json');
  return { plan, control: pairs('control'), planted: pairs('planted'), compare: pairs('compare') };
}

/** Waits up to 10 minutes for a new "quiet" about the machine of the emulator. */
async function waitForWord() {
  const end = Date.now() + 10 * 60_000;
  for (;;) {
    let text = '';
    try {
      text = readFileSync(process.env.WORDS, 'utf8');
    } catch {}
    if (calm(wordsOf(text), Date.now())) return console.log('the machine of the emulator: quiet');
    if (Date.now() > end) throw new Error('NOT STARTED: no new "quiet" about the machine of the emulator');
    await sleep(5000);
  }
}

async function main([mode, ...given]) {
  if (mode === 'word') return waitForWord();
  if (mode === 'minutes') {
    const [folder, ...rows] = given;
    const trial = folder && json(folder, 'trial.json');
    if (trial && trial.rows.join() !== rows.join()) throw new Error(`the trial was for: ${trial.rows.join(' ')}`);
    const { ok, limit, line } = trial ? timeFor(trial.seconds) : { ok: true, limit: TRIAL_MINUTES };
    console.log(ok ? limit : `DOES NOT FIT. ${line}`);
    if (!ok) process.exitCode = 5;
    return;
  }
  if (mode === 'judge' && given[0]) {
    const [results, words] = given;
    const { target } = json(results, 'done.json');
    if (target === 'android' && !words) throw new Error('the words about the machine of the emulator are missing');
    const said = words && wordsOf(readFileSync(words, 'utf8'));
    const { answers, lines } = judge(keptIn(results), said && ((pairs) => looksOf(pairs, said)));
    console.log(lines.join('\n'));
    if (Object.values(answers).some((answer) => answer !== 'ok')) process.exitCode = 4;
    return;
  }
  const [target, builds, results, ...rows] = given;
  if (!['trial', 'run'].includes(mode) || !results) throw new Error('see the first lines of this file');
  const read = (side, file) => {
    try {
      return readFileSync(join(builds, side, file), 'utf8');
    } catch {}
  };
  const why = problem(target, rows, read);
  if (why) throw new Error(why);
  const { UNTIL, HOLD, HOLD_MINE } = process.env;
  if (target === 'android' && !(Number(UNTIL) && HOLD && HOLD_MINE)) throw new Error('start it with run-android.sh');
  mkdirSync(results); // a run is never repeated in its folder
  const note = (name, value) =>
    writeFileSync(join(results, `${name}.json`), JSON.stringify({ ...value, at: Date.now(), load: loadavg()[0] }), {
      flag: 'wx',
    });
  const guard =
    target === 'ios'
      ? { ...FREE, now: Date.now }
      : {
          now: Date.now,
          until: Number(UNTIL) * 1000,
          rest: turns({
            hold: HOLD,
            looked: join(homedir(), '.merge-keeper/looked'),
            mine: HOLD_MINE,
            sleep,
            say: console.log,
          }),
        };
  const observe = target === 'ios' ? ios(builds) : android(builds, rows);
  if (mode === 'trial') {
    let slowest = 0;
    for (const side of Object.keys(SIDES)) {
      const start = Date.now();
      if (start > guard.until) throw new Error('the time of the trial is over');
      await observe(side, rows);
      const seconds = (Date.now() - start) / 1000;
      slowest = Math.max(slowest, seconds);
      console.log(`${side}: works, ${seconds.toFixed(0)} s`);
    }
    note('trial', { seconds: slowest, rows });
    const { ok, line } = timeFor(slowest);
    console.log(line);
    if (!ok) process.exitCode = 5;
    return;
  }
  try {
    await campaign(rows, observe, note, console.log, guard);
  } catch (error) {
    // Such as a tunnel that dropped. The message of a failed command has no time of a page in it.
    console.log(`VOID: ${String(error.message).split('\n')[0].slice(0, 300)}`);
    process.exitCode = 1;
    return;
  }
  note('done', { target });
  console.log('whole. The answer comes from: pairs.mjs judge');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
