import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { REFERENCE_CSS, WEB_PLATFORM_CSS, referenceCSS, webPlatformCSS } from './cell.ts';
import { savedCell } from './rejudge.ts';
import { CHROMIUM_ARGS, chromiumArgs } from './web.ts';

test('iOS passes the captured fractional scale to Chromium alongside the platform rules', () => {
  const fontScale = Math.fround(1.713);
  assert.equal(
    referenceCSS('ios', { fontScale }, 'header'),
    [WEB_PLATFORM_CSS.header, REFERENCE_CSS.ios, `:where(html) { font-size: ${16 * fontScale}px; }`].join('\n'),
  );
  assert.equal(referenceCSS('ios', { fontScale: 1 }), REFERENCE_CSS.ios);
});

test('rejudging a saved scrolled iOS capture uses its own fontScale', () => {
  const src = mkdtempSync(join(tmpdir(), 'parity5-ios-'));
  try {
    const report = { platform: 'ios', variant: 'showcase', cell: 'showcase-light-bigtext-scrolled' };
    writeFileSync(join(src, 'report.json'), JSON.stringify(report));
    writeFileSync(join(src, 'ios.json'), JSON.stringify({ fontScale: 1.625 }));
    writeFileSync(join(src, 'ios-hydrated.png'), '');
    const cell = savedCell(src, join(src, 'out'));
    assert.ok(cell?.innerScroll);
    assert.equal(
      referenceCSS(cell.platform, cell.hydrated.dump),
      `${REFERENCE_CSS.ios}\n:where(html) { font-size: 26px; }`,
    );
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
});

test('calibration: an iOS dump missing fontScale must fail even if it records a category', () => {
  assert.throws(() => referenceCSS('ios', {}), /iOS.*fontScale/);
  const legacy = JSON.parse('{"contentSize":"UICTContentSizeCategoryAccessibilityL"}');
  assert.throws(() => referenceCSS('ios', legacy), /iOS.*fontScale/);
});

test('iOS requires a finite positive number for fontScale', () => {
  for (const fontScale of [null, undefined, NaN, Infinity, -Infinity, 0, -1, '1.5', true]) {
    assert.throws(() => referenceCSS('ios', { fontScale }), /iOS.*fontScale/);
  }
});

test('non-iOS captures still support optional fontScale', () => {
  for (const platform of ['android', 'mac', 'windows', 'web']) {
    assert.equal(referenceCSS(platform, {}), platform === 'android' ? REFERENCE_CSS.android : '');
  }
  assert.equal(
    referenceCSS('android', { fontScale: 1.5 }),
    `${REFERENCE_CSS.android}\n:where(html) { font-size: 24px; }`,
  );
});

test('desktop GPUI keeps Chromium web header visible while iOS and Android hide OS-drawn bars', () => {
  for (const platform of ['mac', 'macos', 'windows']) {
    assert.equal(webPlatformCSS(platform, 'header'), null, `${platform} must show Chromium header`);
    assert.equal(webPlatformCSS(platform, 'tabBar'), null, `${platform} must show Chromium tabBar`);
    assert.equal(referenceCSS(platform, {}, 'header'), '');
  }
  assert.equal(webPlatformCSS('ios', 'header'), WEB_PLATFORM_CSS.header);
  assert.equal(webPlatformCSS('ios', 'tabBar'), WEB_PLATFORM_CSS.tabBar);
  assert.equal(webPlatformCSS('android', 'header'), WEB_PLATFORM_CSS.header);
  assert.equal(webPlatformCSS('android', 'tabBar'), WEB_PLATFORM_CSS.tabBar);
  assert.equal(referenceCSS('android', {}, 'header'), [WEB_PLATFORM_CSS.header, REFERENCE_CSS.android].join('\n'));
});

test('Chromium reference disables partial rasterization at every device scale', () => {
  assert.ok(CHROMIUM_ARGS.includes('--disable-partial-raster'));
  for (const scale of [1, 2, 3]) {
    const args = chromiumArgs(scale);
    assert.ok(args.includes('--disable-partial-raster'), `missing --disable-partial-raster at ${scale}x`);
    if (scale === 1) {
      assert.equal(
        args.some((a) => a.startsWith('--force-device-scale-factor=')),
        false,
      );
    } else {
      assert.ok(args.includes(`--force-device-scale-factor=${scale}`));
    }
  }
});
