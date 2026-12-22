import { afterEach, describe, expect, it, vi } from 'vitest';
import { float32Decimal, float32Length, hostViewport } from './host-metrics.js';
import { Dimensions, PixelRatio } from './platform.js';

describe('host metrics', () => {
  it('reports a float32 scale as its shortest decimal', () => {
    expect(float32Decimal(Math.fround(2.625))).toBe(2.625);
    expect(float32Decimal(Math.fround(1.33125))).toBe(1.33125);
    expect(float32Decimal(Math.fround(0.1))).toBe(0.1);
  });

  it('leaves a value that is not a float32 alone', () => {
    expect(float32Decimal(411.42857142857144)).toBe(411.42857142857144);
    expect(float32Decimal(Number.NaN)).toBeNaN();
  });

  it('reports a whole number of device pixels as pixels / scale', () => {
    // A Pixel 8 at 2.625x: 1080 x 2274 device pixels.
    expect(float32Length(Math.fround(1080 / 2.625), Math.fround(2.625))).toBe(1080 / 2.625);
    expect(float32Length(Math.fround(2274 / 2.625), Math.fround(2.625))).toBe(2274 / 2.625);
    expect(float32Length(Math.fround(1080 / 2.625), Math.fround(2.625))).not.toBe(Math.fround(1080 / 2.625));
  });

  it('keeps whole and fractional points that are exact', () => {
    expect(float32Length(402, 3)).toBe(402);
    expect(float32Length(874, 3)).toBe(874);
    expect(float32Length(Math.fround(390.5), 2)).toBe(390.5);
  });

  it('cleans the whole viewport', () => {
    const vp = { width: Math.fround(1080 / 2.625), height: Math.fround(2274 / 2.625), scale: Math.fround(2.625) };
    expect(hostViewport(vp)).toEqual({ width: 1080 / 2.625, height: 2274 / 2.625, scale: 2.625 });
  });
});

describe('Dimensions on a native host', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reports the Android window size without float32 noise', () => {
    vi.stubGlobal('__bnViewport', {
      width: Math.fround(1080 / 2.625),
      height: Math.fround(2274 / 2.625),
      scale: Math.fround(2.625),
    });
    expect(Dimensions.get('window')).toEqual({ width: 1080 / 2.625, height: 2274 / 2.625, scale: 2.625, fontScale: 1 });
    expect(PixelRatio.get()).toBe(2.625);
    expect(PixelRatio.getFontScale()).toBe(1);
    expect(PixelRatio.getPixelSizeForLayoutSize(Dimensions.get('window').width)).toBe(1080);
  });

  it('reports host fontScale without float32 noise through Dimensions and PixelRatio', () => {
    vi.stubGlobal('__bnViewport', {
      width: 390,
      height: 844,
      scale: 3,
      fontScale: Math.fround(1.3),
    });
    expect(Dimensions.get('window')).toEqual({ width: 390, height: 844, scale: 3, fontScale: 1.3 });
    expect(PixelRatio.getFontScale()).toBe(1.3);
  });

  it('reports real screen metrics separately without float32 noise when __bnScreenMetrics is set', () => {
    vi.stubGlobal('__bnViewport', {
      width: 300,
      height: 200,
      scale: Math.fround(2.625),
      fontScale: 1,
    });
    vi.stubGlobal('__bnScreenMetrics', {
      width: Math.fround(1080 / 2.625),
      height: Math.fround(2400 / 2.625),
      scale: Math.fround(2.625),
    });
    expect(Dimensions.get('window')).toEqual({ width: 300, height: 200, scale: 2.625, fontScale: 1 });
    expect(Dimensions.get('screen')).toEqual({
      width: 1080 / 2.625,
      height: 2400 / 2.625,
      scale: 2.625,
      fontScale: 1,
    });
  });
});
