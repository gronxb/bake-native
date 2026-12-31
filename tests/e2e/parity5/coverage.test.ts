import { expect, test } from 'vitest';
import { checkReferenceCoverage, hasVisibleText } from './coverage.ts';
import { ALL, VARIANTS, onTarget } from './variants.ts';

const web = ALL.filter((variant) => onTarget(variant, 'web'));

test('rn-migration requires a visible first asset, even when the header reports 5000 assets', () => {
  const text = VARIANTS['rn-migration'].webVisibleText;
  const header = { text: '5000 assets', rect: [24, 48, 120, 16] };
  const row = { text: 'Asset #1', rect: [72, 142, 58, 21] };
  const screen = { viewport: [390, 844], nodes: [header] };
  expect(hasVisibleText(screen, text)).toBe(false);
  expect(hasVisibleText({ ...screen, nodes: [header, { ...row, clip: [8, 129, 374, 0] }] }, text)).toBe(false);
  expect(hasVisibleText({ ...screen, nodes: [header, row], scroll: [0, 200] }, text)).toBe(false);
  expect(hasVisibleText({ ...screen, nodes: [header, row] }, text)).toBe(true);
});

test('the complete web build covers the configured parity5 references', () => {
  checkReferenceCoverage(ALL, web);
});

test('losing one reference fails even if another appears twice', () => {
  const missing = web.filter((variant) => variant !== 'app-layout');
  expect(() => checkReferenceCoverage(ALL, [...missing, 'app-starter'])).toThrow(/67\/68.*app-layout/);
});

test('deleting the same variant from the registry and build cannot reset the baseline', () => {
  const reduced = web.slice(1);
  expect(() => checkReferenceCoverage(reduced, reduced)).toThrow(/67.*68/);
});
