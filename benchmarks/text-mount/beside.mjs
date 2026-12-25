// Did something of ours run beside a timed row? Read only between two pairs or rounds, as the load is, and never inside one.
//   beside.mjs look <state.json> <lanes>    for run.py and other scripts: one line, all that was seen since the first look with this state
//   beside.mjs marks <state.json> <pairs>    for a script that looks once before the first pair and once after each: { "pairs": [the marked ones],
//                                         "load", "unknown", "loadFrom": its first pair or 0, "looks", "closed": why nobody may see a number, or null }. See marksOf and judgedTwice
//   beside.mjs starts <state.json> <side>...    how many starts of standing services fell in each side, see standing.mjs. The sides in the order in which
//                                         they ran last before look 1, 2, ...; the order begins again after the last one
// It sees two things, and each one misses what the other sees:
//   - our own processes that started since the last look and still run. A command that starts and ends inside a pair is not there.
//   - the time of the last change of each lane's session file. An agent that wakes writes to it, also when its commands are over.
//     Only the last entry shows, so the time is read after each pair and not once at the end.
// <lanes> has a line for each lane on the machine: "<short name> <absolute path of its session file>". Each lane names its own file, and the lane that
// times is on the list too: its own agent can wake beside its row. Nothing else is looked at: no folder is searched and no file is opened. The list stays on the machine that measures, like the filled host-processes.txt.
// A LANE'S OWN WATCH CAN WAKE IT DURING A LEASE: a monitor, a timer, a watched pull request or a message. So before a lease the lane that times asks
// every lane to end its watches and timers, and its start line names the lanes that answered.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isLoad, LIST, ours, patternsOf, processesOf } from './host-processes.mjs';
import { serviceOf, servicesOf, SERVICES, startsLine } from './standing.mjs';

/** The lanes of the list. An empty list is an error: then nobody would be watched. */
export function lanesOf(text) {
  const lanes = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [, name, file] = /^(\S+)\s+(.+)$/.exec(line) ?? [];
      if (!file || !isAbsolute(file) || /[*?]/.test(file))
        throw new Error('a line of the lanes is not "<short name> <absolute path>"');
      return { name, file };
    });
  if (!lanes.length) throw new Error('the list of lanes is empty');
  if (new Set(lanes.map(({ name }) => name)).size !== lanes.length) throw new Error('a lane is on the list twice');
  return lanes;
}

/** The names of a program's parents, the nearest first, without a path or an argument. `ps`: the lines of `ps -axo pid=,ppid=,comm=`. */
export function parentsOf(parent, ps) {
  const all = new Map(
    [...ps.matchAll(/^ *(\d+) +(\d+) +(.+?) *$/gm)].map(([, pid, up, path]) => [pid, { up, name: basename(path) }]),
  );
  const names = [];
  for (let pid = String(parent); pid !== '0' && names.length < 20; pid = all.get(pid).up) {
    if (!all.has(pid)) return [...names, `gone (${pid})`];
    names.push(all.get(pid).name);
  }
  return names;
}

const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour12: false });

/**
 * What is new between two looks. `before` and `now`: { at, files: { lane: ms }, processes: [{ key, name, listed }] }.
 * A process on the list of known programs is told apart, since a second one of them may be harmless.
 */
export function newSince(before, now) {
  const known = new Set(before.processes.map(({ key }) => key));
  return [
    ...Object.entries(now.files)
      .filter(([lane, ms]) => ms !== before.files[lane])
      .map(([lane, ms]) => ({ lane, at: clock(ms) })),
    ...now.processes
      .filter(({ key }) => !known.has(key))
      .map(({ name, listed, since, load, service, parents }) => ({
        process: name,
        at: since,
        listed,
        ...(load && { load }),
        ...(service && { service }),
        ...(parents && { parents }),
      })),
  ];
}

/**
 * The state of the machine now. It names no path, no session and no argument of a command. A process that would mark also says which programs started it,
 * see parentsOf. `names` is asked once in a look, also for a program that ran before. A parent can be a program of the owner's: the state stays on the machine, and no line that is printed has it.
 */
export function look({ lanes, patterns, services = [], ps, names, time = (file) => statSync(file).mtimeMs, user, self }) {
  const files = {};
  for (const { name, file } of lanes)
    try {
      files[name] = time(file);
    } catch {
      throw new Error(`the session file of ${name} cannot be read`); // without its path
    }
  const all = processesOf(ps());
  let running;
  const processes = ours(all, { user, self }).map((one) => {
    const { pid, since, command } = one;
    if (!since) throw new Error('ps does not say when a process started');
    const listed = patterns.some((pattern) => pattern.test(command));
    const load = isLoad(command, listed);
    const service = load ? {} : serviceOf(one, all, services);
    return {
      key: `${pid} ${since}`,
      since: since.slice(11, 19),
      name: basename(command.split(' ')[0]),
      listed,
      load,
      ...service,
      ...((load || (!listed && !service.service)) && { parents: parentsOf(one.parent, (running ??= names())) }),
    };
  });
  return { files, processes };
}

const ps = () =>
  execFileSync('ps', ['-axo', 'pid=,ppid=,user=,lstart=,args='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 1 << 26,
  });

/** Without an answer the parents are "gone", and the row goes on. */
export const running = () => spawnSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout ?? '';

const state = (lanes) =>
  look({
    lanes: lanesOf(readFileSync(lanes, 'utf8')),
    patterns: patternsOf(readFileSync(LIST, 'utf8')),
    services: existsSync(SERVICES) ? servicesOf(readFileSync(SERVICES, 'utf8')) : [],
    ps,
    names: running,
    user: userInfo().username,
    self: process.pid,
  });

/** A function that gives what is new since its last call. The first call gives nothing. */
export function watcher(lanes, now = () => state(lanes)) {
  let before;
  return () => {
    const at = now();
    const found = before ? newSince(before, at) : [];
    before = at;
    return found;
  };
}

/** The look after a run that broke off. When it fails too, that is said, and the first error stays the reason. */
export function lastLook(beside) {
  try {
    return beside();
  } catch {
    return [{ unknown: true }];
  }
}

/** A look of before this rule did not write `load`: then the name of the program says it. */
const heavy = (one) => one.load ?? (!!one.process && isLoad(one.process, one.listed));
/** Something ran that is not on the list, or a device started, or nobody knows. A process of a known program alone is no alarm, and neither is a start of a standing service. */
const alarm = (one) => (!one.listed && !one.service) || heavy(one);
export const alarmed = (found) => found.some(alarm);

export const MOST_MARKED = 0.15; // of the pairs; with more of them the row cannot answer

/**
 * The rule of the audit of 2026-12-25. `looks`: what was found after pair 1, 2, ... of one lease. A look marks the pair before it. A process still
 * ran when it was seen, so it marks the next pair too, and no later one: when it stays, it is there for both sides of each later pair, and the
 * control shows whether it disturbs. What ran before the first pair marks nothing: the look before it only remembers.
 * `load`: a build, a test, an install or a device ran, which makes the row void. `unknown`: a look failed.
 */
export function marksOf(looks) {
  const pairs = new Set();
  looks.forEach((found, i) => {
    if (found.some(alarm)) pairs.add(i + 1);
    if (found.some((one) => one.process && alarm(one)) && i + 1 < looks.length) pairs.add(i + 2);
  });
  return {
    pairs: [...pairs].sort((a, b) => a - b),
    load: looks.flat().some(heavy),
    unknown: looks.flat().some((one) => one.unknown),
  };
}

/** Why nobody may see a number, before any verdict is known. Undefined: the verdict is made with all pairs and without the marked ones. */
export function closedBy({ pairs, load, unknown }, total) {
  if (load) return 'VOID: a build, a test, an install or a device ran beside it';
  if (unknown) return 'CANNOT ANSWER: a look failed. To the audit';
  if (pairs.length > total * MOST_MARKED)
    return `CANNOT ANSWER: ${pairs.length} of ${total} pairs are marked, more than ${MOST_MARKED * 100} %. To the audit`;
  return undefined;
}

/**
 * The verdict twice. `judged(keep)` gives { answer, ... } for the pairs that `keep` lets through. The two answers have to be the same; then the
 * result with all pairs holds. When they differ, it does not say what they are. When a control gives a limit, the narrower one of `all` and `without`
 * holds. `total`: all pairs of the row. twice.py is the same for a kit in Python, and twice-cases.json holds the cases for both.
 */
export function judgedTwice(marks, total, judged) {
  if (marks.pairs.some((pair) => !(pair >= 1 && pair <= total))) throw new Error(`a mark is no pair of 1 to ${total}`);
  const closed = closedBy(marks, total);
  if (closed) return { closed };
  const all = judged(() => true);
  if (!marks.pairs.length) return { all, without: all, said: 'no pair is marked' };
  const marked = new Set(marks.pairs);
  const without = judged((pair) => !marked.has(pair));
  if (without.answer !== all.answer)
    return {
      closed: 'CANNOT ANSWER: with all pairs and without the marked ones the verdict is not the same. To the audit',
    };
  return { all, without, said: `the same verdict without the ${marked.size} marked of ${total} pairs` };
}

/** Known programs may start hundreds of times in a lease, so only their numbers are told. */
const counted = (known) =>
  Object.entries(Object.groupBy(known, (one) => one.process))
    .map(([name, all]) => `${name} ${all.length}`)
    .join(', ');

/** The first line of a result. */
export function besideLine(found) {
  const said = (one) => (one.lane ? `lane ${one.lane} at ${one.at}` : `${one.process} at ${one.at}`);
  const seen = found.filter((one) => alarm(one) && !one.unknown && !heavy(one));
  const load = found.filter(heavy);
  const known = found.filter((one) => !alarm(one) && !one.service);
  const starts = found.filter((one) => !alarm(one) && one.service);
  return [
    ...(load.length ? [`LOAD OF OURS RAN BESIDE IT, ${load.length} times: ${load.map(said).join(', ')}`] : []),
    ...(seen.length ? [`SOMETHING RAN BESIDE IT, ${seen.length} times: ${seen.map(said).join(', ')}`] : []),
    ...(found.some((one) => one.unknown) ? ['NOT KNOWN what ran beside its end: the last look failed'] : []),
    ...(alarmed(found) ? [] : ['nothing of ours was seen beside it']),
    ...(starts.length ? [`starts of standing services: ${counted(starts)}`] : []),
    ...(known.length ? [`new processes of known programs: ${counted(known)}`] : []),
  ].join('; ');
}

/** What a result prints. With an alarm there are no numbers in it, until the audit has decided and `--decided` says so. */
export function printed({ line, alarm, decided, file, numbers }) {
  return alarm && !decided
    ? `${line}\nno numbers before the audit has decided. They are in ${file}`
    : `${line}\n${numbers()}`;
}

function main([action, kept, given, ...more]) {
  if (action === 'marks' && Number(given) > 0) {
    const { looks } = JSON.parse(readFileSync(kept, 'utf8'));
    const marks = marksOf(looks);
    const loadFrom = looks.findIndex((found) => found.some(heavy)) + 1; // 0: no load ran
    console.log(
      JSON.stringify({ ...marks, loadFrom, looks: looks.length, closed: closedBy(marks, Number(given)) ?? null }),
    );
    return;
  }
  if (action === 'starts' && given) {
    const sides = [given, ...more];
    const { looks } = JSON.parse(readFileSync(kept, 'utf8'));
    console.log(
      startsLine(
        looks.map((found, i) => [sides[i % sides.length], found]),
        sides,
      ),
    );
    return;
  }
  if (action !== 'look' || !given) throw new Error('see the first lines of this file');
  const now = state(given);
  const before = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : undefined;
  const looks = before ? [...before.looks, newSince(before, now)] : [];
  const found = looks.flat();
  writeFileSync(kept, JSON.stringify({ ...now, looks, found }));
  console.log(besideLine(found));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  try {
    main(process.argv.slice(2));
  } catch (error) {
    // Never a path of the list of lanes: this text can go into a log.
    console.error(error.code ? `a file of the look cannot be read or written: ${error.code}` : error.message);
    process.exitCode = 1;
  }
