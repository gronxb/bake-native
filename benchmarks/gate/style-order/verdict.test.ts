import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { commitOf, verdictOf } from './verdict.mjs';

const quiet = [-1, 1];

test('the whole range decides, not its middle', () => {
  expect(verdictOf([-1, 3], quiet)).toBe('ok');
  expect(verdictOf([3.1, 5], quiet)).toBe('ABOVE 3 %');
  expect(verdictOf([-1, 3.1], quiet)).toBe('CANNOT ANSWER (range crosses 3 %)');
  expect(verdictOf([3, 9], quiet)).toBe('CANNOT ANSWER (range crosses 3 %)');
});

test('a bad control never gives a pass or a fail', () => {
  for (const control of [[-2, 1.1], [-3.1, -1], [1, 3.1]])
    for (const change of [[-1, 0], [5, 6]]) expect(verdictOf(change, control)).toBe('CANNOT ANSWER (control)');
});

test('the new side is a full commit that has the file', () => {
  const root = mkdtempSync(join(tmpdir(), 'style-order-'));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'without the file');
  const without = git('rev-parse', 'HEAD');
  mkdirSync(join(root, 'packages/core/src'), { recursive: true });
  writeFileSync(join(root, 'packages/core/src/style-order.js'), '');
  git('add', '.');
  git('commit', '-q', '-m', 'with it');
  const head = git('rev-parse', 'HEAD');
  expect(commitOf(root, head)).toBe(head);
  for (const name of [without, 'HEAD', head.slice(0, 9), '', '0'.repeat(40)]) expect(() => commitOf(root, name)).toThrow();
});
