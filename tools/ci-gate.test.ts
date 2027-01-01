// The CI gate rule (`tools/ci-gate.ts`) and its wiring in `.github/workflows/parity.yml`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { decideGate, GATED_JOBS, type JobNeed, PLANNED_JOBS } from './ci-gate.ts';
import { type CiEvent, FAST_ONLY, needsJob, planLinux } from './ci-linux-plan.ts';

const workflows = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), '.github/workflows');
const EVENTS = ['pull_request', 'push', 'schedule', 'workflow_dispatch'];
const MAIN = 'refs/heads/main';
const HEAVY = ['catalog-bundles', 'android', 'web-and-docs', 'unit-tests', 'android-modules', 'windows'];
const FAST = ['plan', 'js-and-rules'];

/** Every job ran and passed. */
function allPassed(plan: Record<string, string> = { heavy: 'true', reason: 'every job' }): Record<string, JobNeed> {
  const needs: Record<string, JobNeed> = {};
  for (const job of Object.keys(GATED_JOBS)) needs[job] = { result: 'success' };
  needs['catalog-bundles'] = {
    result: 'success',
    outputs: { shard_1: 'true', shard_2: 'true', shard_3: 'true', shard_4: 'true' },
  };
  needs['plan'] = { result: 'success', outputs: plan };
  return needs;
}

/** The fast jobs passed and the plan skipped the heavy ones. */
function fastOnly(reason = 'why'): Record<string, JobNeed> {
  const needs = allPassed({ heavy: 'false', reason });
  for (const job of HEAVY) needs[job] = { result: 'skipped' };
  return needs;
}

test('passes when every job passed, for every event', () => {
  assert.deepEqual([...FAST, ...HEAVY].sort(), Object.keys(GATED_JOBS).sort());
  for (const event of EVENTS) assert.equal(decideGate(allPassed(), event, MAIN).passed, true, event);
});

test('even a successful catalog matrix must report every shard complete', () => {
  for (const shard of [1, 2, 3, 4]) {
    const needs = allPassed();
    const outputs = { ...needs['catalog-bundles']!.outputs };
    delete outputs['shard_' + shard];
    needs['catalog-bundles'] = { result: 'success', outputs };
    const decision = decideGate(needs, 'pull_request');
    assert.equal(decision.passed, false);
    assert.ok(decision.lines.some((line) => line.includes('FAIL catalog-bundles: missing shard ' + shard)));
  }
});

test('fails when any single job failed, was cancelled or has no result, and names it', () => {
  for (const event of EVENTS) {
    for (const job of Object.keys(GATED_JOBS)) {
      for (const result of ['failure', 'cancelled', '']) {
        const needs = allPassed();
        needs[job] = { ...needs[job], result };
        const { passed, summary } = decideGate(needs, event, MAIN);
        assert.equal(passed, false, `${job}: ${result}`);
        assert.match(summary, new RegExp(`did not pass: ${job}\\.`));
      }
      const { [job]: _, ...rest } = allPassed();
      assert.equal(decideGate(rest, event, MAIN).passed, false, `${job}: missing`);
    }
  }
});

test('a single pull request is red after green fast checks, and says why and what did not run', () => {
  const { passed, summary } = decideGate(fastOnly(), 'pull_request');
  assert.equal(passed, false);
  assert.equal(
    summary,
    'CI gate: fast checks only, the train runs the rest. The fast checks passed. ' +
      'Did not run: catalog-bundles, android, web-and-docs, unit-tests, android-modules, windows.',
  );
  // A red fast check is not hidden behind that text.
  const red = decideGate({ ...fastOnly(), 'js-and-rules': { result: 'failure' } }, 'pull_request');
  assert.equal(red.passed, false);
  assert.match(red.summary, /did not pass: js-and-rules\. fast checks only/);
  assert.doesNotMatch(red.summary, /checks passed/i);
});

test('a run by hand of a branch stays red after every job passed: only a train merges', () => {
  for (const ref of ['refs/heads/fix/x', 'refs/heads/train/7', 'refs/heads/x/main', 'refs/tags/main', '', undefined]) {
    const { passed, summary } = decideGate(allPassed(), 'workflow_dispatch', ref);
    assert.equal(passed, false, String(ref));
    assert.equal(summary, 'CI gate: every Linux job passed, only a train merges.');
  }
  // A red job is not hidden behind that text.
  const red = decideGate({ ...allPassed(), android: { result: 'failure' } }, 'workflow_dispatch', 'refs/heads/fix/x');
  assert.equal(red.summary, 'CI gate: these jobs did not pass: android.');
});

test('a run by hand of main is a real gate', () => {
  assert.equal(decideGate(allPassed(), 'workflow_dispatch', MAIN).passed, true);
  const red = decideGate({ ...allPassed(), android: { result: 'failure' } }, 'workflow_dispatch', MAIN);
  assert.equal(red.passed, false);
  assert.equal(decideGate(fastOnly(), 'workflow_dispatch', MAIN).passed, false);
});

test('main may skip the heavy jobs only when the plan says so', () => {
  const { passed, lines } = decideGate(fastOnly('passed in train #7'), 'push');
  assert.equal(passed, true);
  for (const job of HEAVY) assert.ok(lines.includes(`ok   ${job}: skipped, passed in train #7`));
  for (const event of ['schedule', 'workflow_dispatch', 'ready', '', undefined]) {
    assert.equal(decideGate(fastOnly(), event, MAIN).passed, false, String(event));
  }
  for (const heavy of ['true', '', 'False']) {
    const needs = { ...fastOnly(), plan: { result: 'success', outputs: { heavy } } };
    assert.equal(decideGate(needs, 'push').passed, false, heavy);
  }
  assert.equal(decideGate({ ...fastOnly(), plan: { result: 'success' } }, 'push').passed, false);
  const failedPlan = { ...fastOnly(), plan: { result: 'failure', outputs: { heavy: 'false' } } };
  assert.equal(decideGate(failedPlan, 'push').passed, false);
  for (const job of FAST) {
    assert.equal(decideGate({ ...fastOnly(), [job]: { result: 'skipped' } }, 'push').passed, false, job);
  }
});

test('fails on a job it does not know', () => {
  assert.equal(decideGate({ ...allPassed(), other: { result: 'success' } }, 'push').passed, false);
});

const ci = readFileSync(join(workflows, 'parity.yml'), 'utf8').replaceAll('\r\n', '\n');
const bodies = new Map(
  ci
    .slice(ci.indexOf('\njobs:\n') + 7)
    .split(/\n(?= {2}[\w-]+:\n)/)
    .filter((job) => /^ {2}[\w-]+:\n/.test(job))
    .map((job) => [job.slice(2, job.indexOf(':')), job]),
);

/** One run of parity.yml in which every job that starts passes. It evaluates the `if` of each job. */
function runWorkflow(
  event: CiEvent,
  ref = MAIN,
  main?: { skip: boolean; reason: string },
  changed: readonly string[] | null = null,
) {
  const { heavy, reason } = planLinux(event, main);
  const planned = PLANNED_JOBS.map((job) => [job, String(needsJob(job, event, heavy, changed))]);
  const all = allPassed({ heavy: String(heavy), reason, ...Object.fromEntries(planned) });
  const started: string[] = [];
  const needs: Record<string, JobNeed> = {};
  for (const id of Object.keys(GATED_JOBS)) {
    const condition = /^ {4}if: (.+)$/m.exec(bodies.get(id)!)?.[1];
    // GitHub's operators in these expressions mean the same in JavaScript.
    const runs = !condition || new Function('needs', `return (${condition});`)(all) === true;
    if (runs) started.push(id);
    needs[id] = runs ? all[id]! : { result: 'skipped' };
  }
  return { started: started.sort(), needs, passed: decideGate(needs, event.name, ref).passed };
}

test('the heavy jobs run for a train, the release pull request, by hand and daily, not for a single pull request', () => {
  const EVERY = [...FAST, ...HEAVY].sort();
  const repository = 'o/r';
  const pr = (headBranch: string, headRepository = repository) => ({
    name: 'pull_request',
    repository,
    headRepository,
    headBranch,
  });
  for (const [event, jobs, passed, ref] of [
    [pr('fix/x'), [...FAST].sort(), false],
    [pr('train/7', 'someone/r'), [...FAST].sort(), false],
    [pr('train/7'), EVERY, true],
    [pr('changeset-release/main'), EVERY, true],
    [{ name: 'push', repository }, EVERY, true],
    [{ name: 'workflow_dispatch', repository }, EVERY, true],
    [{ name: 'workflow_dispatch', repository }, EVERY, false, 'refs/heads/fix/x'],
    [{ name: 'schedule', repository }, EVERY, true],
  ] as const) {
    const run = runWorkflow(event, ref);
    assert.deepEqual([run.started, run.passed], [jobs, passed], JSON.stringify([event, ref]));
    // One heavy job that was to run and did not.
    if (passed) {
      for (const job of HEAVY) {
        assert.equal(decideGate({ ...run.needs, [job]: { result: 'skipped' } }, event.name, MAIN).passed, false, job);
      }
    }
  }
  const main = runWorkflow({ name: 'push', repository }, MAIN, { skip: true, reason: 'passed in train #7' });
  assert.deepEqual([main.started, main.passed], [[...FAST].sort(), true]);
  assert.match(
    bodies.get('ci-gate')!,
    /^ {10}EVENT: \$\{\{ github\.event_name \}\}\n {10}REF: \$\{\{ github\.ref \}\}$/m,
  );
  // Marking a draft ready changes nothing, so it starts no run: a second result would replace a full one.
  assert.match(ci, /^ {2}pull_request:\n {2}\w/m);
});

test('the plan hands its answer for each planned job to the jobs and the gate', () => {
  for (const job of PLANNED_JOBS)
    assert.ok(bodies.get('plan')!.includes(`\n      ${job}: \${{ steps.plan.outputs.${job} }}\n`), job);
});

test('a train passes without a planned job only when the plan says that it reads none of the files', () => {
  const train = { name: 'pull_request', repository: 'o/r', headRepository: 'o/r', headBranch: 'train/7' };
  const without = runWorkflow(train, MAIN, undefined, ['docs/a.md']);
  assert.ok(!PLANNED_JOBS.some((job) => without.started.includes(job)) && without.started.includes('android'));
  assert.equal(without.passed, true);
  const changed = runWorkflow(train, MAIN, undefined, ['native/rust/crates/bake-text-windows/src/lib.rs']);
  assert.ok(changed.started.includes('windows') && !changed.started.includes('android-modules'));
  assert.ok(
    runWorkflow(train, MAIN, undefined, ['registry/modules/share/Share.kt']).started.includes('android-modules'),
  );
  for (const result of ['skipped', 'failure']) {
    assert.equal(decideGate({ ...changed.needs, windows: { result } }, 'pull_request').passed, false, result);
  }
  // A plan that says nothing about a job, or not plainly, is no permission.
  for (const windows of [undefined, '', 'False', 'skipped']) {
    const { windows: _, ...outputs } = without.needs['plan']!.outputs!;
    const plan = { result: 'success', outputs: windows === undefined ? outputs : { ...outputs, windows } };
    const { passed, lines } = decideGate({ ...without.needs, plan }, 'pull_request');
    assert.equal(passed, false, String(windows));
    assert.ok(lines.includes('FAIL windows: skipped, but the plan did not say so'));
  }
  // No other job may use this way, also not when the plan has an output with its name. A failed plan says nothing.
  const outputs = { ...without.needs['plan']!.outputs, android: 'false' };
  const android = { ...without.needs, plan: { result: 'success', outputs }, android: { result: 'skipped' } };
  assert.equal(decideGate(android, 'pull_request').passed, false);
  const plan = { ...without.needs['plan']!, result: 'failure' };
  assert.match(decideGate({ ...without.needs, plan }, 'pull_request').summary, /plan, android-modules, windows/);
});

test('the Android job checks the JNI allocations in every run', () => {
  const jni = bodies
    .get('android')!
    .split('\n      - ')
    .find((step) => step.includes('host_jni::jvm_test::'));
  assert.ok(jni);
  assert.doesNotMatch(jni, /^ *if:/m);
  assert.match(jni, /host_jni::jvm_test::live_document_commit_direct_writes_and_generational_event_round_trip/);
  assert.match(jni, /--no-default-features --features jvm-test/);
});

test('a pull request and a run by hand of its branch share a group, main and the daily run have their own', () => {
  const expression = /group: >-\n\s+ci-\$\{\{([\s\S]+?)\}\}/.exec(ci)![1]!;
  const cancel = /cancel-in-progress: \$\{\{(.+)\}\}/.exec(ci)![1]!;
  const evaluate = (code: string, github: object) =>
    new Function('github', 'format', `return (${code.replaceAll('\n', ' ')});`)(
      github,
      (text: string, ...values: string[]) => text.replaceAll(/\{(\d)\}/g, (_, n) => values[Number(n)]!),
    );
  const pr = (repo: string, branch: string) => ({
    event_name: 'pull_request',
    ref: 'refs/pull/7/merge',
    head_ref: branch,
    repository: 'o/r',
    event: { pull_request: { head: { repo: { full_name: repo } } } },
  });
  const other = (event_name: string, branch: string) => ({
    event_name,
    ref: 'refs/heads/' + branch,
    ref_name: branch,
    repository: 'o/r',
    event: {},
  });
  const of = (github: object) => [evaluate(expression, github), evaluate(cancel, github)];
  assert.deepEqual(of(pr('o/r', 'fix/x')), ['o/r:fix/x', true]);
  assert.deepEqual(of(other('workflow_dispatch', 'fix/x')), ['o/r:fix/x', true]);
  const commits = ['a'.repeat(40), 'b'.repeat(40)];
  assert.deepEqual(
    commits.map((sha) => of({ ...other('push', 'main'), sha })),
    commits.map((sha) => [`main-${sha}`, false]),
  );
  assert.deepEqual(of(other('workflow_dispatch', 'main')), ['main', false]);
  assert.deepEqual(of(other('schedule', 'main')), ['daily', false]);
  // The branch `main` of a fork must not stop the run of our main.
  assert.deepEqual(of(pr('x/r', 'main')), ['x/r:main', true]);
});

test('the label starts one full run of the branch and is taken off', () => {
  const full = readFileSync(join(workflows, 'full-ci.yml'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(full, /^ {2}pull_request:\n {4}types: \[labeled\]\n/m);
  const condition = /^ {4}if: >-\n((?: {6}.+\n)+)/m.exec(full)![1]!.replaceAll('\n', ' ');
  const starts = (name: string, from: string) =>
    new Function('github', `return (${condition});`)({
      repository: 'o/r',
      event: { label: { name }, pull_request: { head: { repo: { full_name: from } } } },
    }) as boolean;
  assert.equal(starts('ci: full', 'o/r'), true);
  assert.equal(starts('queue: approved', 'o/r'), false);
  assert.equal(starts('ci: full', 'x/r'), false);
  assert.match(full, /gh workflow run parity\.yml --ref "\$BRANCH"\n.*DELETE .*labels\/ci%3A%20full"/);
  // A branch name is somebody's text: it reaches the shell as a variable only.
  assert.doesNotMatch(full.slice(full.indexOf('steps:')), /\$\{\{/);
});

test('the workflow gate always runs, needs every other job, and its name is used once', () => {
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

test('only the download step reads the token and requests the workflow SHA, including PR merges', () => {
  const gate = bodies.get('ci-gate')!;
  assert.match(ci, /^permissions:\n  contents: read\n  actions: read\n\n/m);
  assert.match(gate, /^    timeout-minutes: 5$/m);
  assert.doesNotMatch(gate, /checkout|permissions:|--retry/);
  const [download, execution] = gate.split('      - name: Check every job result');
  assert.match(download!, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(execution!, /token|secret/i);
  const script = /node --input-type=module <<'NODE'\n([\s\S]+?)\n          NODE/.exec(download!)![1]!;
  const sha = 'a'.repeat(40);
  const cwd = mkdtempSync(join(tmpdir(), 'gate-fetch-'));
  try {
    const fetchSource = (ref: string, status: number, body: string) =>
      spawnSync(process.execPath, ['--input-type=module'], {
        cwd,
        env: {
          GH_TOKEN: 'test-only',
          GITHUB_SHA: ref,
          GITHUB_REPOSITORY: 'o/r',
          GITHUB_API_URL: 'https://example.test',
        },
        encoding: 'utf8',
        input: `globalThis.fetch = async (url, options) => {
          if (String(url) !== 'https://example.test/repos/o/r/contents/tools/ci-gate.ts?ref=${sha}') throw Error('wrong ref');
          if (options.redirect !== 'error') throw Error('unexpected redirect policy');
          if (options.headers.Accept !== 'application/vnd.github.raw+json') throw Error('wrong media type');
          if (options.headers.Authorization !== 'Bearer test-only') throw Error('missing authorization');
          return new Response(${JSON.stringify(body)}, { status: ${status} });
        };\n${script}`,
      });
    for (const status of [206, 404, 500]) assert.equal(fetchSource(sha, status, 'partial').status, 1);
    assert.equal(fetchSource(sha, 200, '').status, 1);
    assert.match(fetchSource('main', 200, 'branch').stderr, /Invalid workflow SHA/);
    const ok = fetchSource(sha, 200, 'export const value = 1;');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(join(cwd, 'ci-gate.mts'), 'utf8'), 'export const value = 1;');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('the standalone workflow command requires a working gate and reports its decision', () => {
  const command = /run: node --input-type=module -e "(.+)"/.exec(bodies.get('ci-gate')!)![1]!;
  const cwd = mkdtempSync(join(tmpdir(), 'gate-run-'));
  try {
    const run = (needs = allPassed()) =>
      spawnSync(process.execPath, ['--input-type=module', '-e', command], {
        cwd,
        encoding: 'utf8',
        env: { NEEDS: JSON.stringify(needs), EVENT: 'pull_request', GITHUB_STEP_SUMMARY: join(cwd, 'summary') },
      });
    const file = join(cwd, 'ci-gate.mts');
    assert.equal(run().status, 1);
    for (const invalid of ['', 'invalid syntax', 'export function runGate() {}']) {
      writeFileSync(file, invalid);
      assert.equal(run().status, 1);
    }
    writeFileSync(file, readFileSync(join(workflows, '../../tools/ci-gate.ts')));
    const green = run();
    assert.equal(green.status, 0, green.stderr);
    assert.match(green.stdout, /CI gate: every job passed\./);
    const red = run(fastOnly());
    assert.equal(red.status, 1);
    assert.ok(red.stdout.includes('::error::CI gate: ' + FAST_ONLY));
    assert.ok(readFileSync(join(cwd, 'summary'), 'utf8').includes(FAST_ONLY));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
