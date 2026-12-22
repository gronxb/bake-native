import assert from 'node:assert/strict';
import { test } from 'vitest';
import { validateInlineCssVarValue } from '../src/css-var-validation.js';
import { tokens } from './custom-properties.ts';

test('inline custom property tokens agree with bake-css lint', () => {
  assert.deepEqual(
    tokens.filter(([value, , accepted]) => (validateInlineCssVarValue('--x', value) === null) !== accepted),
    [],
  );
});
