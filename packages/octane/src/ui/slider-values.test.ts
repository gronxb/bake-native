import assert from 'node:assert/strict';
import { test } from 'vitest';
import { sliderKeyValue, snap } from './slider-values.js';

test('snap keeps a value inside the range and on the nearest step from min', () => {
  assert.equal(snap(0.34, 0, 1, 0.1), 0.3);
  assert.equal(snap(0.36, 0, 1, 0.1), 0.4);
  assert.equal(snap(7, 5, 25, 5), 5);
  assert.equal(snap(8, 5, 25, 5), 10);
  assert.equal(snap(-3, 0, 1, 0.1), 0);
  assert.equal(snap(9, 0, 1, 0.1), 1);
  // Without a step every value in the range is one the slider can take.
  assert.equal(snap(0.123456, 0, 1, undefined), 0.123456);
  assert.equal(snap(2, 0, 1, 0), 1);
});

test('an arrow key moves a slider by one step and stops at the ends', () => {
  for (const key of ['ArrowRight', 'ArrowUp']) assert.equal(sliderKeyValue(key, 0.3, 0, 1, 0.1), 0.4);
  for (const key of ['ArrowLeft', 'ArrowDown']) assert.equal(sliderKeyValue(key, 0.3, 0, 1, 0.1), 0.2);
  assert.equal(sliderKeyValue('ArrowRight', 1, 0, 1, 0.1), 1);
  assert.equal(sliderKeyValue('ArrowLeft', 0, 0, 1, 0.1), 0);
  // Ten steps from 0 in 0.1 land on exactly 1, not 0.9999999999999999.
  let value = 0;
  for (let i = 0; i < 10; i += 1) value = sliderKeyValue('ArrowRight', value, 0, 1, 0.1)!;
  assert.equal(value, 1);
});

test('without a step an arrow moves a hundredth of the range', () => {
  assert.equal(sliderKeyValue('ArrowRight', 0.5, 0, 1, undefined), 0.51);
  assert.equal(sliderKeyValue('ArrowLeft', 50, 0, 200, undefined), 48);
});

test('PageUp and PageDown move a tenth of the range, or one step when that is more', () => {
  assert.equal(sliderKeyValue('PageUp', 20, 0, 100, 1), 30);
  assert.equal(sliderKeyValue('PageDown', 20, 0, 100, 1), 10);
  assert.equal(sliderKeyValue('PageUp', 0, 0, 100, 25), 25);
  assert.equal(sliderKeyValue('PageDown', 5, 0, 100, 1), 0);
});

test('Home and End go to the ends, and other keys move nothing', () => {
  assert.equal(sliderKeyValue('Home', 0.7, 0.2, 1, 0.1), 0.2);
  assert.equal(sliderKeyValue('End', 0.7, 0.2, 1, 0.1), 1);
  for (const key of ['a', 'Enter', ' ', 'Tab', 'Escape']) assert.equal(sliderKeyValue(key, 0.5, 0, 1, 0.1), undefined);
});
