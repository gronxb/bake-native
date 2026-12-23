import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { namedPaths, pathsWithoutTest } from './named-paths.ts';

const run = (...words: string[]) => namedPaths(['node', 'e2e', 'run', ...words]);
const cli = path.join(import.meta.dirname, 'node_modules/e2e/dist/cli/bin.js');

test('the value of an option is not a named path', () => {
  assert.deepEqual(run('--target', 'web', 'scenarios/router', '--grep', 'x', 'a.e2e.ts:3'), [
    'scenarios/router',
    'a.e2e.ts:3',
  ]);
  assert.deepEqual(run('--output', 'dir', '--reporter=list', '-u', '--last-failed', 'a'), ['a']);
  assert.deepEqual(run('--grep', '--headed', 'a'), ['a']);
  assert.deepEqual(run('--trace', 'on', 'a'), ['a']);
  assert.deepEqual(run('a', '--trace', '--video', '--headed'), ['a']);
  assert.deepEqual(run('--headed', '--', '-a', 'b'), ['-a', 'b']);
  assert.deepEqual(run('--step', 'next'), []);
  assert.deepEqual(run('--step', 'a'), ['a']);
});

test('only `e2e run` names paths to run', () => {
  assert.deepEqual(namedPaths(['node', 'e2e', 'list', 'a']), []);
  assert.deepEqual(namedPaths(['node', 'worker.js']), []);
});

test('every option of the installed `e2e run` is read the way the runner reads it', () => {
  const help = execFileSync(process.execPath, [cli, 'run', '--help'], { encoding: 'utf8' });
  const options = [...help.matchAll(/^ {2}(?:-\w, )?(--[\w-]+)(?: ([<[]))?/gm)];
  assert.ok(options.length > 30, help);
  for (const [, option, value] of options) {
    const expected = value === '<' ? [] : value === '[' ? [] : ['word'];
    assert.deepEqual(run(option!, 'word'), expected, option);
    assert.deepEqual(run(option!, '-x', 'word'), ['word'], option);
  }
});

test('a name without a file, and a line without a test, are missing beside names that match', async () => {
  const asked: string[] = [];
  const runner = {
    unmatched: async (names: readonly string[]) => names.filter((name) => name.startsWith('wrong')),
    selectsTest: async (name: string) => {
      asked.push(name);
      return name.endsWith(':12');
    },
  };
  const names = ['good', 'wrong', 'good:12', 'good:3', 'wrong:12', 'wrong'];
  assert.deepEqual(await pathsWithoutTest(names, runner), ['wrong', 'good:3', 'wrong:12']);
  assert.deepEqual(asked, ['good:12', 'good:3']);
  assert.deepEqual(await pathsWithoutTest([], runner), []);
});

test('the runner accepts every form of a path that it runs, and no other', () => {
  const file = 'platform/catalog/offset-card.e2e.ts';
  const source = readFileSync(path.join(import.meta.dirname, file), 'utf8').split('\n');
  const line = source.findIndex((text) => text.startsWith('test(')) + 1;
  const good = [
    'platform/catalog',
    './platform/catalog/',
    file,
    path.join(import.meta.dirname, file),
    'catalog/offset-card.e2e.ts',
    'offset-card.e2e.ts',
    'offset-card',
    'platform/**/offset-*.e2e.ts',
    `${file}:${line}`,
    ...(path.sep === '\\' ? [file.replaceAll('/', '\\'), 'platform\\catalog'] : []),
  ];
  const wrong = [
    'platform/catalog/offset-card',
    'platform/no-such-folder',
    `${file}:${line + 1}`,
    `gone.e2e.ts:${line}`,
  ];
  // In plain Node, as in a run: Vitest replaces the stack traces the runner reads test lines from.
  const script = `
    import { listRunner, pathsWithoutTest } from './named-paths.ts';
    const runner = listRunner(process.cwd(), ['platform/catalog/*.e2e.ts']);
    console.log(JSON.stringify(await pathsWithoutTest(process.argv.slice(1), runner)));`;
  const found = execFileSync(process.execPath, ['--input-type=module', '-e', script, '--', ...good, ...wrong], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(found), wrong);
}, 60_000);
