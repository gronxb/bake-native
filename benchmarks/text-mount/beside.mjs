// Observe the two ends and the midpoint of a pair. The first sample is
// taken before timing. All subsequent CPU alarms mark only their interval.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, userInfo } from 'node:os';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isDevice,
  isLoad,
  launcherHelpers,
  LIST,
  ours,
  patternsOf,
  processesOf,
  safeError,
} from './host-processes.mjs';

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
        throw safeError('a line of the lanes is not "<short name> <absolute path>" or "<short name> agent"');
      return { name, file };
    });
  if (!lanes.length) throw safeError('the list of lanes is empty');
  if (new Set(lanes.map(({ name }) => name)).size !== lanes.length) throw safeError('a lane is on the list twice');
  return lanes;
}

// State retained between looks contains anonymous counter keys. Reports
// contain only counts and one-core shares. A PID reuse has a new start time.
const machine = () => ({
  at: Number(process.hrtime.bigint() / 1000n) / 1000,
  busy: cpus().reduce((n, { times: t }) => n + t.user + t.nice + t.sys + t.irq, 0),
});
const keyOf = ({ pid, since }) =>
  createHash('sha256')
    .update(pid + ' ' + since)
    .digest('hex');

export function look({
  lanes,
  patterns,
  ps,
  time = (f) => statSync(f).mtimeMs,
  user,
  self,
  sample = machine,
  advisory = false,
}) {
  const files = {};
  for (const [i, lane] of lanes.entries()) {
    if (!lane.file) continue;
    try {
      files[i] = time(lane.file);
    } catch {
      throw safeError('lane clock unavailable');
    }
  }
  const all = processesOf(ps());
  const { at, busy } = sample();
  const observed = new Set(ours(all, { user, self }));
  const helpers = launcherHelpers(all, patterns, { user, self });
  const ancestors = new Set();
  for (let pid = self; pid > 1 && !ancestors.has(pid);) {
    ancestors.add(pid);
    pid = all.find((p) => p.pid === pid)?.parent ?? 0;
  }
  const processes = [];
  let agents = 0;
  for (const p of all) {
    if (p.user !== user) continue;
    const agent = patterns.some((q) => q.agent && q.test(p.command));
    if (agent && !(advisory && ancestors.has(p.pid))) agents++;
    if (!observed.has(p) && !ancestors.has(p.pid)) continue;
    if (!p.since || !Number.isFinite(p.worked)) throw safeError('CPU counter unavailable');
    const approved = patterns.some((q) => q.test(p.command));
    const helper = helpers.has(p);
    const listed = !helper && (approved || ancestors.has(p.pid));
    const device = isDevice(p.command);
    const load = !helper && !device && isLoad(p.command, approved);
    processes.push({ key: keyOf(p), ms: Math.round(p.worked * 1000), listed, device, load });
  }
  return { files, processes, agents, at, busy };
}

// Counters on macOS have centisecond resolution. Compare integer deltas
// before rounding for display. A new process spent its lifetime in this
// interval. Work gone before the next snapshot is visible in residual only.
export function interval(before, now) {
  const duration = now.at - before.at;
  if (!(duration > 0)) throw safeError('invalid CPU interval');
  const prior = new Map(before.processes.map((p) => [p.key, p]));
  let count = 0,
    sum = 0,
    peak = 0,
    own = 0,
    loads = 0;
  for (const p of now.processes) {
    const prev = prior.get(p.key);
    const used = p.ms - (prev?.ms ?? 0);
    if (!Number.isFinite(used) || used < 0) throw safeError('invalid CPU delta');
    if (p.load || (p.device && !prev?.device)) loads++;
    if (p.listed) {
      own += used;
      continue;
    }
    count++;
    sum += used;
    peak = Math.max(peak, used);
  }
  const percent = (ms) => (100 * ms) / duration;
  return {
    count,
    peak: percent(peak),
    sum: percent(sum),
    residual: percent(Math.max(0, now.busy - before.busy - own)),
    breach: 100 * peak > 2 * duration || 100 * sum > 10 * duration,
    loads,
    agents: now.agents,
  };
}

export function summary(s) {
  return (
    'CPU count=' +
    s.count +
    ' peak=' +
    s.peak.toFixed(3) +
    '% sum=' +
    s.sum.toFixed(3) +
    '% residual=' +
    s.residual.toFixed(3) +
    '% agents=' +
    s.agents +
    ' loads=' +
    s.loads
  );
}

const START_WAIT = 600_000;
const CLOCK = {
  now: Date.now,
  sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
};
const SAMPLE_MS = 30_000;
const history = (samples) => 'intervals=' + samples.length + ' ' + samples.map(summary).join('; ');

// One clock for the whole baseline. Never extend the window, start a
// partial interval, or retry a look after timing has begun.
function withoutAgent(now, { now: time, sleep }, leased = true) {
  const end = time() + START_WAIT;
  const samples = [];
  function refuse(reason, code = 79) {
    const error = safeError('NOT STARTED: ' + reason + ' ' + history(samples));
    error.baseline = samples;
    error.exit = code;
    throw error;
  }
  let first = now();
  for (;;) {
    const devices = first.processes.filter((p) => p.device);
    const loads = first.processes.filter((p) => p.load).length;
    const extra = devices.length > (leased ? 1 : 0) || devices.some((p) => !p.listed);
    if (loads || extra) refuse('loads=' + (loads + Number(extra)));
    if (first.agents) {
      if (time() + 10_000 > end) refuse('an agent still runs count=' + first.agents, 78);
      sleep(10_000);
      first = now();
      continue;
    }
    if (time() + SAMPLE_MS > end) {
      if (samples.length) refuse(summary(samples.at(-1)));
      refuse('no full interval left', 78);
    }
    sleep(SAMPLE_MS);
    const last = now();
    const s = interval(first, last);
    samples.push(s);
    if (s.loads) refuse(summary(s));
    if (!s.agents && !s.breach) return { ...last, baseline: samples };
    first = last;
  }
}
export function newSince(before, now) {
  const s = interval(before, now);
  return [
    { cpu: true, listed: !s.breach, load: false, ...s },
    ...(s.agents ? [{ process: true, agent: true, count: s.agents, listed: false, load: false }] : []),
    ...(s.loads ? [{ process: true, count: s.loads, listed: false, load: true }] : []),
    ...Object.keys(now.files)
      .filter((k) => now.files[k] !== before.files[k])
      .map(() => ({ lane: true })),
  ];
}

const ps = () =>
  execFileSync('ps', ['-axo', 'pid=,ppid=,user=,lstart=,time=,args='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 1 << 26,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
function state(lanes, advisory = false) {
  try {
    return look({
      lanes: lanesOf(readFileSync(lanes, 'utf8')),
      patterns: patternsOf(readFileSync(LIST, 'utf8')),
      ps,
      user: userInfo().username,
      self: process.pid,
      advisory,
    });
  } catch {
    throw safeError('invalid process sample');
  }
}

// Only the interactive advisory ignores the launching agent in its own
// ancestry. No emulator is allowed before reserving the first lease.
export function preflight(
  lanes,
  advisory = false,
  now = () => state(lanes, advisory),
  clock = CLOCK,
  say = console.log,
) {
  try {
    const s = withoutAgent(now, clock, false);
    say(history(s.baseline));
    return 0;
  } catch (error) {
    if (!error.exit) throw error;
    say(error.message);
    return error.exit;
  }
}

/**
 * A function that gives what is new since its last call. The first call waits until no agent runs, and gives nothing. `inside`: a look between the
 * two sides of a pair. What it finds comes with the next look that ends a pair.
 */
export function watcher(lanes, now = () => state(lanes), clock = CLOCK) {
  let before;
  let between = [];
  return (inside = false) => {
    const at = before ? now() : withoutAgent(now, clock);
    const found = before ? newSince(before, at) : [];
    if (before?.baseline) found.unshift({ listed: true, baseline: before.baseline });
    before = at;
    if (inside) {
      between.push(...found.map(seenInside));
      return [];
    }
    const all = [...between, ...found];
    between = [];
    return all;
  };
}
/** An agent of a look inside a pair says nothing about the next pair: the look at the end of this one does. */
const seenInside = (one) => (one.agent ? { ...one, inside: true } : one);

/** The look after a run that broke off. When it fails too, that is said, and the first error stays the reason. */
export function lastLook(beside) {
  try {
    return beside();
  } catch {
    return [{ unknown: true }];
  }
}

/** A look of before this rule did not write `load`: then the name of the program says it. */
const heavy = (one) => one.load ?? (typeof one.process === 'string' && isLoad(one.process, one.listed));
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
    if (found.some((one) => one.process && !one.inside && alarm(one)) && i + 1 < looks.length) pairs.add(i + 2);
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
  if (marks.pairs.some((pair) => !(pair >= 1 && pair <= total))) throw safeError(`a mark is no pair of 1 to ${total}`);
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
  return {
    all,
    without,
    said: `the same verdict without the ${marked.size} marked of ${total} pairs`,
  };
}

export function besideLine(found) {
  const load = found.filter(heavy).length;
  const seen = found.filter((one) => alarm(one) && !one.unknown && !heavy(one)).length;
  const samples = found.filter((one) => one.cpu);
  const baseline = found.find((one) => one.baseline)?.baseline;
  return [
    ...(load ? ['LOAD OF OURS RAN BESIDE IT, count=' + load] : []),
    ...(seen ? ['SOMETHING RAN BESIDE IT, count=' + seen] : []),
    ...(found.some((one) => one.unknown) ? ['NOT KNOWN what ran beside its end: the last look failed'] : []),
    ...(!alarmed(found) ? ['nothing of ours was seen beside it'] : []),
    ...(samples.length ? [summary(samples.at(-1))] : []),
    ...(baseline ? [history(baseline)] : []),
  ].join('; ');
}

/** What a result prints. With an alarm there are no numbers in it, until the audit has decided and `--decided` says so. */
export function printed({ line, alarm, decided, file, numbers }) {
  return alarm && !decided
    ? `${line}\nno numbers before the audit has decided. They are in ${file}`
    : `${line}\n${numbers()}`;
}

export function main([action, kept, given, ...more], { now: from = state, clock = CLOCK, say = console.log } = {}) {
  if (action === 'early' || action === 'baseline') {
    process.exitCode = preflight(kept, action === 'early');
    return;
  }
  if (action === 'marks' && Number(given) > 0) {
    const { looks } = JSON.parse(readFileSync(kept, 'utf8'));
    const marks = marksOf(looks);
    say(
      JSON.stringify({
        ...marks,
        looks: looks.length,
        closed: closedBy(marks, Number(given)) ?? null,
      }),
    );
    return;
  }
  if (action !== 'look' || !given) throw safeError('see the first lines of this file');
  const before = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : undefined;
  if (before?.notStarted) throw safeError(before.notStarted);
  let now;
  try {
    now = before ? from(given) : withoutAgent(() => from(given), clock);
  } catch (error) {
    // A script that looks once more at its end must not wait again.
    if (!before && !error.code)
      writeFileSync(kept, JSON.stringify({ notStarted: error.message, baseline: error.baseline }));
    throw error;
  }
  const fresh = before ? newSince(before, now) : [];
  const inside = more[0] === 'inside';
  const between = [...(before?.between ?? []), ...(inside ? fresh.map(seenInside) : [])];
  const looks = [...(before?.looks ?? []), ...(before && !inside ? [[...between, ...fresh]] : [])];
  const found = [...looks.flat(), ...(inside ? between : [])];
  const baseline = before?.baseline ?? now.baseline;
  writeFileSync(kept, JSON.stringify({ ...now, baseline, looks, found, between: inside ? between : [] }));
  say(besideLine(found) + '; ' + history(baseline));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  try {
    main(process.argv.slice(2));
  } catch (error) {
    // Never a path of the list of lanes: this text can go into a log.
    console.error(error.message.startsWith('NOT STARTED:') ? error.message : 'process check failed');
    process.exitCode = 1;
  }
