import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { blocksOf, waiting } from './android.mjs';
import {
  alarmed,
  besideLine,
  judgedTwice,
  lanesOf,
  lastLook,
  look,
  marksOf,
  newSince,
  printed,
  watcher,
} from './beside.mjs';
import { isLoad, LIST, patternsOf, processesOf, programOf, unknown } from './host-processes.mjs';
import {
  additionsOf,
  chance,
  changesOf,
  judge,
  judgePlanted,
  median,
  orderOf,
  runsOf,
  summary,
} from './round-math.mjs';
import {
  answerOf,
  besideOf,
  checkedPlan,
  finishedRounds,
  fixedOf,
  lease,
  report,
  spaceRounds,
  timeOf,
} from './rounds.mjs';
import {
  answerOf as trialAnswer,
  chosen,
  report as trialReport,
  spreadOf,
  startOf,
  starts as trialStarts,
  table,
} from './trial.mjs';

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
  beside?: () => object[];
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
  const space = [34_000, 34_000, 30_999, 30_999];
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
const STARTED = PS.split('\n')
  .map((line) => line.replace(/^( *\d+ +\d+ \S+ +)/, '$1Fri Dec 25 14:00:00 2026 '))
  .join('\n');
const seen = (ps: string, times: Record<string, number>) =>
  look({
    lanes: LANES,
    patterns: patternsOf(EMULATOR),
    ps: () => ps,
    time: (file: string) => times[file]!,
    user: 'me',
    self: 71,
  });

test('a lane that wakes during a lease is seen after its pair, also when its commands are over', () => {
  // A real case: five entries of one lane beside a row, with a look after each pair of 16 seconds.
  const at = (time: string) => Date.parse(`2026-12-25T${time}`);
  const entries = ['14:16:57', '14:18:55', '14:21:10', '14:23:10', '14:47:30'].map(at);
  const file = (now: number) => entries.findLast((entry) => entry <= now) ?? 0;
  let now = at('14:09:42');
  const next = watcher('', () => seen(STARTED, { '/a/one.jsonl': 0, '/a/two.jsonl': file(now) }));
  const found: object[] = [...next()];
  for (; now < at('14:51:14');) {
    now += 16_000;
    found.push(...next());
  }
  expect(found).toEqual(
    ['14:16:57', '14:18:55', '14:21:10', '14:23:10', '14:47:30'].map((time) => ({
      lane: 'lane-b',
      at: time,
    })),
  );
  expect(besideLine(found)).toContain('RAN BESIDE IT, 5 times: lane lane-b at 14:16:57');
});

test('a process of ours that starts during a lease is seen with its time and without its arguments', () => {
  const times = { '/a/one.jsonl': 1, '/a/two.jsonl': 2 };
  const before = seen(STARTED, times);
  expect(newSince(before, seen(STARTED, times))).toEqual([]);
  const later = `${STARTED}
   90     1 me       Fri Dec 25 14:23:09 2026 /usr/bin/git fetch secret
   91     1 me       Fri Dec 25 14:24:09 2026 /opt/sdk/emulator/helper
   92     1 other    Fri Dec 25 14:24:09 2026 /usr/bin/git fetch`;
  const found = newSince(before, seen(later, times));
  expect(found).toEqual([
    { process: 'git', at: '14:23:09', listed: false },
    { process: 'helper', at: '14:24:09', listed: true },
  ]);
  expect(besideLine(found)).toBe(
    'SOMETHING RAN BESIDE IT, 1 times: git at 14:23:09; new processes of known programs: helper 1',
  );
  expect(() => seen(PS, times)).toThrow('does not say when');
  // The number of an ended process can come back.
  expect(newSince(before, seen(STARTED.replace('14:00:00 2026 /opt', '14:30:00 2026 /opt'), times))).toHaveLength(1);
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
    /^the session file of lane-a cannot be read$/,
  );
});

const WOKE = { lane: 'lane-b', at: '14:23:10' };
const ALARM = 'SOMETHING RAN BESIDE IT, 1 times: lane lane-b at 14:23:10';
const CLEAN = 'nothing of ours was seen beside it';

test('what ran beside a lease is in the line of its round, and stands before the answer', () => {
  const looks: object[][] = [[], [], [WOKE]];
  const { lines, said } = runLease({ beside: () => looks.shift() ?? [] });
  expect(lines.filter((line) => line.beside)).toMatchObject([{ round: 1, beside: [WOKE] }]);
  expect(said.at(-1)).toBe(ALARM);
  const text = (all: object[]) => all.map((line) => JSON.stringify(line)).join('\n') + '\n';
  expect(besideOf([text(lines), text(runLease().lines)])).toEqual({
    line: `lease 1: ${ALARM}\nlease 2: ${CLEAN}`,
    alarm: true,
  });
  expect(besideOf([text(runLease().lines)])).toEqual({ line: `lease 1: ${CLEAN}`, alarm: false });
});

test('a round that breaks off names what ran beside it, though it has no line', () => {
  const looks: object[][] = [[], [], [WOKE]]; // the first one remembers, the second is after round 1, the third after the error
  const { lines, said } = runLease({ breaks: 5, beside: () => looks.shift()! });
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
  const beside = () => {
    if (looks++ === 2) throw new Error('ps failed');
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
  const known = [{ process: 'helper', at: '14:24:09', listed: true }];
  expect(alarmed(known)).toBe(false);
  expect(besideLine(known)).toMatch(new RegExp(`^${CLEAN}; new processes`));
  expect(printed({ line: CLEAN, alarm: false, decided: false, file: 'f', numbers })).toBe(`${CLEAN}\n+1.25 %`);
});

const CASES: {
  name: string;
  total: number;
  pairs: number[];
  load?: boolean;
  unknown?: boolean;
  answers: [string, string];
  closed?: string;
  said?: string;
}[] = JSON.parse(readFileSync(new URL('twice-cases.json', import.meta.url), 'utf8'));

test('the verdict is given twice, in the same way as twice.py does it', () => {
  for (const { name, total, pairs, load = false, unknown: failed = false, answers, closed, said } of CASES) {
    const judged = (keep: (pair: number) => boolean) => ({
      answer: answers[pairs.length && !keep(pairs[0]!) ? 1 : 0],
    });
    const found = judgedTwice({ pairs, load, unknown: failed }, total, judged);
    expect({ closed: found.closed, said: found.said }, name).toEqual({ closed, said });
    expect(found.all?.answer, name).toBe(closed ? undefined : answers[0]);
  }
  expect(() => judgedTwice({ pairs: [0], load: false, unknown: false }, 9, () => ({ answer: 'ok' }))).toThrow(
    'no pair',
  );
});

const LOOKS: { name: string; looks: object[][]; pairs: number[]; load: boolean; unknown: boolean }[] = JSON.parse(
  readFileSync(new URL('marks-cases.json', import.meta.url), 'utf8'),
);

test('the marks of the looks, in the same way as twice.py does it', () => {
  for (const { name, looks, ...marks } of LOOKS) expect(marksOf(looks), name).toEqual(marks);
});

test('a build, a test, an install and a new device are load; a shell, an agent and a report are not', () => {
  for (const command of [
    '/usr/bin/java org.gradle.launcher.daemon.bootstrap.GradleDaemon',
    '/Users/me/.cargo/bin/cargo build --release',
    'node /repo/node_modules/vitest/vitest.mjs run',
    'node --max-old-space-size=4096 tools/check.ts --quick',
    'adb -s emulator-5554 install app.apk',
    'agent-device open --platform android',
    '/sdk/qemu-system-aarch64-headless -avd b',
  ])
    expect(isLoad(command), command).toBe(true);
  for (const command of [
    '/usr/bin/git fetch',
    '/Users/me/.local/bin/mk report',
    'codex --version',
    'claude --output-format stream-json',
    'sh -c cargo build',
    'node tests/e2e/mcp.ts',
    'node /opt/tools/server.js --config vitest',
    'adb devices',
    'sleep 3300',
  ])
    expect(isLoad(command), command).toBe(false);
  // The list lets a program through, but not a second device.
  expect(isLoad('/usr/bin/xcodebuild -version', true)).toBe(false);
  expect(isLoad('/sdk/qemu-system-aarch64-headless -avd b', true)).toBe(true);
});

/** A lease with these programs in `ps` at the looks after its rounds, and with one lane that woke in some of them. */
function leaseBeside(programs: Record<number, string>, woke: number[] = []) {
  let looks = 0;
  const next = watcher('', () => {
    const round = looks++;
    const lines = Object.entries(programs).filter(([, line]) => round >= Number(line.split(' ')[0]));
    const alive = lines
      .filter(([until]) => round <= Number(until))
      .map(([, line]) => line.split(' ').slice(1).join(' '));
    return seen([STARTED, ...alive].join('\n'), {
      '/a/one.jsonl': 0,
      '/a/two.jsonl': woke.filter((one) => one <= round).length,
    });
  });
  return runLease({ beside: next }).lines;
}
const asText = (lines: object[]) => lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
const program = (from: number, command: string) => `${from} 90 1 me Fri Dec 25 14:23:09 2026 ${command}`;

test('planted, ours without load: a turn of a lane marks its round, and the verdict holds', () => {
  const texts = [asText(leaseBeside({}, [4])), asText(leaseBeside({}))];
  const found = answerOf(PLAN, texts);
  expect(found.said).toBe('the same verdict without the 1 marked of 24 pairs');
  expect(found.all?.answer).toBe('ok');
});

test('planted, not known: a program marks the round in which it was first seen, and the next one', () => {
  const texts = [asText(leaseBeside({})), asText(leaseBeside({ 6: program(5, '/opt/bin/codex --version') }))];
  expect(answerOf(PLAN, texts).said).toBe('the same verdict without the 2 marked of 24 pairs');
  // The last round of a lease marks nothing in the next one, which is another boot.
  const last = [asText(leaseBeside({ 12: program(12, '/opt/bin/codex') })), asText(leaseBeside({}))];
  expect(answerOf(PLAN, last).said).toBe('the same verdict without the 1 marked of 24 pairs');
  // One that stays is there for both sides of all later rounds.
  const long = leaseBeside({ 99: program(3, '/opt/bin/codex') });
  expect(marksOf(long.filter((line) => line.times).map((line) => (line.beside ?? []) as object[])).pairs).toEqual([
    3, 4,
  ]);
  expect(besideOf([asText(long)]).line).toBe('lease 1: SOMETHING RAN BESIDE IT, 1 times: codex at 14:23:09');
  expect(answerOf(PLAN, [asText(long), asText(leaseBeside({}))]).all?.answer).toBe('ok');
});

test('planted, ours with load: a build voids the row, also in one round of one lease', () => {
  const lines = leaseBeside({ 5: program(5, '/usr/bin/java org.gradle.wrapper.GradleWrapperMain') });
  const found = answerOf(PLAN, [asText(lines), asText(leaseBeside({}))]);
  expect(found).toEqual({ closed: 'VOID: a build, a test, an install or a device ran beside it' });
  expect(besideOf([asText(lines)]).line).toBe('lease 1: LOAD OF OURS RAN BESIDE IT, 1 times: java at 14:23:09');
});

test.each([
  [
    'a booting iOS simulator',
    'Runtimes/iOS 18.1.simruntime/Contents/Resources/RuntimeRoot/sbin/launchd_sim',
    '/x/a b.plist',
  ],
  [
    'Java of Android Studio',
    'Android Studio.app/Contents/jbr/Contents/Home/bin/java',
    '-cp /x/a b.jar org.gradle.Main',
  ],
])('planted, ours with load below a path with a space: %s voids the row', (_, path, words) => {
  const folder = mkdtempSync(join(tmpdir(), 'beside-'));
  try {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '');
    const lines = leaseBeside({ 5: program(5, `${file} ${words}`) });
    const name = path.split('/').at(-1);
    expect(besideOf([asText(lines)]).line).toBe(`lease 1: LOAD OF OURS RAN BESIDE IT, 1 times: ${name} at 14:23:09`);
    expect(answerOf(PLAN, [asText(lines), asText(leaseBeside({}))])).toEqual({
      closed: 'VOID: a build, a test, an install or a device ran beside it',
    });
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a program ends where its file ends, and a script too', () => {
  const folder = mkdtempSync(join(tmpdir(), 'beside-'));
  try {
    // A folder with the name of the first word is not the program.
    mkdirSync(join(folder, 'my'));
    mkdirSync(join(folder, 'my tools/vitest'), { recursive: true });
    const [node, script] = ['my tools/node', 'my tools/vitest/run.mjs'].map((path) => join(folder, path));
    for (const file of [node, script]) writeFileSync(file, '');
    expect(programOf(node)).toEqual([node, '']);
    expect(programOf(`${node} -v`)).toEqual([node, '-v']);
    expect(isLoad(`${node} --enable-source-maps ${script} run`)).toBe(true);
    expect(isLoad(`${node} --enable-source-maps /srv/a.js ${script}`)).toBe(false);
    // Nothing is there: up to the first space, as before.
    expect(programOf(`${folder}/gone away/java -v`)).toEqual([`${folder}/gone`, 'away/java -v']);
    // A name that is too long for a path is no error.
    const long = `/gone ${'x'.repeat(300)} ${'y '.repeat(2000)}`;
    expect(programOf(long)[0]).toBe('/gone');
    expect(programOf('sh -c cargo build')).toEqual(['sh', '-c cargo build']);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a build is load also in the file of a lease that the check before this rule wrote', () => {
  const old = (process: string, listed = false) => [[], [{ process, at: '14:23:09', listed }], []];
  expect(marksOf(old('cargo')).load).toBe(true);
  expect(marksOf(old('qemu-system-aarch64-headless', true)).load).toBe(true);
  expect(marksOf(old('codex'))).toEqual({ pairs: [2, 3], load: false, unknown: false });
  expect(marksOf(old('helper', true)).pairs).toEqual([]);
});

test('a verdict that hangs on one marked round is not told', () => {
  // The planted side is in rounds 2, 4, ... 12. Three small ones of six are too many for its middle, two are not.
  const lines = leaseBeside({}, [4]) as { round?: number; times?: Record<string, number> }[];
  const small = lines.map((line) =>
    [1, 3, 5].includes(line.round ?? -1) ? { ...line, times: { ...line.times, planted: 32 } } : line,
  );
  const times = small.flatMap((line) => (line.times ? [line.times] : []));
  const other = rounds(12, 0);
  expect(judge([times, other], 24).answer).toBe('CANNOT ANSWER (planted side in lease 1)');
  expect(judge([times.filter((_, i) => i !== 3), other], 23).answer).toBe('ok');
  expect(answerOf(PLAN, [asText(small), asText(leaseBeside({}))])).toEqual({
    closed: 'CANNOT ANSWER: with all pairs and without the marked ones the verdict is not the same. To the audit',
  });
});

test('a program that was there before the first round marks nothing', () => {
  const before = seen(STARTED, { '/a/one.jsonl': 1, '/a/two.jsonl': 1 });
  const same = seen(STARTED, { '/a/one.jsonl': 1, '/a/two.jsonl': 1 });
  expect(marksOf([newSince(before, same)])).toEqual({ pairs: [], load: false, unknown: false });
});

test('the trial decides with all starts and without the marked ones', () => {
  const starts = (spread: number) =>
    Array.from({ length: 24 }, (_, n) => ({
      page: n % 2 ? 'text-label-remount' : 'text-wrapped-remount',
      blocks: [1, 1.001, 0.999].map((block) => 30 * block * (1 + spread * Math.sin(n * 2.1))),
      tookMs: 27_000,
      seconds: 34,
      beside: [] as object[],
    }));
  const quiet = starts(0.003);
  quiet[5]!.beside = [WOKE];
  const { said, all } = trialAnswer(quiet);
  expect(said).toBe('the same verdict without the 1 marked of 24 pairs');
  expect(all?.text).not.toContain('NO ANSWER');
  // One start of the label page is far off, and a lane woke beside it.
  const apart = starts(0.003);
  apart[5] = { ...apart[5]!, blocks: [90, 90, 90], beside: [WOKE] };
  expect(trialAnswer(apart).closed).toContain('the verdict is not the same');
  quiet[5]!.beside = [{ process: 'java', at: '14:23:09', listed: false, load: true }];
  expect(trialAnswer(quiet).closed).toMatch(/^VOID/);
}, 30_000); // it calculates the chances four times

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
  expect(() => patternsOf('/opt/sdk/')).toThrow('no reason');
  expect(() => patternsOf('.* # all')).toThrow('for everything');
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

/** The file of a lease with these times and this free space before each round. */
const spaceText = (times: object[], free: number[]) =>
  asText([
    { boot: 'a', free: 40_000 },
    ...times.map((one, n) => ({ round: n, free: free[n] ?? 40_000, times: one })),
    { end: 'whole', finished: times.length, free: free[times.length] ?? 40_000 },
  ]);

test('a fall of the free space by more than 3,000 MiB names the round before it and the one after it', () => {
  const quiet = spaceText(rounds(12, 0), []);
  expect(spaceRounds([quiet, quiet])).toEqual([]);
  // In the second lease the reading before round 5 is lower: round 4 of it, counted on from 12, and round 5.
  const fell = (to: number) => spaceText(rounds(12, 0), [...Array(4).fill(40_000), ...Array(9).fill(to)]);
  expect(spaceRounds([quiet, fell(36_999)])).toEqual([16, 17]);
  expect(spaceRounds([quiet, fell(37_000)])).toEqual([]);
  // More space is no fall. After the last round there is one round only.
  expect(spaceRounds([spaceText(rounds(12, 0), [36_000, 40_000]), quiet])).toEqual([]);
  expect(spaceRounds([spaceText(rounds(12, 0), [...Array(12).fill(40_000), 36_000]), quiet])).toEqual([12]);
  // What the audit named for a lease holds for that lease, and the reading for the others.
  expect(spaceRounds([fell(30_000), fell(30_000)], fixedOf(['judge', '--space=1:8,9']))).toEqual([8, 9, 16, 17]);
  expect(() => spaceRounds([quiet, quiet], { 1: [13] })).toThrow('no such round');
  for (const wrong of ['--space=8,9', '--space=1:', '--space=1:8, 9'])
    expect(() => fixedOf([wrong])).toThrow('not --space');
});

test('planted, the disk: the third verdict has to be the same as the other two', () => {
  const same = [spaceText(rounds(12, 0), []), spaceText(rounds(12, 0), [])];
  const found = answerOf(PLAN, same, [8, 9]);
  expect(found.said).toBe('no pair is marked\nand without rounds 8, 9, where the free space fell, it is the same too');
  expect([found.all?.answer, found.apart?.answer]).toEqual(['ok', 'ok']);
  expect(answerOf(PLAN, same).apart).toBeUndefined();
  // The new side is 9 % slower in 4 rounds of each lease. With them its range goes over the limit, and without them it is good.
  const [slow, good] = [rounds(12, 9), rounds(12, 0)];
  const text = spaceText([...good.slice(0, 4), ...slow.slice(4, 8), ...good.slice(8)], []);
  const fell = [5, 6, 7, 8, 17, 18, 19, 20];
  expect(answerOf(PLAN, [text, text]).all?.answer).not.toBe('ok');
  expect(answerOf(PLAN, same, fell).apart?.answer).toBe('ok');
  expect(answerOf(PLAN, [text, text], fell)).toEqual({
    closed: `CANNOT ANSWER: without rounds ${fell.join(', ')}, where the free space fell, the verdict is not the same. To the audit`,
  });
});

const BOOTS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const ALONE = {
  kind: 'update',
  page: 'text-wrapped-update',
  only: 'planted',
  addedMs: 3,
  rounds: 24,
  leases: 1,
  otherBoots: BOOTS,
  sides: { main: 'm', planted: 'p' },
};
/** Rounds of main, main, planted: `added` ms over main. The control has a small wave. */
const alone = (count: number, added: (round: number) => number, wave = 1) =>
  Array.from({ length: count }, (_, n) => {
    const main2 = 30 * (1 + ((n % 5) - 2) * 0.01 * wave);
    return { main1: 30, main2, planted: (30 + main2) / 2 + added(n) };
  });

test('planted side only: over six rounds each side runs as often first, second and third', () => {
  const orders = Array.from({ length: 6 }, (_, n) => orderOf(n, 'planted'));
  for (const side of ['main1', 'main2', 'planted'])
    for (const place of [0, 1, 2]) expect(orders.filter((order) => order[place] === side)).toHaveLength(2);
  expect(orders.flat()).toHaveLength(18);
});

test('planted side only: the plan needs the counted time, the boots before, one lease and no new side', () => {
  expect(checkedPlan(ALONE)).toBe(ALONE);
  expect(checkedPlan({ ...ALONE, rounds: 36 }).rounds).toBe(36);
  for (const wrong of [
    { only: 'new' },
    { addedMs: undefined },
    { addedMs: null },
    { addedMs: 0 },
    { addedMs: '3' },
    { otherBoots: undefined },
    { otherBoots: [] },
    { otherBoots: ['a'] },
    { leases: 2 },
    { rounds: 26 },
    { sides: { main: 'm' } },
    { sides: { main: 'm', new: 'n', planted: 'p' } },
    { only: undefined, sides: PLAN.sides },
  ])
    expect(() => checkedPlan({ ...ALONE, ...wrong }), JSON.stringify(wrong)).toThrow();
});

test('planted side only: the answer', () => {
  const answer = (rounds: ReturnType<typeof alone>) => judgePlanted([rounds], 24, 3).answer;
  expect(additionsOf([{ main1: 10, main2: 20, planted: 18 }])).toEqual([3]);
  for (const added of [1.5, 3, 4.5])
    expect(judgePlanted([[{ main1: 30, main2: 30, planted: 30 + added }]], 1, 3).answer).toBe('passes');
  expect(answer(alone(24, () => 1.4))).toBe('CANNOT ANSWER (planted side: its middle)');
  expect(answer(alone(24, () => 4.6))).toBe('CANNOT ANSWER (planted side: its middle)');
  // The middle is right, but nearly half of the rounds show nothing.
  expect(answer(alone(24, (n) => (n % 24 < 11 ? -1 : 3)))).toBe('CANNOT ANSWER (planted side: its range)');
  expect(answer(alone(24, () => 3, 8))).toBe('CANNOT ANSWER (control)');
  expect(answer(alone(21, () => 3))).toBe('VOID (21 of 24 rounds)');
  expect(answer(alone(22, () => 3))).toBe('passes');
});

const aloneText = (rounds: object[], marked: number[] = []) =>
  [
    { boot: 'a', free: 40_000, load: 1 },
    ...rounds.map((times, round) => ({
      round,
      load: 1,
      free: 40_000,
      times,
      ...(marked.includes(round + 1) && { beside: [{ lane: 'lane-b', at: '14:23:10' }] }),
    })),
    { end: 'whole', finished: rounds.length, free: 40_000 },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n') + '\n';

test('planted side only: the marked rounds and those of the disk are judged apart, by the same rule', () => {
  const steadyOnes = aloneText(
    alone(24, () => 3),
    [4],
  );
  const found = answerOf(ALONE, [steadyOnes], [8, 9]);
  expect(found.said).toContain('without rounds 8, 9');
  expect([found.all.answer, found.without.answer, found.apart.answer]).toEqual(['passes', 'passes', 'passes']);
  // 17 rounds of 24 show the work. Without six of them it is 11 of 18, and the range reaches the ones that show nothing.
  const weak = aloneText(alone(24, (n) => (n < 17 ? 3 : -1)));
  expect(answerOf(ALONE, [weak]).all.answer).toBe('passes');
  expect(answerOf(ALONE, [weak], [1, 2, 3, 4, 5, 6]).closed).toContain('To the audit');
  expect(
    answerOf(ALONE, [
      aloneText(
        alone(24, () => 3),
        [2, 6, 10, 14],
      ),
    ]).closed,
  ).toBeTruthy(); // more than 15 %
  expect(report(ALONE, found.all)).toMatch(
    /^text-wrapped-update updateMs, planted side only: passes\ncontrol .* %.*\nplanted \+3\.00 ms .* counted 3 ms, .* \+1\.50 and \+4\.50$/,
  );
});

test('planted side only: a lease does not start on a boot of a lease before', () => {
  const start = (boot: string) => {
    const lines: Record<string, unknown>[] = [];
    const sides: string[] = [];
    const whole = lease(ALONE, {
      free: () => 40_000,
      boot: () => boot,
      known: () => {},
      beside: () => [],
      load: () => 1,
      write: (line: Record<string, unknown>) => lines.push(line),
      say: () => {},
      run: (side: string) => {
        sides.push(side);
        return 'text-wrapped-update updateMs=33.5 blocks=33.5 tookMs=1\n';
      },
    });
    return { lines, sides, whole };
  };
  for (const boot of BOOTS) {
    const { lines, sides, whole } = start(boot);
    expect([whole, sides.length]).toEqual([false, 0]);
    expect(lines.at(-1)).toMatchObject({ finished: 0, reason: 'the boot of a lease before: it needs a cold start' });
  }
  const { lines, sides, whole } = start('33333333-3333-4333-8333-333333333333');
  expect([whole, sides.length]).toEqual([true, 72]);
  expect(new Set(sides)).toEqual(new Set(['main1', 'main2', 'planted']));
  expect(Object.keys(lines[1]!.times as object).sort()).toEqual(['main1', 'main2', 'planted']);
});
