import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { resolveDesktopGeometry, resolveMobileGeometry, snapAndroidDensity } from './geometry.ts';

describe('visual-parity/geometry', () => {
  test('snapAndroidDensity snaps noisy pixel measurements to exact Android DPI buckets', () => {
    // Pixel 8 (420dpi => 2.625): 100px stage measured as 263px => 2.63
    assert.equal(snapAndroidDensity(263 / 100), 2.625);
    // 90px image measured as 236px => 2.6222
    assert.equal(snapAndroidDensity(236 / 90), 2.625);
    // Exact 2x / 3x / 2.75x / 2.8125x
    assert.equal(snapAndroidDensity(2.01), 2.0);
    assert.equal(snapAndroidDensity(2.99), 3.0);
    assert.equal(snapAndroidDensity(2.74), 2.75);
    assert.equal(snapAndroidDensity(2.8125), 2.8125);
    // Non-standard density outside 2.5% tolerance quantizes to 1/160
    assert.equal(snapAndroidDensity(3.25), 520 / 160);
    assert.throws(() => snapAndroidDensity(0));
    assert.throws(() => snapAndroidDensity(Number.NaN));
  });

  test('resolveDesktopGeometry handles Windows exact client captures at 1x and 1.5x', () => {
    const win1x = resolveDesktopGeometry('windows', { width: 402, height: 874 });
    assert.equal(win1x.scale, 1);
    assert.deepEqual(win1x.viewportCss, { width: 402, height: 874 });
    assert.deepEqual(win1x.cropPx, { x: 0, y: 0, width: 402, height: 874 });

    const win15x = resolveDesktopGeometry('windows', { width: 603, height: 1311 });
    assert.equal(win15x.scale, 1.5);
    assert.deepEqual(win15x.viewportCss, { width: 402, height: 874 });
    assert.deepEqual(win15x.cropPx, { x: 0, y: 0, width: 603, height: 1311 });
  });

  test('resolveDesktopGeometry crops macOS titlebar above the 402x874 client area', () => {
    // Retina 2x macOS window with 28pt (56px) titlebar => 804 x (1748 + 56) = 804 x 1804
    const mac2x = resolveDesktopGeometry('macos', { width: 804, height: 1804 });
    assert.equal(mac2x.scale, 2);
    assert.deepEqual(mac2x.viewportCss, { width: 402, height: 874 });
    assert.deepEqual(mac2x.cropPx, { x: 0, y: 56, width: 804, height: 1748 });
    assert.deepEqual(mac2x.masks, [
      { id: 'macos-window-corner-bl', rect: [0, 850, 24, 24] },
      { id: 'macos-window-corner-br', rect: [378, 850, 24, 24] },
    ]);

    // Non-Retina 1x macOS window with 28px titlebar
    const mac1x = resolveDesktopGeometry('macos', { width: 402, height: 902 });
    assert.equal(mac1x.scale, 1);
    assert.deepEqual(mac1x.cropPx, { x: 0, y: 28, width: 402, height: 874 });
  });

  test('resolveMobileGeometry derives iOS top chrome and bottom crop dynamically from landmarks', () => {
    // iPhone 16 Pro (402x874pt @ 3x => 1206x2622px). Nav bar + status bar = 106pt (318px).
    // Landmark has CSS y = 16px, measured natively at y = 122pt (366px).
    const ios = resolveMobileGeometry({
      platform: 'ios',
      imageSize: { width: 1206, height: 2622 },
      scale: 3,
      landmarkNativeTopPx: 122 * 3,
      landmarkWebTopCss: 16,
    });
    assert.equal(ios.scale, 3);
    // topPx = 366 - 48 = 318 (106pt), bottomPx = 2622 - 34*3 = 2520 => height = 2202 (734pt)
    assert.deepEqual(ios.viewportCss, { width: 402, height: 734 });
    assert.deepEqual(ios.cropPx, { x: 0, y: 318, width: 1206, height: 2202 });
  });

  test('resolveMobileGeometry uses bottomAnchor when present (e.g. sticky fixed footer on Android)', () => {
    // Pixel 8 (1080x2400 @ 2.625x => 411x914 CSS px). Top bar 252px (96dp).
    // Fixed footer ends at y = 2337px (above 63px / 24dp gesture bar).
    const android = resolveMobileGeometry({
      platform: 'android',
      imageSize: { width: 1080, height: 2400 },
      scale: 2.625,
      landmarkNativeTopPx: 252,
      landmarkWebTopCss: 0,
      bottomAnchorNativeBottomPx: 2337,
    });
    assert.equal(android.scale, 2.625);
    assert.equal(android.cropPx.y, 252);
    // contentHeightPx = 2337 - 252 = 2085 => 794.28 => 794 CSS px => alignedHeightPx = round(794 * 2.625) = 2084
    assert.deepEqual(android.viewportCss, { width: 411, height: 794 });
    assert.deepEqual(android.cropPx, { x: 0, y: 252, width: 1079, height: 2084 });
    assert.deepEqual(android.masks, [{ id: 'android-actionbar-shadow', rect: [0, 0, 411, 3] }]);
  });
});
