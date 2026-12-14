import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { mixColors, parseColor, serializeColor } from '../src/css/color.ts';

describe('css/color', () => {
  test('parses named, hex, rgb, hsl, oklch, oklab, lab, and lch colors', () => {
    assert.deepEqual(parseColor('transparent'), [0, 0, 0, 0]);
    assert.deepEqual(parseColor('white'), [1, 1, 1, 1]);
    assert.deepEqual(parseColor('#0f0'), [0, 1, 0, 1]);
    assert.deepEqual(parseColor('#ff000080')?.slice(0, 3), [1, 0, 0]);
    assert.ok(Math.abs(parseColor('#ff000080')![3] - 128 / 255) < 1e-6);

    assert.equal(serializeColor(parseColor('rgb(10, 20, 30)')!), 'rgb(10, 20, 30)');
    assert.equal(serializeColor(parseColor('rgba(10, 20, 30, 0.5)')!), 'rgba(10, 20, 30, 0.5)');
    assert.equal(serializeColor(parseColor('rgb(100% 0% 50% / 50%)')!), 'rgba(255, 0, 128, 0.5)');
    assert.equal(serializeColor(parseColor('hsl(120deg 100% 50%)')!), 'rgb(0, 255, 0)');
    assert.equal(serializeColor(parseColor('hsl(0.5turn 100 50 / 0.25)')!), 'rgba(0, 255, 255, 0.25)');

    const oklchWhite = parseColor('oklch(1 0 0)');
    assert.ok(oklchWhite);
    assert.equal(serializeColor(oklchWhite), 'rgb(255, 255, 255)');

    const oklabBlack = parseColor('oklab(0 0 0)');
    assert.ok(oklabBlack);
    assert.equal(serializeColor(oklabBlack), 'rgb(0, 0, 0)');

    const labWhite = parseColor('lab(100 0 0)');
    assert.ok(labWhite);
    assert.equal(serializeColor(labWhite), 'rgb(255, 255, 255)');

    const lchRed = parseColor('lch(50% 60 30deg / 80%)');
    assert.ok(lchRed);
    assert.ok(Math.abs(lchRed[3] - 0.8) < 1e-6);

    assert.equal(parseColor('currentcolor'), null);
    assert.equal(parseColor('var(--accent)'), null);
    assert.equal(parseColor('unknown(1 2 3)'), null);
    assert.equal(parseColor('#12345'), null);
  });

  test('mixes colors across srgb, oklab, oklch, lab, and lch with weights and alpha', () => {
    const black = parseColor('#000')!;
    const white = parseColor('#fff')!;
    const srgbHalf = mixColors('srgb', black, null, white, null);
    assert.equal(serializeColor(srgbHalf!), 'rgb(128, 128, 128)');

    const weighted = mixColors('srgb', parseColor('#ff0000')!, 25, parseColor('#0000ff')!, null);
    assert.equal(serializeColor(weighted!), 'rgb(64, 0, 191)');

    const scaled = mixColors('srgb', white, 20, black, 30);
    assert.ok(scaled);
    assert.ok(Math.abs(scaled[3] - 0.5) < 1e-6);

    const oklchMix = mixColors('oklch', parseColor('oklch(0.7 0.2 350)')!, 50, parseColor('oklch(0.7 0.2 10)')!, 50);
    assert.ok(oklchMix);

    const achromaticMix = mixColors('oklch', white, 50, parseColor('#ff0000')!, 50);
    assert.ok(achromaticMix);

    const transparentMix = mixColors('oklab', [1, 0, 0, 1], 50, [0, 0, 0, 0], 50);
    assert.ok(transparentMix);
    assert.equal(serializeColor(transparentMix), 'rgba(255, 0, 0, 0.5)');

    assert.equal(mixColors('unknown-space', black, 50, white, 50), null);
    assert.equal(mixColors('srgb', black, 0, white, 0), null);
  });

  test('clamps out-of-gamut values when serializing', () => {
    assert.equal(serializeColor([-0.2, 1.5, 0.5, 1.2]), 'rgb(0, 255, 128)');
    assert.equal(serializeColor([0, 0, 0, 0.3333]), 'rgba(0, 0, 0, 0.333)');
  });
});
