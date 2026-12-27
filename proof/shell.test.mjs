// The real d.sh, cost.sh, run5.sh and first-look.py with a made-up ps, adb, load and clock. Nothing real is looked at, installed or timed.
//   KIT=<folder with beside.mjs and host-processes.mjs> node --test proof/shell.test.mjs
// The copies of d.sh and d.py run 8 pairs in place of 160. Everything else in them is as it is.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const { KIT, PYTHON = 'python3', BASH_BIN = 'bash' } = process.env;
if (!KIT) throw new Error('KIT is not set');
const WINDOWS = process.platform === 'win32';
const PAIRS = 8; // one marked pair is below 15 %, two are above
const slash = (path) => path.replaceAll('\\', '/');
const realPython = slash(
  execFileSync(PYTHON, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim(),
);
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// Loaded into each node of the scripts: ps answers from the scenario, and a wait moves the clock only.
const FAKE = `
import child from 'node:child_process';
import os from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const { BOX, SCENARIO } = process.env;
const day = 'Fri Dec 25 13:00:00 2026';
let elapsed = 0;
os.cpus = () => [{times:{user:elapsed, nice:0, sys:0, irq:0}}];
process.hrtime.bigint = () => BigInt(elapsed) * 1000000n;
const line = (pid, parent, full, args, cpu='0:01.00') => [pid, parent, 'me', ...(full ? [day, cpu] : []), args].join(' ');
child.execFileSync = (program, args) => {
  if (program !== 'ps') throw new Error('not made up: ' + program);
  const full = args.join(' ').includes('lstart');
  const count = BOX + '/looks';
  const index = existsSync(count) ? Number(readFileSync(count, 'utf8')) : 0;
  const look = Math.max(0,index-1); // two snapshots at the baseline
  elapsed = index*10000;
  if (full) writeFileSync(count, String(index + 1));
  const there = full ? JSON.parse(SCENARIO).filter(({ from, to }) => look >= from && look <= to) : [];
  return [
    line(process.pid, 1, full, 'node beside.mjs'),
    line(900001, 1, full, '/opt/sdk/emulator -avd made-up'),
    ...there.map(({ from, args, cpu }) => line(900010 + from, 1, full, args, cpu)),
  ].join('\\n');
};
os.userInfo = () => ({ username: 'me' });
syncBuiltinESMExports();
let ahead = 0;
const now = Date.now;
Date.now = () => now() + ahead;
Atomics.wait = (_, __, ___, ms) => { ahead += ms; return 'timed-out'; };
`;
const ADB = `#!/usr/bin/env bash
all="$*"
case "$*" in
  *get-state) echo device;;
  *getprop*) echo 28;;
  *"--ei row "*) names=(KRW "KRW name" - - decimal - - "sign always" unit); row=\${all##*--ei row }; row=\${row%% *}
    echo "INTLBENCH \${names[$row]}: format 5 ns, 10 bytes; first use of a formatter 6 ns, 20 bytes; 3 objects; list of 100 7 ns; numbers 2 to 100 990000 ns";;
  *%22tw-*) k=\${all##*%22tw-}; echo "INTLCOST tw-\${k%%%*} ko 1000000 zh 1010000 later ko 20000 zh 20100";;
  *%22ko%22*) echo "INTLCOST ko first 1000000 list 2000000 later 20000 length 9";;
esac
exit 0
`;
// The load and the space are made up. The other scripts are run by the real python.
const PYTHON_STUB = `#!/usr/bin/env bash
case "$*" in
  *getloadavg*) exit \${BUSY:-0};;
  *"machine.py start"*) echo "load 1.00, 40000 MiB free"; exit 0;;
  *machine.py*) echo "12:00:00 1.00 1.00 1.00 40000" >> "$3"; exit 0;;
  *first-look.py*) [ -z "$NO_KILL" ] || exit 0;;
esac
exec "${realPython}" "$@"
`;

function box(scenario) {
  const root = slash(mkdtempSync(join(tmpdir(), 'bn-shell-')));
  const at = (...parts) => {
    const path = [root, ...parts].join('/');
    mkdirSync(dirname(path), { recursive: true });
    return path;
  };
  const stub = (name, text) => {
    writeFileSync(at('bin', name), text);
    chmodSync(at('bin', name), 0o755);
  };
  writeFileSync(at('fake.mjs'), FAKE);
  stub(
    'node',
    `#!/usr/bin/env bash\nexec "${slash(process.execPath)}" --import "${pathToFileURL(at('fake.mjs')).href}" "$@"\n`,
  );
  stub('adb', ADB);
  // The one of Git for Windows writes a star before a name.
  if (WINDOWS)
    stub('shasum', `#!/usr/bin/env bash\n/usr/bin/core_perl/shasum "$@" | sed 's/ [*]/  /'; exit \${PIPESTATUS[0]}\n`);
  stub('ps', '#!/usr/bin/env bash\necho made-up\n');
  stub('python3', PYTHON_STUB);
  const list = 'home/bn-evidence/air-run-list';
  for (const file of ['beside.mjs', 'host-processes.mjs']) copyFileSync(join(KIT, file), at(list, 'host/beside', file));
  writeFileSync(
    at(list, 'host/beside/host-processes.txt'),
    '/opt/sdk/emulator # the leased device\n/opt/agent/bin/agent # agent: a lane of ours\n',
  );
  writeFileSync(at(list, 'host/lanes.txt'), 'lane-a agent\n');
  for (const file of ['run5.sh', 'first-look.py']) copyFileSync(join(REPO, 'proof', file), at(list, 'proof', file));
  writeFileSync(at(list, 'proof/foreign.sh'), '');
  const kits = { 'run-667': 'home/bn-evidence/i505-build/number-options/run4', 'run-1137': 'cost' };
  for (const [from, to] of Object.entries(kits)) {
    const files = [
      'judge.py',
      'twice.py',
      'machine.py',
      'beside.sha256',
      ...(to === 'cost' ? ['cost.sh', 'cost.py'] : ['d.sh', 'd.py']),
    ];
    for (const file of files) copyFileSync(join(REPO, from, file), at(to, file));
    for (const [file, was, is] of [
      ['d.sh', 'PAIRS=160;;', `PAIRS=${PAIRS};;`],
      ['d.py', 'CONTROL = 160 ', `CONTROL = ${PAIRS} `],
    ]) {
      if (to === 'cost') continue;
      const text = readFileSync(at(to, file), 'utf8');
      assert.equal(text.split(was).length, 2, `${file} has not one "${was}"`);
      writeFileSync(at(to, file), text.replace(was, is));
    }
    for (const apk of ['old.apk', 'new.apk', 'base.apk', 'head.apk']) writeFileSync(at(to, apk), apk);
    writeFileSync(
      at(to, 'beside.sha256'),
      ['beside.mjs', 'host-processes.mjs'].map((file) => `${sha(at(list, 'host/beside', file))}  ${file}\n`).join(''),
    );
    const sums = files.map((file) => `${sha(at(to, file))}  ${file}\n`).join('');
    writeFileSync(at(to, to === 'cost' ? 'on667.sha256' : 'd.sha256'), sums);
  }
  const env = {
    ...process.env,
    HOME: `${root}/home`,
    BOX: root,
    SCENARIO: JSON.stringify(scenario),
    RUN5_OUT: `${root}/out`,
    ...(WINDOWS && { NO_KILL: '1' }), // os.kill of Windows ends other programs
  };
  const run = (command, more = {}) =>
    new Promise((done) =>
      execFile(
        BASH_BIN,
        [
          '-c',
          `box=$BOX; ! command -v cygpath > /dev/null || box=$(cygpath -u "$BOX"); export PATH="$box/bin:$PATH" HOME="$box/home"; cd "$box" && ${command}`,
        ],
        { env: { ...env, ...more }, encoding: 'utf8', timeout: 240_000, maxBuffer: 1 << 26 },
        (error, out, err) => done({ code: error ? (error.code ?? error.signal) : 0, out: out + err }),
      ),
    );
  const read = (path) => (existsSync(at(path)) ? readFileSync(at(path), 'utf8') : '');
  return { run, read };
}

// The looks: 0 is the start. Pair n has look 2n - 1 between its sides and look 2n at its end.
const agent = (from, to = from) => ({ from, to, args: '/opt/agent/bin/agent serve' });
const program = (args, from, to = 1e9) => ({ from, to, args });
const D = 'bash home/bn-evidence/air-run-list/proof/run5.sh d-control made-up';
const TABLE = /== \(d\) numbers 2 to 100/;
const options = { concurrency: 4 };

test('run5.sh with d.sh', options, async (t) => {
  const part = (name, scenario, check, more) =>
    t.test(name, async () => {
      const { run, read } = box(scenario);
      const { code, out } = await run(D, more);
      check({
        code,
        out,
        marks: read('home/bn-evidence/i505-build/number-options/run4/ad/d-control-marks.json'),
      });
    });
  const closed = ({ code, out }) => {
    assert.ok(code === 79 || code === 80, `${code}\n${out}`);
    assert.doesNotMatch(out, TABLE);
    assert.doesNotMatch(out, / ms,|1,000 numbers|[+-]\d+\.\d+%/);
  };
  await Promise.all([
    part('clean: the table and 0', [], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.match(out, TABLE);
      assert.equal(JSON.parse(marks).looks, PAIRS);
      assert.deepEqual(JSON.parse(marks).pairs, []);
    }),
    part('one agent in one pair: the pair is marked, the verdict holds', [agent(3)], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.deepEqual(JSON.parse(marks).pairs, [2]);
      assert.match(out, /SOMETHING RAN BESIDE IT, count=1/);
      assert.match(out, /the same verdict without the 1 marked of 8 pairs/);
      assert.match(out, TABLE);
    }),
    part('an agent that ends during the wait: the row starts', [agent(0, 5)], ({ code, out }) => {
      assert.equal(code, 0, out);
      assert.match(out, TABLE);
    }),
    part('an agent that stays: not started, with its reason', [agent(0, 1e9)], ({ code, out }) => {
      assert.equal(code, 78, out);
      assert.match(out, /d-control: NOT STARTED: an agent still runs/);
      assert.doesNotMatch(out, TABLE);
    }),
    part(
      'a build that came during the wait: not started',
      [agent(0), program('/opt/bin/cargo build', 1)],
      ({ code, out }) => {
        assert.equal(code, 78, out);
        assert.match(out, /NOT STARTED: CPU .*loads=[1-9]/);
        assert.doesNotMatch(out, /cargo/);
        assert.doesNotMatch(out, TABLE);
      },
    ),
    part(
      'a load that is high after the wait: not started',
      [],
      ({ code, out }) => {
        assert.equal(code, 78, out);
        assert.match(out, /NOT STARTED: after the wait/);
      },
      { BUSY: '1' },
    ),
    part('quiet program at baseline and in every pair', [program('/opt/bin/stranger', 0)], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.deepEqual(JSON.parse(marks).pairs, []);
      assert.doesNotMatch(out, /stranger/);
      assert.match(out, /CPU count=1 peak=0.000%/);
      assert.match(out, TABLE);
    }),
    part('a CPU breach in just one pair is judged twice', [program('/opt/bin/stranger', 1)], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.deepEqual(JSON.parse(marks).pairs, [1]);
      assert.match(out, /the same verdict without the 1 marked of 8 pairs/);
      assert.doesNotMatch(out, /stranger/);
      assert.match(out, TABLE);
    }),
    part(
      'CPU breaches in two separate pairs: closed',
      [program('/opt/bin/other', 1, 1), program('/opt/bin/other', 3, 3)],
      closed,
    ),
    part('an unknown program beside an agent: closed', [agent(3), program('/opt/bin/stranger', 5)], closed),
    part('a build in one pair: closed', [program('/opt/bin/cargo build', 3, 3)], closed),
    part('agents in too many pairs: closed', [agent(3, 8)], closed),
  ]);
});

test('cost.sh', options, async (t) => {
  const part = (name, scenario, check) =>
    t.test(name, async () => {
      const { run, read } = box(scenario);
      const { code, out } = await run(`PAIRS=${PAIRS} bash cost/cost.sh made-up zh-spread`);
      check({ code, out, marks: read('cost/cost/zh-spread-marks.json') });
    });
  const SPREAD = /half of the differences/;
  await Promise.all([
    part('clean: the spread and 0', [], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.match(out, SPREAD);
      assert.deepEqual(JSON.parse(marks).pairs, []);
    }),
    part('one agent in one pair', [agent(3)], ({ code, out, marks }) => {
      assert.equal(code, 0, out);
      assert.deepEqual(JSON.parse(marks).pairs, [2]);
      assert.match(out, /1 marked of 8 pairs/);
    }),
    part('an agent that stays: not started', [agent(0, 1e9)], ({ code, out }) => {
      assert.equal(code, 78, out);
      assert.match(out, /NOT STARTED: an agent still runs/);
      assert.doesNotMatch(out, SPREAD);
    }),
    part('a build in one pair: void, no number', [program('/opt/bin/cargo build', 3)], ({ code, out }) => {
      assert.equal(code, 3, out);
      assert.match(out, /VOID/);
      assert.doesNotMatch(out, SPREAD);
    }),
  ]);
});
