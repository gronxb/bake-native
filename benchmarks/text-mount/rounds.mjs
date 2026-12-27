// One row of text-mount in several leases: rounds of main, main, new, and in every second round the planted side. See rules-514.md.
//   rounds.mjs lease <plan.json> <number> <results>   one lease, on one boot. It prints how far it is and never a time
//   rounds.mjs judge <plan.json> <results> [--decided]    the answer. It refuses while a lease is missing. What ran beside a lease comes
//                                                     first. The numbers come only when judgedTwice of beside.mjs lets them. --decided is for after the audit's decision
// The plan: { "kind": "remount", "page": "text-label-remount", "rounds": 48, "leases": 2, "sides": { "main": <out>, "new": <out>, "planted": <out> } },
// with folders of build.sh. The rounds and the leases are fixed in it before the first lease: the first lease copies it, and later ones have to have the same.
// "plantedCosts": false is for a page without planted work beside others that have it: its planted side has to stay at +3 % or below.
// Rows of several plans may follow each other on one boot, each with its own results folder.
// lease needs SERIAL and FLING_JAR, as run.py does, and LANES: the list of the lanes on this machine, see beside.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { alarmed, besideLine, judgedTwice, lastLook, marksOf, printed, watcher } from './beside.mjs';
import { onlyKnown } from './host-processes.mjs';
import { judge, orderOf } from './round-math.mjs';

export const START_MIB = 34_000; // free space before a lease
export const STOP_MIB = 31_000; // and before each round
const METRIC = { mount: 'firstCommitMs', update: 'updateMs', keep: 'updateMs', remount: 'remountMs' };
const ANDROID = fileURLToPath(new URL('./android.mjs', import.meta.url));

export const freeMib = () => {
  const { bavail, bsize } = statfsSync(homedir());
  return Math.floor((bavail * bsize) / 2 ** 20);
};

export function checkedPlan(plan) {
  const { kind, page, rounds, leases, sides, plantedCosts = true } = plan;
  if (!METRIC[kind]) throw new Error(`kind ${kind}: only ${Object.keys(METRIC).join(' ')}`);
  if (!new RegExp(`^text-[a-z]+-${kind}$`).test(page)) throw new Error(`${page} is no page of ${kind}`);
  if (
    !Number.isInteger(leases) ||
    leases < 1 ||
    !Number.isInteger(rounds) ||
    rounds % (6 * leases) ||
    rounds < 12 * leases
  )
    throw new Error(
      'the rounds of a lease are a multiple of 6, and at least 12: each side then runs as often first, second and third',
    );
  if (typeof plantedCosts !== 'boolean') throw new Error('plantedCosts is true or false');
  for (const side of ['main', 'new', 'planted']) if (!sides?.[side]) throw new Error(`no ${side} side`);
  return plan;
}

/** The time in the line that android.mjs prints for the page. */
export function timeOf(plan, said) {
  const found = new RegExp(`^${plan.page} (?:.* )?${METRIC[plan.kind]}=([\\d.]+(?:e-?\\d+)?)(?: |$)`, 'gm');
  const times = [...said.matchAll(found)].map(([, ms]) => Number(ms));
  if (times.length !== 1 || !(times[0] > 0)) throw new Error(`${times.length} times of ${plan.page}, not one`);
  return times[0];
}

/** Runs one lease. It writes a line for each finished round, and stops at the first thing that goes wrong: a round is whole or it is not there. */
export function lease(plan, { run, free, load, boot, known, beside, write, say, rounds = plan.rounds / plan.leases }) {
  const first = boot();
  const start = free();
  write({ boot: first, free: start, load: load() });
  let finished = 0;
  const seen = [];
  let watching = false;
  const looked = (look = beside) => {
    const found = look();
    seen.push(...found);
    return found.length ? { beside: found } : {};
  };
  try {
    if (start < START_MIB) throw new Error(`${start} MiB free before the lease, it needs ${START_MIB}`);
    known();
    beside(); // the first look only remembers. It can wait, so the space is read again
    if (free() < START_MIB) throw new Error(`the lease needs ${START_MIB} MiB free, also after the wait`);
    watching = true;
    for (; finished < rounds; finished++) {
      const [space, busy] = [free(), load()];
      if (space < STOP_MIB) throw new Error(`${space} MiB free, the limit is ${STOP_MIB}`);
      const times = {};
      for (const [i, side] of orderOf(finished).entries()) {
        if (i) beside(true); // between two sides: an agent that came and went is not missed
        times[side] = timeOf(plan, run(side, finished));
      }
      if (boot() !== first) throw new Error('another boot');
      write({ round: finished, load: busy, free: space, times, ...looked() });
      say(`round ${finished + 1} of ${rounds} done`);
    }
  } catch (error) {
    // The round that broke off has no line of its own, so what ran beside it is written here.
    const last = watching ? looked(() => lastLook(beside)) : {};
    if (watching) say(besideLine(seen));
    write({
      end: 'broke off',
      finished,
      reason: String(error.message).slice(-2000),
      free: free(),
      ...last,
    });
    say(`BROKE OFF after ${finished} whole rounds: ${String(error.message).slice(-500)}`);
    return false;
  }
  say(besideLine(seen));
  write({ end: 'whole', finished, free: free() });
  return true;
}

/** The finished rounds of each lease. It throws while a lease has not run or still runs, so nobody sees a range before the last one. */
export function finishedRounds(plan, texts) {
  return texts.map((text, i) => {
    const lines =
      text === undefined
        ? []
        : text
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
    if (!lines.at(-1)?.end)
      throw new Error(`lease ${i + 1} of ${plan.leases} has not ended: no answer before the last one`);
    return lines.filter((line) => line.times).map((line) => line.times);
  });
}

/** What ran beside each lease, of all its lines. It stands before the answer. */
export function besideOf(texts) {
  const found = texts.map((text) =>
    text
      .trim()
      .split('\n')
      .flatMap((line) => JSON.parse(line).beside ?? []),
  );
  return {
    line: found.map((one, i) => `lease ${i + 1}: ${besideLine(one)}`).join('\n'),
    alarm: found.some(alarmed),
  };
}

/** The marks of all leases, with the rounds counted on from lease to lease. A lease marks no round of the next one. */
export function marksOfAll(texts) {
  const marks = { pairs: [], load: false, unknown: false };
  let before = 0;
  for (const text of texts) {
    const lines = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const looks = lines.filter((line) => line.times || line.end).map((line) => line.beside ?? []);
    const whole = lines.filter((line) => line.times).length;
    const own = marksOf(looks);
    marks.pairs.push(...own.pairs.filter((pair) => pair <= whole).map((pair) => before + pair));
    marks.load ||= own.load;
    marks.unknown ||= own.unknown;
    before += whole;
  }
  return marks;
}

/** The answer with all rounds, and without the marked ones. Fewer rounds than planned are void only when it is not the marks that take them away. */
export function answerOf(plan, texts) {
  const leases = finishedRounds(plan, texts);
  const starts = leases.map((_, i) => leases.slice(0, i).flat().length);
  return judgedTwice(marksOfAll(texts), leases.flat().length, (keep) => {
    const kept = leases.map((rounds, i) => rounds.filter((_, n) => keep(starts[i] + n + 1)));
    return judge(kept, plan.rounds - (leases.flat().length - kept.flat().length), plan.plantedCosts);
  });
}

const percent = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;
export function report(plan, { answer, whole, parts }) {
  const line = (name, sums) =>
    `${name}: ${Object.entries(sums)
      .map(([side, { change, low, high }]) => `${side} ${percent(change)} % [${percent(low)}, ${percent(high)}]`)
      .join(', ')}`;
  return [
    `${plan.page} ${METRIC[plan.kind]}: ${answer}`,
    ...(whole
      ? [line('all rounds', whole), ...parts.map((part, i) => line(`lease ${i + 1}, decides nothing alone`, part))]
      : []),
  ].join('\n');
}

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function main(given) {
  const decided = given.includes('--decided');
  const [action, planFile, ...rest] = given.filter((word) => word !== '--decided');
  if (!(action === 'lease' && rest.length === 2) && !(action === 'judge' && rest.length === 1))
    throw new Error('see the first lines of this file');
  const plan = checkedPlan(JSON.parse(readFileSync(planFile, 'utf8')));
  const results = resolve(rest.at(-1));
  const file = (number) => join(results, `lease-${number}.jsonl`);
  const kept = join(results, 'plan.json');
  if (action === 'judge') {
    if (readFileSync(kept, 'utf8') !== JSON.stringify(plan, null, 1)) throw new Error('not the plan of the leases');
    const texts = Array.from({ length: plan.leases }, (_, i) =>
      existsSync(file(i + 1)) ? readFileSync(file(i + 1), 'utf8') : undefined,
    );
    const rounds = finishedRounds(plan, texts); // it throws while a lease is missing
    const { line } = besideOf(texts);
    const { closed, all, said } = decided
      ? { all: judge(rounds, plan.rounds, plan.plantedCosts), said: 'opened by the decision of the audit' }
      : answerOf(plan, texts);
    const numbers = () => `${said}\n${report(plan, all)}`;
    console.log(
      printed({ line: closed ? `${line}\n${closed}` : line, alarm: !!closed, decided, file: results, numbers }),
    );
    return;
  }
  const number = Number(rest[0]);
  if (!Number.isInteger(number) || number < 1 || number > plan.leases)
    throw new Error(`lease ${rest[0]}: the plan has ${plan.leases}`);
  const { SERIAL, FLING_JAR, LANES } = process.env;
  if (!SERIAL || !FLING_JAR || !LANES) throw new Error('SERIAL, FLING_JAR or LANES is not set');
  const blocks = plan.kind === 'remount' ? readFileSync(join(plan.sides.main, 'blocks'), 'utf8').trim() : '1';
  const built = {};
  for (const [side, out] of Object.entries(plan.sides)) {
    built[side] = {
      commit: readFileSync(join(out, 'commit'), 'utf8').trim(),
      apk: sha(join(out, 'text.apk')),
    };
    for (const name of ['blocks', 'android-pages.sha256'])
      if (readFileSync(join(out, name), 'utf8') !== readFileSync(join(plan.sides.main, name), 'utf8'))
        throw new Error(`${side} has other pages: ${name}`);
  }
  mkdirSync(results, { recursive: true });
  // Written by the first lease, and the same for all: the numbers of rounds and leases, and the builds.
  for (const [path, text] of [
    [kept, JSON.stringify(plan, null, 1)],
    [join(results, 'built.json'), JSON.stringify(built, null, 1)],
  ]) {
    if (!existsSync(path)) writeFileSync(path, text);
    else if (readFileSync(path, 'utf8') !== text)
      throw new Error(`${path} is another one: a plan does not change after the first lease`);
  }
  if (existsSync(file(number))) throw new Error(`lease ${number} has run already`);
  writeFileSync(file(number), '', { flag: 'wx' });
  const done = lease(plan, {
    free: freeMib,
    known: onlyKnown,
    beside: watcher(LANES),
    load: () => loadavg()[0],
    boot: () =>
      execFileSync('adb', ['-s', SERIAL, 'shell', 'cat /proc/sys/kernel/random/boot_id'], {
        encoding: 'utf8',
      }).trim(),
    write: (line) => appendFileSync(file(number), JSON.stringify(line) + '\n'),
    say: (line) => console.log(`${new Date().toISOString()} ${line}`),
    run: (side, round) => {
      const out = plan.sides[side === 'main1' || side === 'main2' ? 'main' : side];
      const env = {
        ...process.env,
        REMOUNT_BLOCKS: blocks,
        ...(round < 2 && { GATE_PICTURE: join(results, `lease-${number}-${side}`) }),
      };
      return execFileSync('node', [ANDROID, plan.kind, SERIAL, join(out, 'text.apk'), FLING_JAR, plan.page], {
        encoding: 'utf8',
        env,
        maxBuffer: 1 << 26,
      });
    },
  });
  if (!done) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
