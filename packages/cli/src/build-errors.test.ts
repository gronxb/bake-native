import assert from 'node:assert/strict';
import { test } from 'vitest';
import { projectError } from './app-source.ts';
import { errorLines, failureResult } from './build-errors.ts';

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

test('with whole names, lines are equal only for the same words about the same place', () => {
  const nameOf = (file: string) => file.replace('/app/', '');
  const at = (file: string, line?: number, message = 'no') => ({ id: file, message, loc: line && { line, column: 4 } });
  const line = (error: any) => errorLines({ errors: [error] }, nameOf)[0];
  assert.equal(line(at('/app/src/B.tsrx?raw', 3)), 'src/B.tsrx:3:5: error: no');
  assert.equal(line(at('/app/src/B.tsrx', 3)), line(at('src/B.tsrx', 3)));
  const others = [
    at('/app/B.tsrx', 3),
    at('/app/src/B.tsrx', 4),
    at('/app/src/B.tsrx', 3, 'not'),
    at('/app/src/B.tsrx'),
  ];
  for (const other of [...others, new Error('no')]) assert.notEqual(line(other), line(at('/app/src/B.tsrx', 3)));
  assert.deepEqual(errorLines(at('/app/src/B.tsrx', 3)), ['B.tsrx:3:5: error: no']);
});
