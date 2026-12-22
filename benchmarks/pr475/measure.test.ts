import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, order, parse, PAIRS } from './measure.ts';
import { rowReport, selectWork } from './run.ts';

test('the startup repeat runs only the two Norrow workloads and keeps the full suite available', () => {
  assert.deepEqual(selectWork(['--start-only']), ['react-norrow', 'octane-norrow']);
  assert.deepEqual(selectWork([]), ['native', 'react-batch', 'octane-batch', 'react-norrow', 'octane-norrow']);
  assert.throws(() => selectWork(['--start-only', '--pairs=5']));
});

test('fixed balanced order, baseline width gate, signed paired median and 3% upper limit', () => {
  assert.equal(PAIRS, 40);
  assert.deepEqual(order(0), ['base', 'head']);
  assert.deepEqual(order(1), ['head', 'base']);
  const data = (pct: number, spread = 0): [number, number][] =>
    Array.from({ length: 40 }, (_, i) => {
      const a = i + 1;
      return [a, (a * (100 + pct + (i % 2 ? spread : -spread))) / 100];
    });
  assert.equal(assess('AA', data(0)).decision, 'eligible');
  assert.equal(assess('AA', data(0, 1.5)).decision, 'eligible');
  assert.equal(assess('AB', data(3)).decision, 'pass');
  assert.equal(assess('AA', data(0, 2)).decision, 'cannot answer');
  assert.equal(assess('AB', data(2)).decision, 'pass');
  assert.equal(assess('AB', data(4)).decision, 'regression');
  assert.equal(assess('AB', data(3, 1)).decision, 'pass');
  assert.equal(assess('AB', data(1).slice(1)).decision, 'cannot answer');
});

test('prints the 95% range and flags crossings without changing either median verdict', () => {
  for (const [pct, decision] of [
    [2, 'pass'],
    [3, 'pass'],
    [4, 'regression'],
  ] as const) {
    const pairs: [number, number][] = Array.from({ length: PAIRS }, (_, i) => [100, 100 + pct + (i % 2 ? 2 : -2)]);
    const report = rowReport('AB', pairs);
    assert.equal(report.decision, decision);
    assert.equal(report.medianPct, pct);
    assert.equal(report.low, pct - 2);
    assert.equal(report.high, pct + 2);
    assert.match(report.range95, /crosses 3%/);
    assert.equal(rowReport('AA', pairs).decision, 'cannot answer');
    assert.match(rowReport('AB', pairs.slice(1)).range95, /unavailable/);
  }
  const steady = rowReport(
    'AB',
    Array.from({ length: PAIRS }, () => [100, 101]),
  );
  assert.equal(steady.range95, '95% range 1% to 1%.');
});

test('accepts only complete, resolved fixed-box samples and successful snapshot adoption', () => {
  const log = 'PR475_START baked=true viewsCreatedOnAdopt=0 firstCommitMs=1.1 processHydratedMs=62';
  assert.equal(parse('react-norrow', log).processHydratedMs, 62);
  assert.equal(parse('octane-norrow', log.replace('PR475_START', 'BAKE_IOS_HYDRATED')).firstCommitMs, 1.1);
  assert.throws(() => parse('react-norrow', log.replace('=0', '=1')));
  assert.throws(() => parse('react-norrow', log + '\n' + log));
  assert.throws(() => parse('native', ''));
  assert.throws(() => parse('native', 'PR475 {"resolution":0.001,"maxLayout":1,"TICKS100_MS":3}'));
  const groups = Array(16).fill(0.64);
  const batch = {
    invalid: false,
    resolution: 0.0001,
    batches: 1088,
    commits: 1088,
    apply: groups,
    commit: [...groups],
  };
  const read = () => parse('react-batch', '[JS] PR475 ' + JSON.stringify(batch));
  assert.ok(Math.abs(read().apply - 0.01) < 1e-10);
  batch.commits--;
  assert.throws(read);
  batch.commits++;
  groups[1] = 0.0002;
  assert.throws(read);
  const valid = parse('react-batch', 'PR475 ' + JSON.stringify(batch), ['commit']);
  assert.ok(Math.abs(valid.commit - 0.01) < 1e-10);
});
