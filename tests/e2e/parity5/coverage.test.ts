import { expect, test } from 'vitest';
import { checkReferenceCoverage } from './coverage.ts';
import { ALL, onTarget } from './variants.ts';

const web = ALL.filter((variant) => onTarget(variant, 'web'));

test('the complete web build covers the configured parity5 references', () => {
  checkReferenceCoverage(ALL, web);
});

test('losing one reference fails even if another appears twice', () => {
  const missing = web.filter((variant) => variant !== 'app-layout');
  expect(() => checkReferenceCoverage(ALL, [...missing, 'app-starter'])).toThrow(/66\/67.*app-layout/);
});

test('deleting the same variant from the registry and build cannot reset the baseline', () => {
  const reduced = web.slice(1);
  expect(() => checkReferenceCoverage(reduced, reduced)).toThrow(/66.*67/);
});
