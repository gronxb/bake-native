// The timed pairs of #1498. See README.md.
//   pairs.mjs trial|run android|ios <builds> <results> <row>...
// <builds> has the folders old, new and planted of build.sh. Android rows: price wrapped arabic korean coins. iOS rows: arabic korean.
// Android needs SERIAL, API (the level that the device must have) and, for coins, FLING_JAR. iOS needs SIM, a booted simulator.
// trial: one observation of each side. It says that each works and how long it takes, and no other number.
// run: 10 pairs of old and old give the spread and so the number of pairs, which is written down (plan.json) before anything else runs.
// Then 10 pairs of old and planted, which must be seen, then old and new. Nothing is repeated or dropped: a failure ends the run.
// Exit status: 0 every row is ok; 1 it broke off; 4 a row is above its limit or cannot be answered.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP, CODE, Invalid, observe, rows as judgeSwipes, TOOL, useCoins } from '../gate/android/frames.mjs';
import { counting, firstCommit } from '../text-mount/android.mjs';
import { ROWS as TEXTS } from './page/rows.ts';
import { changesOf, CONTROL, median, PLANTED, planned, range, seen, spread, verdict } from './pairs-math.mjs';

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
    if (!(count >= TEXTS[kind]) || !(ms > 0)) throw new Error(`${kind}: ${count} views in ${ms} ms`);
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
  const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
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

/** The whole run. `observation(side, rows)` gives { row: ms }; `note(name, value)` keeps something, and fails when it is there. */
export async function campaign(rows, observation, note, say) {
  const pairsOf = async (kind, other, count, wanted) => {
    const pairs = [];
    for (let n = 0; n < count; n++) {
      const pair = {};
      const sides =
        other === 'old' ? ['first', 'other'] : orderOf(n, 'other').map((side) => (side === 'old' ? 'first' : side));
      for (const side of sides) pair[side] = await observation(side === 'first' ? 'old' : other, wanted);
      pairs.push(pair);
      note(`${kind}-${String(n + 1).padStart(2, '0')}`, { ...pair, order: sides });
    }
    return pairs;
  };
  const control = await pairsOf('control', 'old', CONTROL, rows);
  const plan = Object.fromEntries(rows.map((row) => [row, planned(changesOf(control, row), LIMITS[row])]));
  note('plan', plan);
  const answers = {};
  for (const row of rows) {
    say(`${row}: spread ${spread(changesOf(control, row)).toFixed(2)} %, ${plan[row].pairs ?? 'no'} pairs`);
    if (plan[row].closed) answers[row] = plan[row].closed;
  }
  const open = () => rows.filter((row) => !answers[row]);
  if (open().length) {
    const planted = await pairsOf('planted', 'planted', PLANTED, open());
    for (const row of open()) {
      const { mean, low, high } = range(changesOf(planted, row));
      say(`${row}, planted: ${mean.toFixed(2)} % [${low.toFixed(2)}, ${high.toFixed(2)}]`);
      if (!seen(changesOf(planted, row), LIMITS[row])) answers[row] = 'CANNOT ANSWER (the planted fault is not seen)';
    }
  }
  const last = open();
  if (last.length) {
    // One number for all: the largest. More pairs than a row needs make its answer no looser.
    const pairs = await pairsOf('compare', 'new', Math.max(...last.map((row) => plan[row].pairs)), last);
    for (const row of last) {
      const changes = changesOf(pairs, row);
      const { mean, low, high } = range(changes);
      const ms = (side) => median(pairs.map((pair) => pair[side][row])).toFixed(2);
      say(
        `${row}, old to new: ${ms('first')} -> ${ms('other')} ms, ${mean.toFixed(2)} % [${low.toFixed(2)}, ${high.toFixed(2)}], ${pairs.length} pairs`,
      );
      answers[row] = verdict(changes, LIMITS[row]);
    }
  }
  for (const row of rows) say(`== ${row} (limit ${LIMITS[row]} %): ${answers[row]}`);
  note('answers', answers);
  return answers;
}

async function main([mode, target, builds, results, ...rows]) {
  if (!['trial', 'run'].includes(mode) || !results)
    throw new Error('pairs.mjs trial|run android|ios <builds> <results> <row>...');
  const read = (side, file) => {
    try {
      return readFileSync(join(builds, side, file), 'utf8');
    } catch {}
  };
  const why = problem(target, rows, read);
  if (why) throw new Error(why);
  mkdirSync(results); // a run is never repeated in its folder
  const observe = target === 'ios' ? ios(builds) : android(builds, rows);
  const began = Date.now();
  if (mode === 'trial') {
    for (const side of Object.keys(SIDES)) {
      const start = Date.now();
      await observe(side, rows);
      console.log(`${side}: works, ${((Date.now() - start) / 1000).toFixed(0)} s`);
    }
    return;
  }
  const say = (line) => {
    console.log(line);
    appendFileSync(join(results, 'said.txt'), `${line}\n`);
  };
  const note = (name, value) =>
    writeFileSync(join(results, `${name}.json`), JSON.stringify({ ...value, at: Date.now(), load: loadavg()[0] }), {
      flag: 'wx',
    });
  const answers = await campaign(rows, observe, note, say);
  console.log(`${((Date.now() - began) / 60_000).toFixed(0)} minutes`);
  if (Object.values(answers).some((answer) => answer !== 'ok')) process.exitCode = 4;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main(process.argv.slice(2));
