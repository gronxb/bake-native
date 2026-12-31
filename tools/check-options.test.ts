import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'vitest';
import { usage, wrongOption } from './check-options.ts';
import { STAGES } from './check-plan.ts';

const script = join(resolve(import.meta.dirname), 'check.ts');
// --plan also starts nothing, so this test cannot start a check even when the option is lost.
const check = (...args: string[]) => spawnSync(process.execPath, [script, ...args, '--plan'], { encoding: 'utf8' });

test('--help prints every stage and starts nothing', () => {
  for (const option of ['--help', '-h']) {
    const { status, stdout } = check(option);
    assert.equal(status, 0);
    assert.equal(stdout, `${usage(STAGES)}\n`);
    for (const { id } of STAGES) assert.match(stdout, new RegExp(`^  ${id} `, 'm'));
  }
});

test('an unknown option is an error and starts nothing', () => {
  const { status, stdout, stderr } = check('--onyl', 'rules');
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /^check: unknown option --onyl\n/);
});

test('every option that the check reads is known, and one with a value needs it', () => {
  const read = [...readFileSync(script, 'utf8').matchAll(/\b(flag|opt)\('(--[\w-]+)'/g)];
  assert.ok(read.length > 8);
  for (const [, kind, name] of read) {
    if (kind === 'opt') assert.match(wrongOption([name!]) ?? '', /needs </, name);
    assert.equal(wrongOption(wrongOption([name!]) ? [name!, 'x'] : [name!]), null, name);
  }
  assert.match(wrongOption(['--only', '--quick']) ?? '', /--only needs <a,b>/);
  assert.match(wrongOption(['rules']) ?? '', /unknown option rules/);
  assert.equal(wrongOption(['--', '--quick']), null);
});
