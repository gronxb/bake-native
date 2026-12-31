// node --test tests/e2e/parity5/platform-status.test.ts
// Platform UI baselines leave the status bar out (statusBarMasks): the system redraws its clock
// and indicators with its own timing, so the same screen captured twice can differ there (iPhone
// Duo's side rail in dark mode). Anything else in the region still has to match.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { PNG } from 'pngjs';
import { comparePixels } from '../../parity/lib/compare.ts';
import { BASELINE_TOL, platformChecks, statusBarMasks } from './platform.ts';

// iPhone Duo as parity5 dumps it: a 2 pt status bar frame, the page ending at x 382, the side
// rail's back button platter at y 174.
const duo = {
  window: [466, 678],
  viewportInWindow: [0, 82, 382, 562],
  statusBar: [0, 0, 466, 2],
  glassViews: [
    { class: 'PlatformGlass', frame: [394, 174, 48, 48] },
    { class: 'PlatformGlass', frame: [394, 234, 48, 100] },
    { class: 'PlatformGlass', frame: [36, 257, 106, 34] },
  ],
};

test('iPhone Duo: the side rail above its first platter is the status bar', () => {
  assert.deepEqual(
    statusBarMasks(duo, [0, 0, 466, 678]).map((m) => m.rect),
    [[382, 0, 84, 174]],
  );
  // In a region's own coordinates, clipped to it; nothing when the region does not reach it.
  assert.deepEqual(
    statusBarMasks(duo, [0, 100, 466, 400]).map((m) => m.rect),
    [[382, 0, 84, 74]],
  );
  assert.deepEqual(statusBarMasks(duo, [0, 600, 466, 78]), []);
});

test('a phone with a real status bar frame and no rail masks that frame only', () => {
  const phone = {
    window: [402, 874],
    viewportInWindow: [0, 124, 402, 750],
    statusBar: [0, 0, 402, 62],
    glassViews: [],
  };
  assert.deepEqual(
    statusBarMasks(phone, [0, 0, 402, 200]).map((m) => m.rect),
    [[0, 0, 402, 62]],
  );
  assert.deepEqual(statusBarMasks({ ...phone, statusBar: null }, [0, 0, 402, 200]), []);
});

test('a status bar that changed between captures passes; a change on the page still fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'platform-status-'));
  try {
    const scale = 3,
      w = 466 * scale,
      h = 300 * scale;
    const png = (paint) => {
      const img = new PNG({ width: w, height: h });
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = 30;
        img.data[i + 1] = 32;
        img.data[i + 2] = 40;
        img.data[i + 3] = 255;
      }
      paint(img);
      return img;
    };
    const box = (img, [x, y, bw, bh], c) => {
      for (let yy = y * scale; yy < (y + bh) * scale; yy++)
        for (let xx = x * scale; xx < (x + bw) * scale; xx++) {
          const i = (yy * w + xx) * 4;
          img.data[i] = c;
          img.data[i + 1] = c;
          img.data[i + 2] = c;
        }
    };
    const file = (name, img) => {
      const f = join(dir, name);
      writeFileSync(f, PNG.sync.write(img));
      return f;
    };
    const base = file(
      'base.png',
      png((img) => box(img, [401, 87, 32, 20], 240)),
    ); // the clock
    const clock = file(
      'clock.png',
      png((img) => box(img, [401, 95, 32, 20], 240)),
    ); // drawn elsewhere
    const page = file(
      'page.png',
      png((img) => {
        box(img, [401, 87, 32, 20], 240);
        box(img, [40, 200, 60, 20], 240);
      }),
    );
    const region = [0, 0, 466, 300];
    const tol = BASELINE_TOL; // the platform UI baselines' own tolerance
    const masks = statusBarMasks(duo, region);
    assert.equal(
      comparePixels(clock, base, join(dir, 'd1.png'), scale, tol, []).ok,
      false,
      'without the mask the clock fails',
    );
    assert.equal(
      comparePixels(clock, base, join(dir, 'd2.png'), scale, tol, masks).ok,
      true,
      'with it the clock is left out',
    );
    assert.equal(
      comparePixels(page, base, join(dir, 'd3.png'), scale, tol, masks).ok,
      false,
      'a page change still fails',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing per-device platform baseline fails closed unless PARITY5_UPDATE_BASELINES=1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'platform-baseline-'));
  const prev = process.env.PARITY5_UPDATE_BASELINES;
  try {
    const w = 80;
    const h = 60;
    const writeSolid = (name: string, rgb: [number, number, number]) => {
      const img = new PNG({ width: w, height: h });
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = rgb[0];
        img.data[i + 1] = rgb[1];
        img.data[i + 2] = rgb[2];
        img.data[i + 3] = 255;
      }
      const p = join(dir, name);
      writeFileSync(p, PNG.sync.write(img));
      return p;
    };
    const screenA = writeSolid('screen-a.png', [32, 48, 80]);
    const screenB = writeSolid('screen-b.png', [200, 40, 40]);
    const baselinesDir = join(dir, 'baselines');
    const expectedBase = join(baselinesDir, 'ios-Test-Phone', 'swift-ui-light-phone.png');
    const common = {
      platform: 'ios',
      device: 'Test Phone',
      variant: 'swift-ui',
      cell: 'swift-ui-light-phone',
      dump: { os: '18.1', window: [w, h], viewportInWindow: [0, 0, w, h] },
      dir,
      baselinesDir,
    };

    delete process.env.PARITY5_UPDATE_BASELINES;
    const missing = platformChecks({ ...common, screen: screenA });
    assert.equal(missing.baseline?.status, 'missing');
    assert.equal(existsSync(expectedBase), false, 'must not silently auto-record a missing baseline');
    assert.ok(missing.failures.some((f: string) => f.includes('missing baseline')));
    assert.ok(missing.checks.some((c: { pass: boolean | null }) => c.pass === false));

    process.env.PARITY5_UPDATE_BASELINES = '0';
    const disabled = platformChecks({ ...common, screen: screenA });
    assert.equal(disabled.baseline?.status, 'missing');
    assert.equal(existsSync(expectedBase), false, 'PARITY5_UPDATE_BASELINES=0 must still fail closed');
    assert.ok(disabled.failures.length > 0);

    process.env.PARITY5_UPDATE_BASELINES = '1';
    const recorded = platformChecks({ ...common, screen: screenA });
    assert.equal(recorded.baseline?.status, 'recorded');
    assert.equal(recorded.failures.length, 0);
    assert.equal(existsSync(expectedBase), true);

    delete process.env.PARITY5_UPDATE_BASELINES;
    const matched = platformChecks({ ...common, screen: screenA });
    assert.equal(matched.baseline?.status, 'match');
    assert.equal(matched.failures.length, 0);

    const changed = platformChecks({ ...common, screen: screenB });
    assert.equal(changed.baseline?.status, 'changed');
    assert.ok(changed.failures.length > 0);
  } finally {
    if (prev === undefined) delete process.env.PARITY5_UPDATE_BASELINES;
    else process.env.PARITY5_UPDATE_BASELINES = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
