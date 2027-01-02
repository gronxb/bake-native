import assert from 'node:assert/strict';
import { test } from 'vitest';
import { projectError } from './app-source.ts';
import { errorLines, errorPlaces, failureResult, saidOf, otherErrorLines } from './build-errors.ts';

const found = (line: number, message: string) =>
  Object.assign(new Error(`src/App.tsrx:${line}: ${message}`), {
    rule: 'element-ref-member',
    loc: { file: 'src/App.tsrx', line, column: 4 },
  });

test('the others that a renderer found in the same file are reported after the first, with their position', () => {
  const root = process.cwd();
  const inApp = (line: number, message: string) => {
    const error = found(line, message);
    error.loc.file = `${root}/src/App.tsrx`;
    error.message = `${error.loc.file}:${line}: ${message}`;
    return error;
  };
  const thrown = Object.assign(inApp(12, 'first'), { more: [inApp(13, 'second'), inApp(20, 'third')] });
  const failure = { errors: [projectError(thrown, root), found(3, 'of another file')] };
  assert.deepEqual(errorLines(failure), [
    'src/App.tsrx:12:5: error: first',
    'src/App.tsrx:13:5: error: second',
    'src/App.tsrx:20:5: error: third',
    'src/App.tsrx:3:5: error: src/App.tsrx:3: of another file',
  ]);
  const { errors, summary } = failureResult(failure, 1);
  assert.deepEqual(
    errors!.map((e) => [e.id, e.file, e.line, e.column]),
    [12, 13, 20, 3].map((line) => ['element-ref-member', 'src/App.tsrx', line, 5]),
  );
  assert.equal(summary!.total, 4);
});

test('an error without a list is printed, and is no finding', () => {
  assert.deepEqual(errorLines(new Error('no such file')), ['error: no such file']);
  assert.deepEqual(failureResult(new Error('no such file'), 1).errors, []);
});

test('an error that is known by its place is not listed again, and any other one is', () => {
  const nameOf = (file: string) => file.replace('/app/', '');
  const at = (file: string, line: number) => ({ id: `/app/${file}?raw`, message: 'no', loc: { line, column: 4 } });
  const places = new Set(errorPlaces({ errors: [found(12, 'first'), at('src/B.tsrx', 3)] }, nameOf));
  assert.deepEqual([...places], ['src/App.tsrx:12:4', 'src/B.tsrx:3:4']);
  const left = (...errors: any[]) => otherErrorLines({ errors }, places, nameOf).length;
  assert.equal(left(found(12, 'the same in other words'), at('src/B.tsrx', 3)), 0);
  assert.equal(left(found(13, 'first'), at('src/C.tsrx', 3), new Error('nowhere')), 3);
});

test('a target that stops at another file says nothing about this one', () => {
  const line = errorLines({ errors: [found(12, 'first')] })[0];
  assert.ok(
    saidOf(line, ['src/App.tsrx:12:5: error: no']) && saidOf(line, ['error: a', 'App.tsrx:3:1: error: syntax']),
  );
  for (const other of ['src/B.tsrx:12:5: error: no', 'error: src/App.tsrx: no', 'src/OtherApp.tsrx:1:1: error: no'])
    assert.ok(!saidOf(line, [other]), other);
  assert.ok(saidOf('error: no such file', ['error: no such file']) && !saidOf('error: no such file', [line]));
});
