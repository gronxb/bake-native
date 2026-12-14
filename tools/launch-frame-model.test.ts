import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  PRODUCT_PRESETS,
  STAGE_PROGRESS,
  clampProgress,
  formatLaunchUrl,
  nextProductIndex,
  resolveLaunchFrameState,
  resolveSlotValues,
  stageForProgress,
} from '../docs/src/components/launch-frame-model.ts';

test('stageForProgress maps normalized cycle progress to ordered launch phases', () => {
  assert.equal(stageForProgress(-0.5), 'launch');
  assert.equal(stageForProgress(0.02), 'launch');
  assert.equal(stageForProgress(0.12), 'fill');
  assert.equal(stageForProgress(STAGE_PROGRESS.frame0), 'frame0');
  assert.equal(stageForProgress(0.7), 'adopt');
  assert.equal(stageForProgress(STAGE_PROGRESS.hydrated), 'hydrated');
  assert.equal(stageForProgress(2), 'hydrated');
  assert.equal(clampProgress(Number.NaN), 0);
});

test('Frame 0 without query renders all skeleton while with query renders dynamic image and text before JS', () => {
  const frame0 = resolveLaunchFrameState(STAGE_PROGRESS.frame0, 0);

  assert.equal(frame0.beforeJs, true);
  assert.equal(frame0.stage, 'frame0');
  assert.equal(frame0.product.id, PRODUCT_PRESETS[0]!.id);

  // Without query params: all skeleton on Frame 0
  assert.equal(frame0.withoutQuery.showImage, false);
  assert.equal(frame0.withoutQuery.showTitleAndPrice, false);
  assert.equal(frame0.withoutQuery.showDetails, false);
  assert.equal(frame0.withoutQuery.interactive, false);

  // With query params: dynamic product image, title, and price render on Frame 0 before JS
  assert.equal(frame0.withQuery.showImage, true);
  assert.equal(frame0.withQuery.showTitleAndPrice, true);
  assert.equal(frame0.withQuery.showDetails, false);
  assert.equal(frame0.withQuery.interactive, false);
  assert.equal(frame0.withQuery.filledFromQuery, true);
});

test('after JS fetch both phones show complete content and interactive controls', () => {
  const hydrated = resolveLaunchFrameState(STAGE_PROGRESS.hydrated, 1);

  assert.equal(hydrated.beforeJs, false);
  assert.equal(hydrated.stage, 'hydrated');
  assert.equal(hydrated.product.title, 'Studio Pods');

  for (const phone of [hydrated.withoutQuery, hydrated.withQuery]) {
    assert.equal(phone.showImage, true);
    assert.equal(phone.showTitleAndPrice, true);
    assert.equal(phone.showDetails, true);
    assert.equal(phone.interactive, true);
  }
});

test('resolveSlotValues, formatLaunchUrl, and nextProductIndex handle presets and wrap-around cleanly', () => {
  const runner = PRODUCT_PRESETS[0]!;
  assert.deepEqual(resolveSlotValues(runner, false), {
    mode: 'skeleton',
    img: null,
    title: null,
    price: null,
  });
  assert.deepEqual(resolveSlotValues(runner, true), {
    mode: 'filled',
    img: 'https://cdn.shop.dev/runner.webp',
    title: 'Air Runner',
    price: '$149',
  });
  assert.equal(formatLaunchUrl(runner, false), '/product/42');
  assert.equal(
    formatLaunchUrl(runner, true),
    '/product/42?img=https://cdn.shop.dev/runner.webp&title=Air+Runner&price=$149',
  );
  assert.equal(nextProductIndex(0), 1);
  assert.equal(nextProductIndex(PRODUCT_PRESETS.length - 1), 0);
  assert.equal(resolveLaunchFrameState(STAGE_PROGRESS.frame0, -1).productIndex, PRODUCT_PRESETS.length - 1);
});
