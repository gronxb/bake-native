// Did something of ours run beside a timed row? Read only between two pairs or rounds, as the load is, and never inside one.
//   beside.mjs look <state.json> <lanes>    for run.py and other scripts: one line, all that was seen since the first look with this state
//   beside.mjs marks <state.json> <pairs>    for a script that looks once before the first pair and once after each: { "pairs": [the marked ones],
//                                         "load", "unknown", "looks", "closed": why nobody may see a number, or null }. See marksOf and judgedTwice
// It sees three things, and each one misses what the others see:
//   - our own processes that started since the last look and still run. A command that starts and ends inside a pair is not there.
//   - how long an agent on the list worked since the last look, see AGENT_WOKE. It stands there all the time, so its start says nothing.
//   - the time of the last change of each lane's session file. An agent that wakes writes to it, also when its commands are over.
//     Only the last entry shows, so the time is read after each pair and not once at the end.
// <lanes> has a line for each lane on the machine: "<short name> <absolute path of its session file>". Each lane names its own file, and the lane that
// times is on the list too: its own agent can wake beside its row. Nothing else is looked at: no folder is searched and no file is opened.
// Of a program's path it only asks whether a file is there, since the path can have a space. The list stays on the machine that measures, like the filled host-processes.txt.
// A lane without a file that it can name has the line "<short name> agent": then the agent on the list of programs is watched for it. One agent can
// serve several lanes, so its work does not say which of them woke. A line with a file that nobody writes to any more would see nothing: put none there.
// A LANE'S OWN WATCH CAN WAKE IT DURING A LEASE: a monitor, a timer, a watched pull request or a message. So before a lease the lane that times asks
// every lane to end its watches and timers, and its start line names the lanes that answered.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isLoad, LIST, ours, patternsOf, processesOf, programOf } from './host-processes.mjs';

/** The lanes of the list. An empty list is an error: then nobody would be watched. */
export function lanesOf(text) {
  const lanes = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [, name, file] = /^(\S+)\s+(.+)$/.exec(line) ?? [];
      if (file === 'agent') return { name };
      if (!file || !isAbsolute(file) || /[*?]/.test(file))
        throw new Error('a line of the lanes is not "<short name> <absolute path>" or "<short name> agent"');
      return { name, file };
    });
  if (!lanes.length) throw new Error('the list of lanes is empty');
  if (new Set(lanes.map(({ name }) => name)).size !== lanes.length) throw new Error('a lane is on the list twice');
  return lanes;
}

/** Seconds of processor time of an agent between two looks, without its commands: `ps` of macOS does not count them. Below the first it stood still. From the second on it is load. */
export const AGENT_WOKE = 0.2;
export const AGENT_LOAD = 1;

/** The agents that worked, came or went between two looks. */
function agentsSince(before, now) {
  const item = (worked) => ({ process: 'an agent', agent: true, worked, listed: false, load: worked >= AGENT_LOAD });
  return [
    ...Object.entries(now)
      .map(([key, worked]) => ({ ...item(worked - (before[key] ?? 0)), came: !(key in before) }))
      .filter(({ worked, came }) => came || worked >= AGENT_WOKE)
      .map(({ came, ...one }) => one),
    ...Object.keys(before)
      .filter((key) => !(key in now))
      .map(() => item(0)),
  ];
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
    ...agentsSince(before.agents ?? {}, now.agents ?? {}),
    ...now.processes
      .filter(({ key }) => !known.has(key))
      .map(({ name, listed, since, load }) => ({ process: name, at: since, listed, ...(load && { load }) })),
  ];
}

/** The state of the machine now. It names no path, no session and no argument of a command. */
export function look({ lanes, patterns, ps, time = (file) => statSync(file).mtimeMs, user, self }) {
  const files = {};
  for (const { name, file } of lanes.filter((lane) => lane.file))
    try {
      files[name] = time(file);
    } catch {
      throw new Error(`the session file of ${name} cannot be read`); // without its path
    }
  const all = processesOf(ps());
  const isAgent = ({ user: of, command }) =>
    of === user && patterns.some((pattern) => pattern.agent && pattern.test(command));
  // Also the agent that started this script, which `ours` leaves out.
  const agents = Object.fromEntries(
    all.filter(isAgent).map(({ pid, since, worked }) => {
      if (worked === undefined) throw new Error('ps does not say how long an agent worked');
      return [`${pid} ${since}`, worked];
    }),
  );
  if (lanes.some((lane) => !lane.file) && !Object.keys(agents).length)
    throw new Error('a lane is on the list as an agent, and no agent of the list of programs runs');
  const others = ours(all, { user, self }).filter((one) => !isAgent(one));
  const processes = others.map(({ pid, since, command }) => {
    if (!since) throw new Error('ps does not say when a process started');
    const listed = patterns.some((pattern) => pattern.test(command));
    return {
      key: `${pid} ${since}`,
      since: since.slice(11, 19),
      name: basename(programOf(command)[0]),
      listed,
      load: isLoad(command, listed),
    };
  });
  return { files, processes, agents };
}

const ps = () =>
  execFileSync('ps', ['-axo', 'pid=,ppid=,user=,lstart=,time=,args='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 1 << 26,
  });

const state = (lanes) =>
  look({
    lanes: lanesOf(readFileSync(lanes, 'utf8')),
    patterns: patternsOf(readFileSync(LIST, 'utf8')),
    ps,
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
/** Something ran that is not on the list, or a device started, or nobody knows. A process of a known program alone is no alarm. */
const alarm = (one) => !one.listed || heavy(one);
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
  const said = (one) => {
    if (one.agent) return `${one.process}, ${one.worked.toFixed(1)} s of work`;
    return one.lane ? `lane ${one.lane} at ${one.at}` : `${one.process} at ${one.at}`;
  };
  const seen = found.filter((one) => alarm(one) && !one.unknown && !heavy(one));
  const load = found.filter(heavy);
  const known = found.filter((one) => !alarm(one));
  return [
    ...(load.length ? [`LOAD OF OURS RAN BESIDE IT, ${load.length} times: ${load.map(said).join(', ')}`] : []),
    ...(seen.length ? [`SOMETHING RAN BESIDE IT, ${seen.length} times: ${seen.map(said).join(', ')}`] : []),
    ...(found.some((one) => one.unknown) ? ['NOT KNOWN what ran beside its end: the last look failed'] : []),
    ...(alarmed(found) ? [] : ['nothing of ours was seen beside it']),
    ...(known.length ? [`new processes of known programs: ${counted(known)}`] : []),
  ].join('; ');
}

/** What a result prints. With an alarm there are no numbers in it, until the audit has decided and `--decided` says so. */
export function printed({ line, alarm, decided, file, numbers }) {
  return alarm && !decided
    ? `${line}\nno numbers before the audit has decided. They are in ${file}`
    : `${line}\n${numbers()}`;
}

function main([action, kept, given]) {
  if (action === 'marks' && Number(given) > 0) {
    const { looks } = JSON.parse(readFileSync(kept, 'utf8'));
    const marks = marksOf(looks);
    console.log(JSON.stringify({ ...marks, looks: looks.length, closed: closedBy(marks, Number(given)) ?? null }));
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
