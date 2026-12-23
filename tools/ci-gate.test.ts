// The CI gate rule (`tools/ci-gate.ts`) and its wiring in `.github/workflows/parity.yml`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { decideGate as decide, GATED_JOBS, type JobNeed } from './ci-gate.ts';

const workflows = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.github/workflows');
const PLANNED = ['catalog-bundles', 'hermes', 'signal-engine-and-rust', 'apple-host'];

const decideGate = (needs: Record<string, JobNeed>, draft: string | undefined = 'false') => decide(needs, draft);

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

test('never passes for a draft, and says that it is not complete', () => {
  for (const needed of ['true', 'false']) {
    const needs = allPassed(Object.fromEntries(PLANNED.map((job) => [GATED_JOBS[job]!.planOutput!, needed])));
    assert.equal(decideGate(needs, 'false').passed, true);
    const { passed, lines } = decideGate(needs, 'true');
    assert.equal(passed, false);
    assert.ok(lines.some((line) => line.startsWith('FAIL not complete: this pull request is a draft.')));
  }
  // An unset or misspelled DRAFT must not count as ready.
  assert.equal(decide(allPassed(), undefined).passed, false);
  for (const draft of ['', 'null', 'True']) assert.equal(decideGate(allPassed(), draft).passed, false, draft);
});

/**
 * One run of parity.yml in which every job that starts passes. It evaluates the workflow's own
 * `types`, `if` and `DRAFT` expressions. Returns null when the event starts no run.
 */
function runWorkflow(
  event: { name: string; action?: string; draft?: boolean },
  planOutputs: Record<string, string> = {},
) {
  const ci = readFileSync(join(workflows, 'parity.yml'), 'utf8').replaceAll('\r\n', '\n');
  const types = /^ {2}pull_request:\n {4}types: \[(.+)\]$/m.exec(ci)![1]!.split(', ');
  if (event.name === 'pull_request' && !types.includes(event.action!)) return null;

  const github = { event: { pull_request: event.name === 'pull_request' ? { draft: event.draft } : {} } };
  const all = allPassed(planOutputs);
  const needs: Record<string, JobNeed> = {};
  const evaluate = (expression: string): unknown =>
    // GitHub's operators in these expressions mean the same in JavaScript.
    new Function('github', 'needs', 'always', 'cancelled', `return (${expression});`)(
      github,
      needs,
      () => true,
      () => false,
    );
  const jobs = ci.slice(ci.indexOf('\njobs:\n') + 7).split(/\n(?= {2}[\w-]+:\n)/);
  const macos: string[] = [];
  const bodies = new Map(jobs.map((job) => [/^\s*([\w-]+):/.exec(job)![1]!, job]));
  for (const id of ['plan', 'hermes', ...Object.keys(GATED_JOBS).filter((job) => job !== 'plan' && job !== 'hermes')]) {
    const body = bodies.get(id)!;
    const condition = /^ {4}if: (?:>-\n((?: {6}.+\n)+)|(.+))/m.exec(body);
    const runs = !condition || evaluate((condition[1] ?? condition[2]!).replaceAll('\n', ' ')) === true;
    needs[id] = runs ? all[id]! : { result: 'skipped' };
    if (runs && !/runs-on: ubuntu-/.test(body)) macos.push(id);
  }
  const draft = String(evaluate(/DRAFT: \$\{\{ (.+) \}\}/.exec(bodies.get('ci-gate')!)![1]!));
  return { macos: macos.sort(), needs, draft, passed: decide(needs, draft).passed };
}

test('a draft skips the macOS jobs and cannot pass; every other run needs them', () => {
  const MACOS = ['apple-host', 'hermes', 'signal-engine-and-rust'];
  const pr = (action: string, draft: boolean) => ({ name: 'pull_request', action, draft });
  for (const [event, macos, passed] of [
    [pr('opened', true), [], false],
    [pr('synchronize', true), [], false],
    [pr('opened', false), MACOS, true],
    [pr('synchronize', false), MACOS, true],
    // Marking a draft ready starts a full run for the same commit, without a push.
    [pr('ready_for_review', false), MACOS, true],
    [{ name: 'push' }, MACOS, true],
    [{ name: 'workflow_dispatch' }, MACOS, true],
    [{ name: 'schedule' }, MACOS, true],
  ] as const) {
    const run = runWorkflow(event)!;
    assert.deepEqual([run.macos, run.passed], [macos, passed], JSON.stringify(event));
    // A ready pull request, or main, whose macOS jobs did not run.
    for (const job of macos) {
      assert.equal(decide({ ...run.needs, [job]: { result: 'skipped' } }, run.draft).passed, false, job);
    }
  }
  // A change without macOS work: complete when ready, still not complete as a draft.
  const none = { hermes: 'false', signal_engine_and_rust: 'false', apple_host: 'false' };
  assert.deepEqual(runWorkflow(pr('synchronize', false), none)!.passed, true);
  assert.deepEqual(runWorkflow(pr('synchronize', true), none)!.passed, false);
  // Main after a merge train that passed the macOS jobs on the same files.
  const main = runWorkflow({ name: 'push' }, none)!;
  assert.deepEqual([main.macos, main.passed], [[], true]);
});

test('fails on a job it does not know', () => {
  assert.equal(decideGate({ ...allPassed(), other: { result: 'success' } }).passed, false);
});

test('every pull request runs the Android JNI allocation check regardless of the macOS plan', () => {
  const ci = readFileSync(join(workflows, 'parity.yml'), 'utf8').replaceAll('\r\n', '\n');
  // No branch or path filter, and every event that brings a new commit starts a run.
  const types = /^  pull_request:\n    types: \[(.+)\]\n(?!    )/m.exec(ci)![1]!.split(', ');
  for (const type of ['opened', 'synchronize', 'reopened']) assert.ok(types.includes(type), type);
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
