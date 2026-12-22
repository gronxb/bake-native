import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const modulePath = new URL('./paired-runs.mjs', import.meta.url);
const plan = { runs: 6, rows: ['a', 'b'] };
const samples = () =>
  Array.from({ length: 6 }, (_, i) =>
    ['base', 'head'].map((side) => ({ side, run: i + 1, values: { a: (i + 1) * (side === 'base' ? 1 : 2), b: 1 } })),
  ).flat();
test('reject empty inputs and a row or run absent from both arms', async () => {
  const { pair } = await import(modulePath);
  assert.throws(() => pair(plan, []), /missing/);
  assert.throws(() => pair(plan, samples().slice(2)), /missing/);
  assert.throws(
    () =>
      pair(
        plan,
        samples().map((r) => ({ ...r, values: { a: 1 } })),
      ),
    /missing.*b/,
  );
});
test('pair by run number even with shuffled samples and reject duplicate or mismatched runs', async () => {
  const { pair } = await import(modulePath);
  const a = samples();
  assert.deepEqual(
    pair(plan, [...a.filter((r) => r.side === 'base'), ...a.filter((r) => r.side === 'head').reverse()]).a,
    Array.from({ length: 6 }, (_, i) => [i + 1, 2 * (i + 1)]),
  );
  assert.throws(() => pair(plan, [...a, a[0]]), /duplicate/);
  assert.throws(() => pair(plan, a.slice(1, -1)), /missing/);
});
test('reject nonfinite raw values and derived differences', async () => {
  const { pair, summary, parseRows } = await import(modulePath);
  for (const v of [NaN, Infinity, -Infinity]) {
    const a = samples();
    a[2].values.a = v;
    assert.throws(() => pair(plan, a), /a/);
    assert.throws(() => parseRows('a\t1\t' + v + '\t0'), /a/);
  }
  assert.throws(() => summary(Array(6).fill([Number.MIN_VALUE, 1])), /finite/);
});
test('a zero base reports the absolute change for the row without a ratio', async () => {
  const { summary } = await import(modulePath);
  const result = summary(Array(6).fill([0, 12]));
  assert.equal(result.zeroBase, true);
  assert.equal(result.change, 12);
  assert.equal(result.unit, 'absolute');
  assert.equal(summary(Array(30).fill([2, 3])).change, 50);
});
test('a process that prints complete output then fails cannot supply a sample', async () => {
  const { runChecked } = await import(modulePath);
  assert.throws(
    () => runChecked(process.execPath, ['-e', 'console.log("a\\t1\\t1\\t0");process.exitCode=4']),
    /status 4/,
  );
});
test('CLI records only complete runs and checks the whole plan before printing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pairs-'));
  try {
    const file = join(dir, 'log');
    const cli = (...args) =>
      spawnSync(process.execPath, [modulePath.pathname.replace(/^\/(?=[A-Z]:)/, ''), ...args], { encoding: 'utf8' });
    assert.equal(cli('init', file, '6', '--zero=b', '--order=AB', 'a', 'b').status, 0);
    assert.notEqual(cli('init', file, '6', 'a').status, 0);
    assert.notEqual(cli('compare', file).status, 0);
    for (const { side, run } of samples()) {
      const r = cli(
        'run',
        file,
        side,
        String(run),
        process.execPath,
        '-e',
        'console.log("a\\t1\\t1\\t0\\t1\\t1\\nb\\t0\\t0\\t0\\t1\\t1")',
      );
      assert.equal(r.status, 0, r.stderr);
    }
    const result = cli('compare', file);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /zero base/);
    assert.match(result.stdout, /planned=6 valid=6 dropped=0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('verify the planned arm order and allow zero only in declared rows', async () => {
  const { pair } = await import(modulePath);
  const fixed = { ...plan, order: ['AB', 'BA'], zero: ['a'] };
  assert.throws(() => pair(fixed, samples()), /order/);
  const ordered = samples().sort((a, b) => a.run - b.run || (a.side === 'base' ? 1 : -1) * (a.run % 2 ? -1 : 1));
  ordered[0].values.a = 0;
  assert.equal(pair(fixed, ordered).a[0][0], 0);
  ordered[0].values.b = 0;
  assert.throws(() => pair(fixed, ordered), /zero.*b/);
});

const did = (calls, nodes) => ({ a: { calls, nodes }, b: { calls: 1, nodes: 1 } });
test('two sides that did different work get no verdict, also when only one run differs', async () => {
  const { sameWork } = await import(modulePath);
  const each = (work) => samples().map((sample) => ({ ...sample, work: work(sample) }));
  const equal = sameWork(
    plan,
    each(() => did(200, 100)),
  );
  assert.deepEqual(equal, { a: { same: true }, b: { same: true } });
  // The base loses the value: it is faster because it touches no node.
  const lost = sameWork(
    plan,
    each(({ side }) => (side === 'base' ? did(0, 0) : did(200, 100))),
  );
  assert.equal(lost.a.same, false);
  assert.match(lost.a.reason, /base 0 calls, 0 nodes; head 200 calls, 100 nodes/);
  assert.equal(lost.b.same, true);
  assert.equal(
    sameWork(
      plan,
      each(({ side }) => did(200, side === 'base' ? 99 : 100)),
    ).a.same,
    false,
  );
  assert.equal(
    sameWork(
      plan,
      each(({ side }) => did(side === 'base' ? 199 : 200, 100)),
    ).a.same,
    false,
  );
  assert.equal(
    sameWork(
      plan,
      each(({ run }) => did(200, run === 4 ? 99 : 100)),
    ).a.same,
    false,
  );
});
test('a row that does not report its work gets no verdict', async () => {
  const { sameWork } = await import(modulePath);
  assert.match(sameWork(plan, samples()).a.reason, /not reported/);
  const partly = samples().map((sample, i) => ({ ...sample, work: i === 3 ? { b: did(1, 1).b } : did(1, 1) }));
  assert.match(sameWork(plan, partly).a.reason, /not reported/);
  assert.equal(sameWork(plan, partly).b.same, true);
});
test('read the work of a row from both output formats and reject an invalid count', async () => {
  const { parseRows, parseWork, parseJson } = await import(modulePath);
  const tsv = 'a\t2\t3\t0\t200\t100\nb\t1\t1\t0';
  assert.deepEqual({ ...parseRows(tsv) }, { a: 2, b: 1 });
  assert.deepEqual({ ...parseWork(tsv) }, { a: { calls: 200, nodes: 100 } });
  assert.throws(() => parseRows('a\t2\t3\t0\t200'), /invalid/);
  assert.throws(() => parseRows('a\t2\t3\t0\t200\t-1'), /invalid/);
  assert.deepEqual(parseJson('{"a":{"value":2,"calls":200,"nodes":100},"b":1}'), {
    values: { a: 2, b: 1 },
    work: { a: { calls: 200, nodes: 100 } },
  });
  for (const nodes of ['-1', 'null', '"1"'])
    assert.throws(() => parseJson('{"a":{"value":2,"calls":200,"nodes":' + nodes + '}}'), /nodes/);
  assert.throws(() => parseJson('{"a":{"value":2,"calls":200}}'), /nodes/);
});
test('CLI prints "not comparable" and no difference for a row whose sides did different work', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pairs-'));
  try {
    for (const action of ['run', 'json']) {
      const file = join(dir, action);
      const cli = (...args) =>
        spawnSync(process.execPath, [modulePath.pathname.replace(/^\/(?=[A-Z]:)/, ''), ...args], { encoding: 'utf8' });
      assert.equal(cli('init', file, '6', '--order=AB', 'transform', 'width').status, 0);
      for (const { side, run } of samples()) {
        const [time, calls, nodes] = side === 'base' ? [1072, 0, 0] : [674, 200, 100];
        const output =
          action === 'run'
            ? `transform\t${time}\t${time}\t0\t${calls}\t${nodes}\nwidth\t${time}\t1\t0\t200\t100`
            : JSON.stringify({
                transform: { value: time, calls, nodes },
                width: { value: time, calls: 200, nodes: 100 },
              });
        const r = cli(
          action,
          file,
          side,
          String(run),
          process.execPath,
          '-e',
          `console.log(${JSON.stringify(output)})`,
        );
        assert.equal(r.status, 0, r.stderr);
      }
      const result = cli('compare', file);
      assert.equal(result.status, 0, result.stderr);
      const row = (name) => result.stdout.split('\n').find((line) => line.startsWith(name + '\t'));
      assert.equal(
        row('transform'),
        'transform\t6\t1072\t674\tnot comparable: base 0 calls, 0 nodes; head 200 calls, 100 nodes',
      );
      assert.match(row('width'), /\t-37\.\d+\t.*%$/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
