// The CI gate rule (`tools/ci-gate.ts`) and its wiring in `.github/workflows/parity.yml`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { decideGate, GATED_JOBS, type JobNeed } from './ci-gate.ts';

const workflows = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.github/workflows');
const PLANNED = ['catalog-bundles', 'hermes', 'signal-engine-and-rust', 'apple-host'];

/** Every job passed and the plan asked for all of them. */
function allPassed(planOutputs: Record<string, string> = {}): Record<string, JobNeed> {
  const needs: Record<string, JobNeed> = {};
  for (const job of Object.keys(GATED_JOBS)) needs[job] = { result: 'success' };
  needs['catalog-bundles'] = {
    result: 'success',
    outputs: { shard_1: 'true', shard_2: 'true', shard_3: 'true', shard_4: 'true' },
  };
  needs['plan'] = {
    result: 'success',
    outputs: {
      catalog_bundles: 'true',
      hermes: 'true',
      signal_engine_and_rust: 'true',
      apple_host: 'true',
      ...planOutputs,
    },
  };
  return needs;
}

test('passes when every job passed', () => {
  assert.equal(decideGate(allPassed()).passed, true);
});

test('even a successful catalog matrix must report every shard complete', () => {
  for (const shard of [1, 2, 3, 4]) {
    const needs = allPassed();
    const outputs = { ...needs['catalog-bundles']!.outputs };
    delete outputs['shard_' + shard];
    needs['catalog-bundles'] = { result: 'success', outputs };
    const decision = decideGate(needs);
    assert.equal(decision.passed, false);
    assert.ok(decision.lines.some((line) => line.includes('FAIL catalog-bundles: missing shard ' + shard)));
  }
});

test('fails when any single job failed, was cancelled or has no result', () => {
  for (const job of Object.keys(GATED_JOBS)) {
    for (const result of ['failure', 'cancelled', '']) {
      const needs = allPassed();
      needs[job] = { ...needs[job], result };
      assert.equal(decideGate(needs).passed, false, `${job}: ${result}`);
    }
    const { [job]: _, ...rest } = allPassed();
    assert.equal(decideGate(rest).passed, false, `${job}: missing`);
  }
});

test('accepts a skipped job only when the plan said the change does not need it', () => {
  for (const job of PLANNED) {
    const output = GATED_JOBS[job]!.planOutput!;
    const skipped = { [job]: { result: 'skipped' } };
    assert.equal(decideGate({ ...allPassed({ [output]: 'false' }), ...skipped }).passed, true, job);
    for (const value of ['true', '']) {
      assert.equal(decideGate({ ...allPassed({ [output]: value }), ...skipped }).passed, false, `${job}: ${value}`);
    }
    assert.equal(decideGate({ ...allPassed(), plan: { result: 'success' }, ...skipped }).passed, false, job);
  }
});

test('fails when a job without a plan output is skipped', () => {
  for (const job of Object.keys(GATED_JOBS).filter((name) => !PLANNED.includes(name))) {
    const needs = allPassed();
    needs[job] = { ...needs[job], result: 'skipped' };
    assert.equal(decideGate(needs).passed, false, job);
  }
});

test('fails when jobs were skipped because Hermes or the plan failed', () => {
  const skipped = { 'signal-engine-and-rust': { result: 'skipped' }, 'apple-host': { result: 'skipped' } };
  assert.equal(decideGate({ ...allPassed(), hermes: { result: 'failure' }, ...skipped }).passed, false);
  assert.equal(
    decideGate({ ...allPassed(), plan: { result: 'failure' }, hermes: { result: 'skipped' }, ...skipped }).passed,
    false,
  );
});

test('fails on a job it does not know', () => {
  assert.equal(decideGate({ ...allPassed(), other: { result: 'success' } }).passed, false);
});

test('every pull request runs the Android JNI allocation check regardless of the macOS plan', () => {
  const ci = readFileSync(join(workflows, 'parity.yml'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(ci, /^  pull_request:\n(?!    )/m);
  const android = ci.split('\n  android:\n')[1]!.split(/\n  [\w-]+:\n/)[0]!;
  assert.match(android, /^    runs-on: ubuntu-latest$/m);
  assert.doesNotMatch(android, /^    (?:needs|if):/m);
  const jni = android.split('\n      - ').find((step) => step.includes('host_jni::jvm_test::'));
  assert.ok(jni);
  assert.doesNotMatch(jni, /^ *if:/m);
  assert.match(jni, /host_jni::jvm_test::live_document_commit_direct_writes_and_generational_event_round_trip/);
  assert.match(jni, /--no-default-features --features jvm-test/);
  assert.deepEqual(GATED_JOBS.android, {});
});

test('the workflow gate always runs, needs every other job, and its name is used once', () => {
  const ci = readFileSync(join(workflows, 'parity.yml'), 'utf8').replaceAll('\r\n', '\n');
  const jobs = ci.slice(ci.indexOf('\njobs:\n') + 1);
  const ids = [...jobs.matchAll(/^ {2}([\w-]+):$/gm)].map((match) => match[1]!);
  assert.deepEqual(ids.filter((id) => id !== 'ci-gate').sort(), Object.keys(GATED_JOBS).sort());

  const catalog = jobs.split('\n  catalog-bundles:\n')[1]!.split(/^  [\w-]+:$/m)[0]!;
  for (const id of [1, 2, 3, 4]) {
    assert.ok(catalog.includes('shard_' + id + ': ${{ steps.complete.outputs.shard_' + id + ' }}'));
  }
  assert.ok(catalog.includes('echo "shard_${{ matrix.shard }}=true" >> "$GITHUB_OUTPUT"'));

  const gate = jobs.slice(jobs.indexOf('\n  ci-gate:\n'));
  const needs = [...gate.slice(gate.indexOf('needs:'), gate.indexOf('runs-on:')).matchAll(/^ {6}- ([\w-]+)$/gm)];
  assert.deepEqual(needs.map((match) => match[1]!).sort(), Object.keys(GATED_JOBS).sort());
  assert.match(gate, /^ {4}if: always\(\)$/m);
  assert.match(gate, /NEEDS: \$\{\{ toJSON\(needs\) \}\}/);
  // A job with this key reports success after a failure, which the gate could not see.
  assert.doesNotMatch(ci, /continue-on-error:/);

  const names = readdirSync(workflows).flatMap((file) =>
    [...readFileSync(join(workflows, file), 'utf8').matchAll(/^ {4}name: (.+?)\r?$/gm)].map((match) => match[1]!),
  );
  assert.equal(names.filter((name) => name === 'CI gate').length, 1);
});
