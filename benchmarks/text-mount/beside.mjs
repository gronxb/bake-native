// Did something of ours run beside a timed row? Read only between two pairs or rounds, as the load is, and never inside one.
//   beside.mjs look <state.json> <lanes>    for run.py and other scripts: one line, all that was seen since the first look with this state
// It sees two things, and each one misses what the other sees:
//   - our own processes that started since the last look and still run. A command that starts and ends inside a pair is not there.
//   - the time of the last change of each lane's session file. An agent that wakes writes to it, also when its commands are over.
//     Only the last entry shows, so the time is read after each pair and not once at the end.
// <lanes> has a line for each lane on the machine: "<short name> <absolute path of its session file>". Each lane names its own file, and the lane that
// times is on the list too: its own agent can wake beside its row. Nothing else is looked at: no folder is searched and no file is opened. The list stays on the machine that measures, like the filled host-processes.txt.
// A LANE'S OWN WATCH CAN WAKE IT DURING A LEASE: a monitor, a timer, a watched pull request or a message. So before a lease the lane that times asks
// every lane to end its watches and timers, and its start line names the lanes that answered.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIST, ours, patternsOf, processesOf } from './host-processes.mjs';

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
      .map(({ name, listed, since }) => ({ process: name, at: since, listed })),
  ];
}

/** The state of the machine now. It names no path, no session and no argument of a command. */
export function look({ lanes, patterns, ps, time = (file) => statSync(file).mtimeMs, user, self }) {
  const files = {};
  for (const { name, file } of lanes)
    try {
      files[name] = time(file);
    } catch {
      throw new Error(`the session file of ${name} cannot be read`); // without its path
    }
  const processes = ours(processesOf(ps()), { user, self }).map(({ pid, since, command }) => {
    if (!since) throw new Error('ps does not say when a process started');
    return {
      key: `${pid} ${since}`,
      since: since.slice(11, 19),
      name: basename(command.split(' ')[0]),
      listed: patterns.some((pattern) => pattern.test(command)),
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

/** Something of ours ran, or nobody knows: then the audit decides before anyone reads a number. A process of a known program alone is no alarm. */
export const alarmed = (found) => found.some((one) => !one.listed);

/** Known programs may start hundreds of times in a lease, so only their numbers are told. */
const counted = (known) =>
  Object.entries(Object.groupBy(known, (one) => one.process))
    .map(([name, all]) => `${name} ${all.length}`)
    .join(', ');

/** The first line of a result. */
export function besideLine(found) {
  const said = (one) => (one.lane ? `lane ${one.lane} at ${one.at}` : `${one.process} at ${one.at}`);
  const seen = found.filter((one) => !one.listed && !one.unknown);
  const known = found.filter((one) => one.listed);
  return [
    ...(seen.length ? [`SOMETHING OF OURS RAN BESIDE IT, ${seen.length} times: ${seen.map(said).join(', ')}`] : []),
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

function main([action, kept, lanes]) {
  if (action !== 'look' || !lanes) throw new Error('see the first lines of this file');
  const now = state(lanes);
  const before = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : undefined;
  const found = before ? [...before.found, ...newSince(before, now)] : [];
  writeFileSync(kept, JSON.stringify({ ...now, found }));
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
