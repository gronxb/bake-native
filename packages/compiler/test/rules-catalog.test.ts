import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'vitest';
import { FAIL_CLOSED_RULES, type FailClosedRuleSpec } from '../src/index.ts';

const folder = new URL('../src/fail-closed/catalog/', import.meta.url);
const parts = await Promise.all(
  readdirSync(folder)
    .filter((file) => file !== 'spec.ts')
    .map(async (file) => {
      const rules = Object.values(await import(new URL(file, folder).href)).flat() as FailClosedRuleSpec[];
      return { name: file.replace('.ts', ''), rules };
    }),
);

test('the catalog has every rule of every part once', () => {
  const ids = parts.flatMap((part) => part.rules.map((rule) => rule.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(FAIL_CLOSED_RULES.map((rule) => rule.id).sort(), ids.sort());
});

test('a part has only rules of its category, and only `families` matches by prefix', () => {
  for (const { name, rules } of parts) {
    if (name === 'families') continue;
    assert.deepEqual([...new Set(rules.map((rule) => rule.category))], [name]);
    assert.deepEqual(
      rules.filter((rule) => rule.prefix),
      [],
    );
  }
});
