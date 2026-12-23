import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { FIXTURE_GROUPS, fixtureNames } from './app-fixtures.ts';
import { FIXTURE_CHECKS } from './fixture-checks.ts';
import { here } from './fixtures.ts';

test('every fixture app belongs to exactly one group, and every group has a test file', () => {
  const groups = Object.entries(FIXTURE_GROUPS) as [string, readonly string[]][];
  const names = fixtureNames();
  for (const name of names) {
    const owners = groups.filter(([, words]) => words.includes(name.split('-')[0]!));
    assert.equal(owners.length, 1, `${name}: ${owners.length} groups in app-fixtures.ts`);
  }
  for (const [group, words] of groups) {
    assert.ok(existsSync(join(here, `apps-${group}.test.ts`)), `apps-${group}.test.ts`);
    for (const word of words)
      assert.ok(
        names.some((name) => name.split('-')[0] === word),
        `${group}: no fixture "${word}"`,
      );
  }
});

test('every extra check belongs to a fixture', () => {
  const names = new Set(fixtureNames());
  assert.deepEqual(
    Object.keys(FIXTURE_CHECKS).filter((name) => !names.has(name)),
    [],
  );
});
