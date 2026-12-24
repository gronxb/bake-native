import assert from 'node:assert/strict';
import { test } from 'vitest';
import { difference, loggedTests, partSteps, passedTests, stepReport, type Step } from './ci-trial.ts';

const cargo = (...args: string[]): Step => ({ label: args.join(' '), cmd: 'cargo', args });
const node = (...args: string[]): Step => ({ label: args.join(' '), cmd: 'node', args });
const mixed: Step = {
  ...node(
    'vitest.mjs',
    'run',
    'packages/cli/test/lazy-chunks.test.ts',
    'packages/cli/test/resumable.test.ts',
    '--maxWorkers=2',
  ),
  env: { BAKE_HEADLESS: 'host', BAKE_CSS_LINT: 'lint' },
};
const steps = [
  cargo('test', '-p', 'bake-core', '-p', 'bake-jsi', '-p', 'bake-host-gpui', '-p', 'bake-wasm'),
  cargo('build', '-p', 'bake-jsi', '--bin', 'bake_headless'),
  cargo('build', '-p', 'bake-css-lint'),
  mixed,
  node('tools/conformance/run-hermes.ts'),
  node('tests/e2e/bake-studio/web.ts'),
  cargo('test', '--workspace', '-q'),
];

test('the two parts hold every step, and each crate and test file once', () => {
  assert.deepEqual(
    partSteps(steps, 'mac').map((s) => s.args.join(' ')),
    [
      'test -p bake-jsi -p bake-host-gpui',
      'build -p bake-jsi --bin bake_headless',
      'build -p bake-css-lint',
      'vitest.mjs run packages/cli/test/lazy-chunks.test.ts --maxWorkers=2',
      'tools/conformance/run-hermes.ts',
      'test -p bake-jsi -p bake-host-gpui',
    ],
  );
  const linux = partSteps(steps, 'linux');
  assert.deepEqual(
    linux.map((s) => s.args.join(' ')),
    [
      'test -p bake-core -p bake-wasm --features bake-core/url-ffi',
      'build -p bake-css-lint',
      'vitest.mjs run packages/cli/test/resumable.test.ts --maxWorkers=2',
      'tests/e2e/bake-studio/web.ts',
      'test --workspace --exclude bake-jsi --exclude bake-host-gpui --features bake-core/url-ffi',
    ],
  );
  assert.deepEqual(linux[2]!.env, { BAKE_CSS_LINT: 'lint' });
});

test('the job as it is keeps its steps, with the test names', () => {
  assert.deepEqual(partSteps(steps, 'before'), [
    ...steps.slice(0, -1),
    { ...steps.at(-1)!, args: ['test', '--workspace'] },
  ]);
});

const output = `
     Running unittests src/lib.rs (target/debug/build/bake-css/1a2b/out/bake_css-1a2b)
test a::one ... ok
test a::two ... ignored
test result: ok. 1 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out
     Running tests/select.rs (target/debug/deps/select-0f0f)
test one ... ok
test result: ok. 1 passed; 0 failed
   Doc-tests bake_css
test src/lib.rs - f (line 3) ... ok
test result: ok. 1 passed; 0 failed
`;

test('reads the names of the tests that passed, with their crate and file', () => {
  assert.deepEqual(passedTests(output), [
    'bake-css doc src/lib.rs - f (line 3)',
    'bake-css src/lib.rs a::one',
    'select tests/select.rs one',
  ]);
  assert.throws(() => passedTests(output.replace('test one ... ok\n', '')), /read 2 test names, the output counts 3/);
});

test('compares lists of names from job logs, a name that ran twice as two', () => {
  assert.deepEqual(loggedTests('2026-01-01T00:00:00Z RAN-TEST rust a b c\nother'), ['rust a b c']);
  assert.deepEqual(difference(['a', 'a', 'b'], ['a', 'c']), { lost: ['a', 'b'], added: ['c'] });
});

test('a step whose output cannot be read fails alone, with the reason and the output', () => {
  const step = cargo('test', '-p', 'bake-css');
  const good = stepReport('rust', step, { status: 0, seconds: '1.0', output });
  assert.equal(good.ok, true);
  assert.equal(good.lines[0], 'STEP ok 1.0 s  rust: test -p bake-css');
  assert.equal(loggedTests(good.lines.join('\n')).length, 3);

  const odd = stepReport('rust', step, {
    status: 0,
    seconds: '1.0',
    output: output.replace('test one ... ok\n', 'test one ... noise ok\n'),
  });
  assert.equal(odd.ok, false);
  assert.equal(odd.lines[0], 'STEP FAILED 1.0 s  rust: test -p bake-css');
  assert.match(odd.lines.join('\n'), /read 2 test names, the output counts 3 passed[\s\S]*test one \.\.\. noise ok/);
  assert.deepEqual(loggedTests(odd.lines.join('\n')), []);
});
