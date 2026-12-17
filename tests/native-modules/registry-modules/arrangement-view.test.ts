import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { readViewSpec } from '../../../packages/codegen/src/index.ts';
import {
  arrangementLayout,
  decodeGeometry,
  flatGeometry,
  flatSystem,
  paneStyle,
  payload,
} from '../../../registry/modules/arrangement-view/layout.portable.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const specPath = join(repo, 'registry/modules/arrangement-view/ArrangementView.native.ts');

describe('arrangement-view registry view: spec and portable layout engine', () => {
  test('ArrangementView.native.ts parses cleanly with readViewSpec', () => {
    const spec = readViewSpec(readFileSync(specPath, 'utf8'), 'ArrangementView.native.ts');
    assert.equal(spec.name, 'ArrangementView');
    assert.equal(spec.role, 'region');
    assert.equal(spec.interactive, true);
    assert.deepEqual(
      spec.props.map((p) => p.name).sort(),
      ['arrangement', 'axes', 'hingeGap', 'hingePolicy', 'mounted', 'observeOnly', 'primaryEdge'],
    );
    assert.deepEqual(spec.events.map((e) => e.name), ['onGeometry']);
  });

  test('payload applies defaults and fails closed on invalid options', () => {
    assert.deepEqual(payload({}), {
      arrangement: 'split',
      axes: 'both',
      primaryEdge: 'leading',
      hingePolicy: 'avoidSeparating',
      hingeGap: 24,
    });
    assert.equal(payload({ hingeGap: 0 }).hingeGap, 0);

    for (const badGap of [-1, -0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(() => payload({ hingeGap: badGap }), RangeError);
    }
    assert.throws(() => payload({ arrangement: 'invalid' as any }), RangeError);
    assert.throws(() => payload({ axes: 'diagonal' as any }), RangeError);
    assert.throws(() => payload({ primaryEdge: 'center' as any }), RangeError);
    assert.throws(() => payload({ hingePolicy: 'maybe' as any }), RangeError);
  });

  test('flatGeometry handles single pane, dual pane, axes, primaryEdge, RTL, overlay, and zero sizes', () => {
    // Zero-size pre-layout container
    const zero = flatGeometry(flatSystem(0, 0), {});
    assert.deepEqual(zero.primary, { x: 0, y: 0, width: 0, height: 0 });
    assert.equal(zero.secondary, null);
    assert.equal(zero.hingeSplit, false);

    // Compact container below 600pt threshold stays single-pane
    const compact = flatGeometry(flatSystem(599, 599), {});
    assert.equal(compact.secondary, null);
    assert.deepEqual(arrangementLayout(compact), {
      axis: null,
      secondaryVisible: false,
      isOverlapping: false,
      hingeSplit: false,
    });

    // Horizontal split at >= 600pt (LTR leading vs trailing)
    const wide = flatSystem(800, 500);
    const ltrLeading = flatGeometry(wide, { primaryEdge: 'leading' }, false);
    assert.deepEqual(ltrLeading.primary, { x: 0, y: 0, width: 400, height: 500 });
    assert.deepEqual(ltrLeading.secondary, { x: 400, y: 0, width: 400, height: 500 });
    assert.deepEqual(arrangementLayout(ltrLeading), {
      axis: 'horizontal',
      secondaryVisible: true,
      isOverlapping: false,
      hingeSplit: false,
    });

    const ltrTrailing = flatGeometry(wide, { primaryEdge: 'trailing' }, false);
    assert.deepEqual(ltrTrailing.primary, { x: 400, y: 0, width: 400, height: 500 });
    assert.deepEqual(ltrTrailing.secondary, { x: 0, y: 0, width: 400, height: 500 });

    // RTL flips leading/trailing on horizontal axis
    const rtlLeading = flatGeometry(wide, { primaryEdge: 'leading' }, true);
    assert.deepEqual(rtlLeading.primary, { x: 400, y: 0, width: 400, height: 500 });
    assert.deepEqual(rtlLeading.secondary, { x: 0, y: 0, width: 400, height: 500 });

    const rtlTrailing = flatGeometry(wide, { primaryEdge: 'trailing' }, true);
    assert.deepEqual(rtlTrailing.primary, { x: 0, y: 0, width: 400, height: 500 });
    assert.deepEqual(rtlTrailing.secondary, { x: 400, y: 0, width: 400, height: 500 });

    // Explicit vertical axis on wide screen stays single-pane when height < 600
    assert.equal(flatGeometry(wide, { axes: 'vertical' }).secondary, null);

    // Tall screen splits vertically and respects top/bottom primaryEdge
    const tall = flatSystem(480, 900);
    const topPrimary = flatGeometry(tall, { primaryEdge: 'top' });
    assert.deepEqual(topPrimary.primary, { x: 0, y: 0, width: 480, height: 450 });
    assert.deepEqual(topPrimary.secondary, { x: 0, y: 450, width: 480, height: 450 });
    assert.deepEqual(arrangementLayout(topPrimary), {
      axis: 'vertical',
      secondaryVisible: true,
      isOverlapping: false,
      hingeSplit: false,
    });

    const bottomPrimary = flatGeometry(tall, { primaryEdge: 'bottom' });
    assert.deepEqual(bottomPrimary.primary, { x: 0, y: 450, width: 480, height: 450 });
    assert.deepEqual(bottomPrimary.secondary, { x: 0, y: 0, width: 480, height: 450 });

    // Overlay keeps both panes visible at any size without aliasing the rect object
    const overlay = flatGeometry(flatSystem(320, 480), { arrangement: 'overlay' });
    assert.deepEqual(overlay.primary, { x: 0, y: 0, width: 320, height: 480 });
    assert.deepEqual(overlay.secondary, { x: 0, y: 0, width: 320, height: 480 });
    assert.notEqual(overlay.primary, overlay.secondary);
    assert.deepEqual(arrangementLayout(overlay), {
      axis: null,
      secondaryVisible: true,
      isOverlapping: true,
      hingeSplit: false,
    });
  });

  test('arrangementLayout classifies 0x0 overlays as overlapping and gates hingeSplit on disjoint split', () => {
    // Regression: 0x0 overlay must NOT satisfy a.x + a.width <= b.x as a horizontal split.
    const zeroOverlay = flatGeometry(flatSystem(0, 0), { arrangement: 'overlay' });
    assert.deepEqual(arrangementLayout(zeroOverlay), {
      axis: null,
      secondaryVisible: true,
      isOverlapping: true,
      hingeSplit: false,
    });

    // hingeSplit is true when disjoint panes are separated by a fold gap (horizontal or vertical).
    const hFoldSplit = {
      system: flatSystem(840, 600),
      primary: { x: 0, y: 0, width: 408, height: 600 },
      secondary: { x: 432, y: 0, width: 408, height: 600 },
      hingeSplit: true,
    };
    assert.deepEqual(arrangementLayout(hFoldSplit), {
      axis: 'horizontal',
      secondaryVisible: true,
      isOverlapping: false,
      hingeSplit: true,
    });

    const vFoldSplit = {
      system: flatSystem(600, 840),
      primary: { x: 0, y: 0, width: 600, height: 408 },
      secondary: { x: 0, y: 432, width: 600, height: 408 },
      hingeSplit: true,
    };
    assert.deepEqual(arrangementLayout(vFoldSplit), {
      axis: 'vertical',
      secondaryVisible: true,
      isOverlapping: false,
      hingeSplit: true,
    });

    // Overlapping panes with hingeSplit flag cannot report hingeSplit: true.
    assert.equal(
      arrangementLayout({
        system: flatSystem(800, 600),
        primary: { x: 0, y: 0, width: 800, height: 600 },
        secondary: { x: 100, y: 0, width: 700, height: 600 },
        hingeSplit: true,
      }).hingeSplit,
      false,
    );
  });

  test('paneStyle handles frame-0 100% fill, split pixel frames, and hidden slots', () => {
    const preLayout = flatSystem(0, 0);
    assert.deepEqual(paneStyle({ x: 0, y: 0, width: 0, height: 0 }, true, preLayout), {
      position: 'absolute',
      overflow: 'hidden',
      left: 0,
      top: 0,
      width: '100%',
      height: '100%',
      display: 'flex',
      zIndex: 1,
      opacity: 1,
      pointerEvents: 'auto',
    });

    const container = flatSystem(840, 500);
    assert.equal(paneStyle({ x: 0, y: 0, width: 840, height: 500 }, false, container).width, '100%');
    assert.equal(paneStyle({ x: 0, y: 0, width: 840, height: 500 }, false, container).zIndex, 0);

    const splitPane = paneStyle({ x: 420, y: 0, width: 420, height: 500 }, false, container);
    assert.equal(splitPane.left, 420);
    assert.equal(splitPane.width, 420);
    assert.equal(splitPane.height, 500);

    const hiddenPane = paneStyle(null, false, container);
    assert.equal(hiddenPane.opacity, 0);
    assert.equal(hiddenPane.pointerEvents, 'none');
    assert.equal(hiddenPane.display, 'flex');
    assert.equal(hiddenPane.width, 0);
  });

  test('decodeGeometry round-trips valid snapshots and fails closed on invalid input', () => {
    const geom = flatGeometry(flatSystem(800, 600), {});
    assert.deepEqual(decodeGeometry({ snapshot: JSON.stringify(geom) }), geom);

    assert.throws(() => decodeGeometry({ snapshot: 'not-json' }), SyntaxError);
    assert.throws(() => decodeGeometry({ snapshot: '{}' }), TypeError);
    assert.throws(() => decodeGeometry({ snapshot: 'null' }), TypeError);
  });
});
