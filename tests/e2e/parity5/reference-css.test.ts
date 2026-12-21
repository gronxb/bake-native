import assert from 'node:assert/strict';
import { test } from 'vitest';
import { REFERENCE_CSS, WEB_PLATFORM_CSS, referenceCSS } from './cell.ts';

const big = { contentSize: 'UICTContentSizeCategoryAccessibilityL' };
const standard = { contentSize: 'UICTContentSizeCategoryL' };

test('iOS Accessibility Large sets the fractional root size alongside the existing reference rules', () => {
  assert.equal(
    referenceCSS('ios', big, 'header'),
    [WEB_PLATFORM_CSS.header, REFERENCE_CSS.ios, `:where(html) { font-size: ${(16 * 33) / 17}px; }`].join('\n'),
  );
});

test('default iOS and explicit 1x captures leave the root alone', () => {
  for (const dump of [standard, {}, { ...big, fontScale: 1 }]) {
    assert.equal(referenceCSS('ios', dump), REFERENCE_CSS.ios);
  }
});

test('only iOS infers a scale from the category and an explicit scale always wins', () => {
  for (const platform of ['android', 'mac', 'windows', 'web']) {
    assert.equal(referenceCSS(platform, big), platform === 'android' ? REFERENCE_CSS.android : '');
  }
  for (const platform of ['ios', 'android']) {
    assert.equal(
      referenceCSS(platform, { ...big, fontScale: 1.5 }),
      `${REFERENCE_CSS[platform]}\n:where(html) { font-size: 24px; }`,
    );
  }
});

test('calibration: losing the category must change the Accessibility Large reference', () => {
  const scaled = referenceCSS('ios', big);
  const dropped = referenceCSS('ios', {});
  assert.notEqual(scaled, dropped);
  assert.equal(scaled, referenceCSS('ios', { fontScale: 33 / 17 }));
});
