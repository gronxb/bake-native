import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { blocksOf, waiting } from './android.mjs';
import { alarmed, besideLine, lanesOf, lastLook, look, main, marksOf, newSince, printed, watcher } from './beside.mjs';
import { LIST, patternsOf, processesOf, unknown } from './host-processes.mjs';
import { chance, changesOf, judge, median, orderOf, runsOf, summary } from './round-math.mjs';
import { answerOf, besideOf, checkedPlan, finishedRounds, lease, report, timeOf } from './rounds.mjs';
import { chosen, report as trialReport, spreadOf, startOf, starts as trialStarts, table } from './trial.mjs';

const PLAN = {
  kind: 'remount',
  page: 'text-label-remount',
  rounds: 24,
  leases: 2,
  sides: { main: 'm', new: 'n', planted: 'p' },
};
/** Rounds without noise beyond a small wave, with the new side `slower` % and the planted one `planted` % over main. */
const rounds = (count: number, slower: number, planted = 10, wave = 1) =>
  Array.from({ length: count }, (_, n) => {
    const main1 = 30;
    const main2 = 30 * (1 + ((n % 5) - 2) * 0.01 * wave);
    const middle = (main1 + main2) / 2;
    return {
      main1,
      main2,
      new: middle * (1 + slower / 100),
      ...(n % 2 === 1 && { planted: middle * (1 + planted / 100) }),
    };
  });

test('over six rounds each side runs as often first, second and third, and the planted side is in every second round', () => {
  for (const place of [0, 1, 2])
    for (const side of ['main1', 'main2', 'new'])
      expect(
        Array.from({ length: 6 }, (_, n) => orderOf(n).filter((run) => run !== 'planted')[place]).filter(
          (run) => run === side,
        ),
      ).toHaveLength(2);
  const planted = Array.from({ length: 24 }, (_, n) => orderOf(n).indexOf('planted'));
  expect(planted.filter((place) => place >= 0)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
  expect(runsOf(24)).toBe(24 * 3 + 12);
});

test('the sides are compared with the mean of both runs of main', () => {
  const {
    control,
    new: changed,
    planted,
  } = changesOf([
    { main1: 10, main2: 20, new: 15, planted: 30 },
    { main1: 10, main2: 10, new: 11 },
  ]);
  expect(control).toEqual([100, 0]);
  expect(changed[0]).toBe(0);
  expect(changed[1]).toBeCloseTo(10);
  expect(planted).toEqual([100]);
  expect(median([3, 1, 2, 10])).toBe(2.5);
});

test('the range of a constant is that constant, and that of a wave holds its median', () => {
  expect(summary([2, 2, 2])).toEqual({ change: 2, low: 2, high: 2 });
  const { change, low, high } = summary(Array.from({ length: 101 }, (_, i) => i));
  expect(change).toBe(50);
  expect(low).toBeGreaterThan(30);
  expect(low).toBeLessThan(45);
  expect(high).toBeGreaterThan(55);
  expect(high).toBeLessThan(70);
});

test('the answer of a row', () => {
  const answer = (...leases: ReturnType<typeof rounds>[]) => judge(leases, 48).answer;
  expect(answer(rounds(24, 0), rounds(24, 0))).toBe('ok');
  expect(answer(rounds(24, 6), rounds(24, 6))).toBe('ABOVE 3 %');
  expect(answer(rounds(24, 1), rounds(24, 5))).toBe('CANNOT ANSWER (range crosses 3 %)');
  expect(answer(rounds(24, 0, 10, 8), rounds(24, 0, 10, 8))).toBe('CANNOT ANSWER (control)');
  expect(answer(rounds(24, 0), rounds(24, 0, 5))).toBe('CANNOT ANSWER (planted side in lease 2)');
  expect(answer(rounds(24, 0, 14), rounds(24, 0))).toBe('CANNOT ANSWER (planted side in lease 1)');
});

test('whole rounds of a broken lease count, and a row that is short by more than 10 % is void', () => {
  expect(judge([rounds(24, 0), rounds(20, 0)], 48).answer).toBe('ok');
  expect(judge([rounds(24, 0), rounds(19, 0)], 48).answer).toBe('VOID (43 of 48 rounds)');
});

test('a plan has fixed rounds and leases', () => {
  expect(checkedPlan(PLAN)).toBe(PLAN);
  for (const wrong of [
    { rounds: 26 },
    { rounds: 12 },
    { leases: 0 },
    { page: 'text-label-mount' },
    { kind: 'scroll' },
    { sides: { main: 'm', new: 'n' } },
  ])
    expect(() => checkedPlan({ ...PLAN, ...wrong }), JSON.stringify(wrong)).toThrow();
});

test('the time of the page is read from its one line', () => {
  expect(timeOf(PLAN, 'text-label-remount remountMs=31.5 blocks=31.5 tookMs=8000\n')).toBe(31.5);
  expect(
    timeOf({ kind: 'mount', page: 'text-wrapped-mount' }, 'text-wrapped-mount views=2003 firstCommitMs=85.25\n'),
  ).toBe(85.25);
  expect(() => timeOf(PLAN, 'text-wrapped-remount remountMs=31.5\n')).toThrow('0 times');
});

function runLease({
  breaks = -1,
  free = () => 40_000,
  boot = () => 'a',
  known = () => {},
  beside = () => [],
}: {
  breaks?: number;
  free?: () => number;
  boot?: () => string;
  known?: () => void;
  beside?: (inside?: boolean) => object[];
} = {}) {
  const lines: Record<string, unknown>[] = [];
  const said: string[] = [];
  let runs = 0;
  const whole = lease(PLAN, {
    free,
    boot,
    known,
    beside,
    load: () => 1,
    write: (line: Record<string, unknown>) => lines.push(line),
    say: (line: string) => said.push(line),
    run: (side: string) => {
      if (runs++ === breaks) throw new Error('the last text is not on the screen');
      return `text-label-remount remountMs=${side === 'planted' ? 33.77 : 30.77} blocks=1 tookMs=1\n`;
    },
  });
  return { lines, said, whole, runs };
}

test('a lease writes each round and prints no time', () => {
  const { lines, said, whole, runs } = runLease();
  expect(whole).toBe(true);
  expect(runs).toBe(runsOf(12));
  expect(lines.filter((line) => line.times)).toHaveLength(12);
  expect(lines.at(-1)).toMatchObject({ end: 'whole', finished: 12 });
  expect(said.join('\n')).not.toContain('.77');
});

test('a lease that breaks off keeps its whole rounds only', () => {
  const { lines, whole } = runLease({ breaks: 5 }); // inside the second round: 3 runs, then 4
  expect(whole).toBe(false);
  expect(lines.filter((line) => line.times)).toHaveLength(1);
  expect(lines.at(-1)).toMatchObject({
    end: 'broke off',
    finished: 1,
    reason: 'the last text is not on the screen',
  });
});

test('too little space or another boot ends the lease', () => {
  expect(runLease({ free: () => 33_999 }).runs).toBe(0);
  const space = [34_000, 34_000, 34_000, 30_999, 30_999];
  expect(runLease({ free: () => space.shift()! }).lines.at(-1)).toMatchObject({
    finished: 1,
    reason: '30999 MiB free, the limit is 31000',
  });
  const boots = ['a', 'a', 'b'];
  expect(runLease({ boot: () => boots.shift()! }).lines.at(-1)).toMatchObject({
    finished: 1,
    reason: 'another boot',
  });
});

const PS = [
  '    1     0 root     /sbin/launchd',
  '   50     1 me       /usr/libexec/secd',
  '   60     1 me       /opt/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64-headless -avd a',
  '   70     1 me       -zsh',
  '   71    70 me       node rounds.mjs lease update.json 1 results',
  '   72    71 me       ps -axo pid=,ppid=,user=,args=',
  '   80     1 other    /usr/local/bin/node server.js',
].join('\n');
const EMULATOR = '/opt/sdk/emulator/ # the leased device';

test('a program of ours that is not on the list stops a lease before its first run', () => {
  const us = { user: 'me', self: 71 };
  const found = (ps: string) => unknown(processesOf(ps), patternsOf(EMULATOR), us).map(({ command }) => command);
  expect(found(PS)).toEqual([]);
  const stranger = '   90     1 me       /usr/bin/java org.gradle.launcher.daemon.bootstrap.GradleDaemon';
  expect(found(`${PS}\n${stranger}`)).toEqual(['/usr/bin/java org.gradle.launcher.daemon.bootstrap.GradleDaemon']);
  // Something that another shell of ours started, and a second copy of this script.
  expect(found(`${PS}\n   91    70 me       node rounds.mjs lease update.json 1 results`)).toHaveLength(1);
  expect(() => unknown(processesOf(PS), [], { user: 'me', self: 5 })).toThrow('not in the list of ps');
  const { runs, lines, whole } = runLease({
    known: () => {
      throw new Error('not on the list: 90 java');
    },
  });
  expect([runs, whole]).toEqual([0, false]);
  expect(lines.at(-1)).toMatchObject({
    end: 'broke off',
    finished: 0,
    reason: 'not on the list: 90 java',
  });
});

const LANES = lanesOf('# ours\nlane-a /a/one.jsonl\nlane-b /a/two.jsonl\n');
/** The lines of ps with a start and `seconds` of processor time. */
const STARTED = PS.split('\n')
  .map((line) => line.replace(/^( *\d+ +\d+ \S+ +)/, '$1Fri Dec 25 14:00:00 2026   0:01.00 '))
  .join('\n');
/** A clock that only sleep moves. The sampler asks it for the length of an interval too. */
const madeClock = () => {
  let at = 0;
  const pass = (ms: number) => (at += ms);
  return { at: () => at, pass, clock: { now: () => at, sleep: pass }, sample: () => ({ at, busy: 0 }) };
};
const seen = (ps: string, times: Record<string, number>, sample = () => ({ at: 0, busy: 0 })) =>
  look({
    lanes: LANES,
    patterns: patternsOf(EMULATOR),
    ps: () => ps,
    time: (file: string) => times[file]!,
    user: 'me',
    self: 71,
    sample,
  });
const lanesIn = (found: object[]) => found.filter((one) => 'lane' in one);

test('a lane that wakes during a lease is seen after its pair, also when its commands are over', () => {
  // A real case: five entries of one lane beside a row, with a look after each pair of 16 seconds.
  const at = (time: string) => Date.parse(`2026-12-25T${time}`);
  const entries = ['14:16:57', '14:18:55', '14:21:10', '14:23:10', '14:47:30'].map(at);
  const file = (now: number) => entries.findLast((entry) => entry <= now) ?? 0;
  const start = at('14:09:42');
  const { at: passed, pass, clock, sample } = madeClock();
  const now = () => start + passed();
  const next = watcher('', () => seen(STARTED, { '/a/one.jsonl': 0, '/a/two.jsonl': file(now()) }, sample), clock);
  expect(next()).toEqual([]);
  const looks: object[][] = [];
  const woke: number[] = [];
  for (; now() < at('14:51:14');) {
    const before = now();
    pass(16_000);
    looks.push(next());
    if (entries.some((entry) => entry > before && entry <= now())) woke.push(looks.length);
  }
  expect(woke).toHaveLength(5);
  expect(looks.flatMap((found, i) => lanesIn(found).map(() => i + 1))).toEqual(woke);
  expect(marksOf(looks).pairs).toEqual(woke);
  // No name and no time of a lane.
  expect(lanesIn(looks.flat())).toEqual(woke.map(() => ({ lane: true })));
  expect(besideLine(looks.flat())).toMatch(/^SOMETHING RAN BESIDE IT, count=5; /);
});

/** An agent with `seconds` of processor time. */
const agent = (seconds: string, pid = 95, parent = 1) =>
  `\n   ${pid}     ${parent} me       Fri Dec 25 13:00:00 2026   ${seconds} /opt/agent/bin/agent serve secret`;
/** A watcher over made-up lines of ps, one for each look, 16 seconds apart. The start takes two looks, so its state is given twice. */
const agentWatcher = (states: string[]) => {
  const { at, pass, clock, sample } = madeClock();
  const now = () => {
    pass(16_000);
    const patterns = patternsOf(`${EMULATOR}\n/opt/agent/bin/agent # agent: a lane of ours`);
    const ps = () => STARTED + (states.length > 1 ? states.shift()! : states[0]!);
    return look({ lanes: lanesOf('lane-a agent\nlane-b agent'), patterns, ps, user: 'me', self: 71, sample });
  };
  return { next: watcher('', now, clock), waited: at, from: { now, clock } };
};
/** The marks of a row with one look after each pair. The first state is that of the start, which needs two looks. */
const agentRow = (...states: string[]) => {
  const { next } = agentWatcher([states[0]!, ...states]);
  next();
  const looks = states.slice(1).map(() => next());
  return { ...marksOf(looks), said: besideLine(looks.flat()) };
};

test('a pair with an agent at one of its ends is marked, whether it works or not', () => {
  expect(agentRow('', '', agent('0:00.70'), '', '')).toMatchObject({ pairs: [2, 3], load: false });
  expect(agentRow('', '', agent('0:00.70'), agent('0:00.70'), '', '').pairs).toEqual([2, 3, 4]);
  expect(agentRow('', '', '')).toMatchObject({ pairs: [], load: false });
  expect(agentRow('', '', '').said).toMatch(new RegExp(`^${CLEAN}; CPU count=0 `));
  expect(agentRow('', agent('1:12.50')).said).toMatch(/^SOMETHING RAN BESIDE IT, count=1; CPU .* agents=1 loads=0/);
});

test('an agent that is seen only between the two sides marks its pair and no other', () => {
  const { next } = agentWatcher(['', '', '', '', agent('0:00.70'), '', '', '']);
  next();
  const looks = [1, 2, 3].map(() => [...next(true), ...next()]);
  expect(marksOf(looks).pairs).toEqual([2]);
  // A build that starts between the two sides is still told apart, and it still marks the next pair too.
  const build = agentWatcher(['', '', '\n   96     1 me       Fri Dec 25 14:23:09 2026   0:00.10 /usr/bin/make all']);
  build.next();
  expect(marksOf([[...build.next(true), ...build.next()], []])).toMatchObject({ pairs: [1, 2], load: true });
});

test('no row starts while an agent runs, also when it is the one that started this script', () => {
  const later = agentWatcher([agent('1:10.00'), agent('1:10.01'), '']);
  expect(later.next()).toEqual([]);
  // Four looks of 16 s, two waits of 10 s for the agent and one quiet interval of 30 s.
  expect(later.waited()).toBe(4 * 16_000 + 2 * 10_000 + 30_000);
  for (const parent of [1, 0]) {
    const never = agentWatcher([agent('2:00.00', parent ? 95 : 1, parent)]);
    expect(() => never.next()).toThrow(/^NOT STARTED: an agent still runs count=1/);
    expect(never.waited()).toBeGreaterThan(570_000);
    expect(never.waited()).toBeLessThanOrEqual(616_000);
  }
});

/** A program of ours that is on no list, with `seconds` of processor time. */
const stranger = (seconds: string, command = '/usr/bin/git fetch secret') =>
  `\n   96     1 me       Fri Dec 25 14:23:09 2026   ${seconds} ${command}`;

test('a build stops the start, and a program that is on no list only when it works', () => {
  const after = (...states: string[]) => agentWatcher([agent('1:10.00'), ...states]);
  expect(() => after(stranger('0:00.00', '/usr/bin/make all secret')).next()).toThrow(/^NOT STARTED: loads=1/);
  expect(after(stranger('0:05.00')).next()).toEqual([]);
  // 2 % of a core in the first quiet interval of 46 s are 0.92 s.
  const busy = after(stranger('0:05.00'), stranger('0:05.93'));
  expect(busy.next()).toEqual([]);
  expect(busy.waited()).toBe(4 * 16_000 + 10_000 + 2 * 30_000); // a second interval
  const quiet = after(stranger('0:05.00'), stranger('0:05.92'));
  expect(quiet.next()).toEqual([]);
  expect(quiet.waited()).toBe(3 * 16_000 + 10_000 + 30_000);
  const always = after(...Array.from({ length: 40 }, (_, i) => stranger(`0:${String(i + 10)}.00`)));
  expect(() => always.next()).toThrow(/^NOT STARTED: CPU count=1 peak=2\.174%/);
});

test('a program that is on no list marks its pair when it works, and only that pair', () => {
  const row = agentRow('', stranger('0:00.10'), stranger('0:00.42'), stranger('0:00.75'), stranger('0:00.75'));
  expect(row).toMatchObject({ pairs: [3], load: false });
});

test('the space is read again after the wait of the first look', () => {
  const space = [40_000, 33_999];
  expect(runLease({ free: () => space.shift() ?? 33_999 })).toMatchObject({ runs: 0, whole: false });
});

test('the command of the shell scripts has the same rule, and after a start that failed it does not wait again', () => {
  const folder = mkdtempSync(join(tmpdir(), 'beside-'));
  try {
    const command = (states: string[]) => {
      const kept = join(folder, `${states.length}.json`);
      const { from, waited } = agentWatcher(states);
      const said: string[] = [];
      const run = (...args: string[]) => {
        main(args.toSpliced(1, 0, kept), { ...from, say: (line: string) => said.push(line) });
        return said.at(-1)!;
      };
      return { run, waited };
    };
    const row = command([agent('1:10.00'), '', '', agent('0:00.70'), '', '', '']);
    expect(row.run('look', 'lanes')).toMatch(new RegExp(`^${CLEAN}; intervals=1 CPU `));
    expect(row.waited()).toBe(3 * 16_000 + 10_000 + 30_000);
    expect(row.run('look', 'lanes', 'inside')).toMatch(/^SOMETHING RAN BESIDE IT, count=1; .* agents=1 /);
    row.run('look', 'lanes');
    row.run('look', 'lanes');
    expect(JSON.parse(row.run('marks', '20'))).toMatchObject({ pairs: [1], looks: 2, closed: null });

    const never = command([agent('2:00.00')]);
    expect(() => never.run('look', 'lanes')).toThrow('NOT STARTED');
    const waited = never.waited();
    expect(() => never.run('look', 'lanes')).toThrow('NOT STARTED');
    expect(never.waited()).toBe(waited);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('without the processor time in the lines of ps an agent is an error, not a quiet one', () => {
  expect(() => agentRow(agent(''))).toThrow('CPU counter unavailable');
});

test('a process of ours that starts during a lease is counted without its name, and one of others is not', () => {
  const times = { '/a/one.jsonl': 1, '/a/two.jsonl': 2 };
  const at = (ms: number) => () => ({ at: ms, busy: 0 });
  const before = seen(STARTED, times, at(0));
  expect(newSince(before, seen(STARTED, times, at(16_000)))).toMatchObject([{ cpu: true, listed: true, count: 0 }]);
  const later = `${STARTED}
   90     1 me       Fri Dec 25 14:23:09 2026   0:00.40 /usr/bin/git fetch secret
   91     1 me       Fri Dec 25 14:24:09 2026   0:09.00 /opt/sdk/emulator/helper
   92     1 other    Fri Dec 25 14:24:09 2026   0:09.00 /usr/bin/git fetch`;
  const found = newSince(before, seen(later, times, at(16_000)));
  expect(found).toMatchObject([{ cpu: true, listed: false, count: 1, peak: 2.5, sum: 2.5, loads: 0 }]);
  const line = besideLine(found);
  expect(line).toMatch(/^SOMETHING RAN BESIDE IT, count=1; CPU count=1 peak=2\.500% /);
  expect(line + JSON.stringify(found)).not.toMatch(/git|helper|secret|14:2/);
  expect(() => seen(PS, times)).toThrow('CPU counter unavailable');
  // The number of an ended process can come back: a device that started again is load.
  const again = seen(
    STARTED.replace('14:00:00 2026   0:01.00 /opt', '14:30:00 2026   0:00.10 /opt'),
    times,
    at(16_000),
  );
  expect(marksOf([newSince(before, again)]).load).toBe(true);
});

test('the lanes are a fixed list, and a file that is gone is an error without its path', () => {
  expect(() => lanesOf('# nobody')).toThrow('empty');
  for (const wrong of ['lane-a', 'lane-a one.jsonl', 'lane-a /a/*.jsonl'])
    expect(() => lanesOf(wrong), wrong).toThrow('not');
  expect(() => lanesOf('a /one\na /two')).toThrow('twice');
  const gone = () => {
    throw new Error('no such file /a/one.jsonl');
  };
  expect(() => look({ lanes: LANES, patterns: [], ps: () => STARTED, time: gone, user: 'me', self: 71 })).toThrow(
    /^lane clock unavailable$/,
  );
});

const WOKE = { lane: true };
const ALARM = 'SOMETHING RAN BESIDE IT, count=1';
const CLEAN = 'nothing of ours was seen beside it';

test('what ran beside a lease is in the line of its round, and stands before the answer', () => {
  const looks: object[][] = [[], [], [WOKE]];
  const { lines, said } = runLease({ beside: (inside) => (inside ? [] : (looks.shift() ?? [])) });
  expect(lines.filter((line) => line.beside)).toMatchObject([{ round: 1, beside: [WOKE] }]);
  expect(said.at(-1)).toBe(ALARM);
  const text = (all: object[]) => all.map((line) => JSON.stringify(line)).join('\n') + '\n';
  expect(besideOf([text(lines), text(runLease().lines)])).toEqual({
    line: `lease 1: ${ALARM}\nlease 2: ${CLEAN}`,
    alarm: true,
  });
  expect(besideOf([text(runLease().lines)])).toEqual({ line: `lease 1: ${CLEAN}`, alarm: false });
});

test('a lease looks between two sides too, and an agent that was there only then marks its round', () => {
  // The looks: two of the start, then for each round one after each side.
  const states = Array.from({ length: 60 }, (_, i) => (i === 3 ? agent('0:00.70') : ''));
  const { lines } = runLease({ beside: agentWatcher(states).next });
  const agents = lines.map(({ round, beside = [] }) => ({
    round,
    agents: (beside as { agent?: boolean }[]).filter((one) => one.agent),
  }));
  expect(agents.filter((line) => line.agents.length)).toMatchObject([{ round: 0, agents: [{ inside: true }] }]);
});

test('a row is judged with all rounds and without the marked ones, by the rule of its plan', () => {
  const ran = (odd: number[], of = PLAN) =>
    answerOf(
      of,
      [0, 1].map((first) =>
        rounds(12, 0)
          .map((times, i) => ({
            times,
            beside: odd.includes(first * 12 + i) ? [{ process: 'an agent', agent: true }] : [],
          }))
          .concat([{ end: 'whole' } as never])
          .map((line) => JSON.stringify(line))
          .join('\n'),
      ),
    );
  expect(ran([3])).toMatchObject({
    said: 'the same verdict without the 2 marked of 24 pairs',
    all: { answer: 'ok' },
    without: { answer: 'ok' },
  });
  expect(ran([3, 8]).closed).toContain('4 of 24 pairs are marked');
  // The planted side costs 10 % here, which a page without planted work must not show.
  expect(ran([3], { ...PLAN, plantedCosts: false } as never).all?.answer).toBe('CANNOT ANSWER (planted side)');
});

test('a round that breaks off names what ran beside it, though it has no line', () => {
  const looks: object[][] = [[], [], [WOKE]]; // the first one remembers, the second is after round 1, the third after the error
  const { lines, said } = runLease({ breaks: 5, beside: (inside) => (inside ? [] : looks.shift()!) });
  expect(lines.at(-1)).toMatchObject({
    end: 'broke off',
    finished: 1,
    reason: 'the last text is not on the screen',
    beside: [WOKE],
  });
  expect(said.at(-2)).toBe(ALARM);
});

test('a last look that fails is "not known", and the first error stays the reason', () => {
  let looks = 0;
  const beside = (inside?: boolean) => {
    if (!inside && looks++ === 2) throw new Error('ps failed');
    return [];
  };
  const { lines, said } = runLease({ breaks: 5, beside });
  expect(lines.at(-1)).toMatchObject({
    reason: 'the last text is not on the screen',
    beside: [{ unknown: true }],
  });
  expect(said.at(-2)).toBe('NOT KNOWN what ran beside its end: the last look failed');
  expect(alarmed(lastLook(beside))).toBe(false);
  // Before the first look there is nothing to compare with: such a lease has not started.
  expect(runLease({ free: () => 0, beside }).lines.at(-1)).not.toHaveProperty('beside');
});

test('with an alarm no number is printed before the decision', () => {
  const numbers = () => '+1.25 %';
  for (const found of [[WOKE], [{ unknown: true }]]) {
    const given = { line: besideLine(found), alarm: alarmed(found), file: 'res/lease', numbers };
    expect(printed({ ...given, decided: false })).toBe(
      `${given.line}\nno numbers before the audit has decided. They are in res/lease`,
    );
    expect(printed({ ...given, decided: true })).toBe(`${given.line}\n+1.25 %`);
  }
  const { next } = agentWatcher(['']);
  next();
  const quiet = next();
  expect(quiet).not.toEqual([]);
  expect(alarmed(quiet)).toBe(false);
  expect(besideLine(quiet)).toMatch(new RegExp(`^${CLEAN}; CPU count=0 `));
  expect(printed({ line: CLEAN, alarm: false, decided: false, file: 'f', numbers })).toBe(`${CLEAN}\n+1.25 %`);
});

test('a trial that breaks off names what ran beside its last start', () => {
  const trial = (breaks: number, looks: object[][]) => {
    const lines: Record<string, unknown>[] = [];
    let runs = 0;
    const whole = trialStarts({
      beside: () => looks.shift() ?? [],
      note: (line: Record<string, unknown>) => lines.push(line),
      rest: () => ({ freeMib: 40_000, load: 1 }),
      run: (page: string) => {
        if (runs++ === breaks) throw new Error('not three blocks');
        return { page, blocks: [1, 1, 1] };
      },
    });
    return { lines, whole };
  };
  const broken = trial(1, [[], [], [WOKE]]);
  expect(broken.whole).toBe(false);
  expect(broken.lines).toHaveLength(2);
  expect(broken.lines.at(-1)).toMatchObject({
    end: 'broke off',
    reason: 'not three blocks',
    beside: [WOKE],
  });
  const all = trial(-1, []);
  expect([all.whole, all.lines.length]).toEqual([true, 25]);
});

test('each line of the list has a reason, and none lets everything through', () => {
  expect(() => patternsOf('/opt/sdk/')).toThrow('missing program rule reason');
  expect(() => patternsOf('.* # all')).toThrow('unbounded program rule');
  expect(() => patternsOf(readFileSync(LIST, 'utf8'))).not.toThrow();
});

test('the control is the plain difference of the two runs of main, the others are against their mean', () => {
  const { whole } = judge(
    [[...Array(12)].map(() => ({ main1: 100, main2: 102, new: 102.01, planted: 111.1 }))],
    12,
  ) as {
    whole: Record<string, { change: number }>;
  };
  expect(whole.control.change).toBeCloseTo(2);
  expect(whole.new.change).toBeCloseTo(1);
  expect(whole.planted.change).toBeCloseTo(10);
});

test('a page without planted work has to stay at 3 % on the planted side, and a keep page is timed like an update', () => {
  const rounds = (planted: number) => [[...Array(12)].map(() => ({ main1: 100, main2: 100, new: 101, planted }))];
  expect(judge(rounds(101), 12, false).answer).toBe('ok');
  expect(judge(rounds(110), 12, false).answer).toBe('CANNOT ANSWER (planted side)');
  expect(judge(rounds(101), 12).answer).toBe('CANNOT ANSWER (planted side in lease 1)');
  expect(judge(rounds(110), 12).answer).toBe('ok');
  const plan = { ...PLAN, kind: 'keep', page: 'text-styles-keep' };
  expect(checkedPlan(plan)).toBe(plan);
  expect(() => checkedPlan({ ...plan, plantedCosts: 'no' })).toThrow('true or false');
  expect(timeOf(plan, 'text-styles-keep updateMs=2.5 blocks=2.5 tookMs=9000')).toBe(2.5);
});

test('there is no answer before the last lease has ended', () => {
  const text = (lines: object[]) => lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
  const ended = text(runLease().lines);
  expect(() => finishedRounds(PLAN, [ended, undefined])).toThrow('lease 2 of 2 has not ended');
  expect(() => finishedRounds(PLAN, [ended, text(runLease().lines.slice(0, -1))])).toThrow(
    'lease 2 of 2 has not ended',
  );
  const both = finishedRounds(PLAN, [ended, ended]);
  expect(both.map((one) => one.length)).toEqual([12, 12]);
  const said = report(PLAN, judge(both, 24));
  expect(said).toContain('text-label-remount remountMs: ok');
  expect(said.match(/decides nothing alone/g)).toHaveLength(2);
});

test('the chance grows with the rounds, and falls with the spread', () => {
  const ok = (spread: number, count: number) => chance({ spread, rounds: count, leases: 2, tries: 200 }).ok;
  expect(ok(2, 48)).toBeGreaterThan(0.95);
  expect(ok(3.8, 24)).toBeLessThan(0.5);
  expect(ok(3.8, 96)).toBeGreaterThan(ok(3.8, 48));
  expect(ok(8, 48)).toBeLessThan(0.05);
});

test('the trial finds whether more remounts help', () => {
  expect(startOf('text-label-remount remountMs=31 blocks=30,31,32 tookMs=27000')).toEqual({
    page: 'text-label-remount',
    blocks: [30, 31, 32],
    tookMs: 27000,
  });
  expect(() => startOf('text-label-remount remountMs=31 blocks=30 tookMs=9000')).toThrow('not three blocks');
  expect(spreadOf([99, 101])).toBeCloseTo(2);
  const wave = (n: number, step: number) => Math.sin(n * step + 1);
  const starts = (process: number, block: number) =>
    Array.from({ length: 12 }, (_, n) => ({
      page: 'text-label-remount',
      blocks: [0, 1, 2].map((b) => 30 * (1 + process * wave(n, 2.1) + block * wave(n * 3 + b, 1.7))),
      tookMs: 27_000,
      seconds: 34,
    }));
  const inside = table(starts(0, 0.03));
  expect(inside[2].spread).toBeLessThan(inside[0].spread * 0.75);
  const outside = table(starts(0.05, 0.002));
  expect(outside[2].spread).toBeGreaterThan(outside[0].spread * 0.9);
  expect(chosen(outside)).toBeUndefined();
  expect(inside.map(({ seconds }) => seconds)).toEqual([16, 25, 34]);
  expect(chosen(table(starts(0.005, 0.005)))?.ok).toBeGreaterThan(0.9);
  expect(trialReport(starts(0.05, 0.002))).toContain('no time: two leases are not enough');
  expect(trialReport(starts(0.05, 0.002))).toContain('text-wrapped-remount: 0 of 12 starts, NO ANSWER');
});

/** Runs the device's program with a clock of the test: each `sleep` moves on to the next number of ms. */
function watch(blocks: number, work: number[]) {
  const folder = mkdtempSync(join(tmpdir(), 'bake-watch-'));
  try {
    let ms = 5000;
    const looks = work.map((spent) => (ms += spent));
    writeFileSync(join(folder, 'stat'), '5000000000 7 7\n');
    const program = `i=0; sleep() { set -- ${looks.join(' ')}; [ $i -lt $# ] && shift $i; echo "$1\${1:+000000} 7 7" >stat; i=$((i+1)); }\n`;
    const { stdout, status } = spawnSync('sh', ['-c', program + waiting('stat', blocks)], {
      cwd: folder,
      encoding: 'utf8',
    });
    return { said: stdout.trim().split('\n'), status };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
const busy = (looks: number, ms = 100) => Array<number>(looks).fill(ms);

test('the device waits for the end of each block', () => {
  const rest = [0, 1, 0, 0, 1, 0];
  const { said, status } = watch(3, [
    0,
    0,
    0,
    ...busy(20),
    ...rest,
    ...busy(18, 110),
    10,
    ...rest,
    ...busy(20),
    ...rest,
  ]);
  expect(status).toBe(0);
  expect(said).toEqual(['5000000000', '7001000000', '8993000000', '10995000000']);
});

test('work of the start is no block', () => {
  const { said } = watch(1, [40, 40, 0, 0, 0, ...busy(20), 0, 0]);
  expect(said).toEqual(['5000000000', '7080000000']);
});

test('blocks of the same work are read, others end the run', () => {
  expect(blocksOf('5000000000\n6800000000\n8600000000\n', 2)).toEqual([30, 30]);
  expect(() => blocksOf('5000000000\nlate\n', 1)).toThrow('not 1 blocks');
  expect(() => blocksOf('5000000000\n6800000000\n', 2)).toThrow('not 2 blocks');
  expect(() => blocksOf('5000000000\n6800000000\n12800000000\n', 2)).toThrow('other work');
});
