// node --test parts-rows.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { KEYS, match, parse, plan, report } from './parts-rows.mjs';

const values = (v, more = {}) => ({ ...Object.fromEntries(KEYS.map((k) => [k, v])), ...more });
const line = (v) => `BENCH x ${Object.entries(v).map(([k, n]) => `${k}=${n}`).join(' ')} END`;
const without = (key) => { const v = values(400); delete v[key]; return v; };
const row = (lines, key) => lines.find((l) => l.startsWith(`${key} `));

/** The whole script with a fake run script: `body` sees the call number in $n. */
function bench(body, pairs) {
  const dir = mkdtempSync(join(tmpdir(), 'parts-'));
  try {
    writeFileSync(join(dir, 'run.sh'), `n=$(($(cat n 2>/dev/null || echo 0) + 1)); echo $n > n\n${body}\n`);
    const script = fileURLToPath(new URL('./parts-rows.mjs', import.meta.url));
    return spawnSync(process.execPath, [script, 'run.sh', 'base,head', String(pairs), '10'], { cwd: dir, encoding: 'utf8' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the runs are fixed before the start, AB then BA', () => {
  assert.deepEqual(plan(2).map((r) => `${r.pair}${r.side}`), ['1a', '1b', '2b', '2a']);
  assert.throws(() => plan(0), /number of pairs/);
  assert.throws(() => plan(NaN), /number of pairs/);
});

test('a missing run is an error and no other run takes its place', () => {
  const good = bench(`echo "${line(values(400))}"`, 2);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.stdout.trim().split('\n').length, 1 + KEYS.length);
  const bad = bench(`[ $n = 3 ] || echo "${line(values(400))}"`, 2);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /pair 2 side b \(head\): no BENCH line/);
  assert.equal(bad.stdout, '');
});

test('a missing row is an error, also when both sides miss it', () => {
  assert.throws(() => parse(line(without('boxes.text'))), /boxes\.text is missing/);
  const both = bench(`echo "${line(without('boxes.text'))}"`, 1);
  assert.notEqual(both.status, 0);
  assert.match(both.stderr, /boxes\.text is missing/);
});

test('a pair that is missing on both sides is an error', () => {
  const runs = plan(3).filter((r) => r.pair !== 2).map((r) => ({ ...r, values: values(1) }));
  assert.throws(() => match(runs, 3), /missing: pair 2 side b, pair 2 side a/);
  assert.throws(() => match([...runs, runs[0]], 3), /pair 1 side a is there twice/);
});

test('pairs are matched by number, not by position', () => {
  const runs = plan(3).map((r) => ({ ...r, values: values(r.pair * 100 + (r.side === 'b' ? 1 : 0)) }));
  const expected = [[100, 101], [200, 201], [300, 301]];
  for (const order of [runs, [...runs].reverse(), [runs[4], runs[1], runs[3], runs[0], runs[5], runs[2]]])
    assert.deepEqual(match(order, 3).map((p) => p.map((v) => v['plain.total'])), expected);
});

test('only finite values count', () => {
  for (const bad of ['NaN', 'Infinity', '1e999', '', '12x'])
    assert.throws(() => parse(line(values(400, { 'plain.rust': bad }))), /plain\.rust is not a finite number/, bad);
  assert.equal(parse(line(values(400, { 'plain.rust': 0 })))['plain.rust'], 0);
});

test('a zero base is reported without a ratio', () => {
  const pair = [values(400, { 'plain.total': 0, 'boxes.paint': 0 }), values(800)];
  const lines = report([pair, [values(400), values(800)]], false);
  for (const key of ['plain.total', 'plain.rust', 'boxes.paint']) {
    assert.match(row(lines, key), /BASE IS 0 in 1 of 2 pairs, no ratio$/);
    assert.doesNotMatch(row(lines, key), /%/);
  }
  assert.match(row(lines, 'boxes.total'), /\+100\.0% \[/);
  assert.doesNotMatch(lines.join('\n'), /NaN|Infinity/);
});

test('a control row wider than 3 points is marked', () => {
  const pairs = [0, 10, 20, 30, 40, 50, 60, 70].map((d) => [values(1000), values(1000 + d)]);
  assert.match(row(report(pairs, true), 'plain.total'), /CONTROL TOO WIDE$/);
  assert.doesNotMatch(row(report(pairs, false), 'plain.total'), /CONTROL/);
});

test('a commit and its first draw are compared as one sum with their own base', () => {
  const lines = report([[values(1000, { 'boxes.frame': 4000 }), values(1000, { 'boxes.frame': 2000 })]], false);
  assert.match(row(lines, 'boxes.frame'), /-50\.0% \[/);
  assert.doesNotMatch(row(lines, 'boxes.redraw'), /%/);
});
