import assert from 'node:assert/strict';
import { test } from 'vitest';
import { MARKUP_RULES } from '../src/fail-closed/markup-rules.ts';
import { FAIL_CLOSED_RULES } from '../src/fail-closed/rules-catalog.ts';

test('the catalog has every markup rule once', () => {
  for (const rule of MARKUP_RULES) {
    assert.deepEqual(
      FAIL_CLOSED_RULES.filter((other) => other.id === rule.id),
      [rule],
      rule.id,
    );
  }
  for (const id of ['element-svg-context', 'element-create', 'element-text', 'image-svg-text'])
    assert.ok(
      MARKUP_RULES.some((rule) => rule.id === id),
      id,
    );
});
