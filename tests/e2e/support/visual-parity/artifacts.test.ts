import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'vitest';
import { formatParityFailure, type ParityReport, resolveParityArtifactDir } from './artifacts.ts';

describe('visual-parity/artifacts', () => {
  test('resolveParityArtifactDir places artifacts under the run output dir next to results/', () => {
    const dir = resolveParityArtifactDir(
      '/repo/tests/e2e/.e2e/my-run/results/some-test-abc/attempt-0/screenshots/001-parity.png',
      'macos',
      'images-react',
      '/repo/tests/e2e/.e2e',
    );
    assert.equal(dir, path.join('/repo/tests/e2e/.e2e/my-run', 'parity', 'macos', 'images-react'));

    const fallback = resolveParityArtifactDir('/tmp/shot.png', 'windows', 'sticky', '/repo/tests/e2e/.e2e');
    assert.equal(fallback, path.join('/repo/tests/e2e/.e2e', 'parity', 'windows', 'sticky'));
  });

  test('formatParityFailure prints diff ratios, worst tile, viewport, crop, and artifact paths', () => {
    const report: ParityReport = {
      ok: false,
      scenarioId: 'sticky',
      screen: 'octane/sticky',
      platform: 'android',
      colorScheme: 'light',
      viewportCss: { width: 411, height: 794 },
      scale: 2.625,
      cropPx: { x: 0, y: 252, width: 1079, height: 2084 },
      fonts: { geist: true, mono: false },
      size: { native: [1079, 2084], web: [1079, 2084] },
      diffRatio: 0.0042,
      diffPixels: 9443,
      totalPixels: 2248636,
      exactRatio: 0.962,
      aaRatio: 0.031,
      imageRatio: 0,
      maxDelta: 210,
      maxDiffDelta: 195,
      worstTile: { ratio: 0.125, x: 32, y: 128 },
      topTiles: [{ ratio: 0.125, x: 32, y: 128 }],
      masks: [],
      thresholds: {
        channelThreshold: 12,
        neighborRadius: 1,
        blurRadius: 1,
        tileSize: 32,
        maxDiffRatio: 0.001,
        maxTileDiffRatio: 0.04,
        imageThreshold: 32,
      },
      artifacts: {
        dir: '/out/parity/android/sticky',
        nativePng: '/out/parity/android/sticky/native.png',
        chromiumPng: '/out/parity/android/sticky/chromium.png',
        diffPng: '/out/parity/android/sticky/diff.png',
        reportJson: '/out/parity/android/sticky/report.json',
      },
    };
    const msg = formatParityFailure(report);
    assert.match(msg, /sticky \(octane\/sticky\) on android/);
    assert.match(msg, /global diff 0\.420% > 0\.100%/);
    assert.match(msg, /worst 32px tile 12\.5% > 4\.0% at \(32, 128\) CSS px/);
    assert.match(msg, /411x794 CSS px @ 2\.625x/);
    assert.match(msg, /\/out\/parity\/android\/sticky\/diff\.png/);
  });
});
