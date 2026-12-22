import { describe, expect, it } from 'vitest';
import { UNIT_AUTO, UNIT_POINT } from './schema.js';
import { COLOR_KEYS, encodeColorEntry, isCurrentColor, parseColor, tryParseColor } from './style-color.js';

describe('style-color', () => {
  it('detects CSS Color 4 currentColor case-insensitively and rejects invalid tokens', () => {
    expect(isCurrentColor('currentColor')).toBe(true);
    expect(isCurrentColor('currentcolor')).toBe(true);
    expect(isCurrentColor('CURRENTCOLOR')).toBe(true);
    expect(isCurrentColor('  CurrentColor  ')).toBe(true);

    expect(isCurrentColor('currentColor !important')).toBe(false);
    expect(isCurrentColor('currentColor2')).toBe(false);
    expect(isCurrentColor('current-color')).toBe(false);
    expect(isCurrentColor('transparent')).toBe(false);
    expect(isCurrentColor('')).toBe(false);
    expect(isCurrentColor(null)).toBe(false);
    expect(isCurrentColor(0)).toBe(false);
  });

  it('encodes currentColor as UNIT_AUTO, concrete colors as UNIT_POINT, and rejects invalid inputs', () => {
    expect(encodeColorEntry('currentColor', UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0, unit: UNIT_AUTO });
    expect(encodeColorEntry('CURRENTCOLOR', UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0, unit: UNIT_AUTO });
    expect(encodeColorEntry(' currentcolor ', UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0, unit: UNIT_AUTO });

    expect(encodeColorEntry('#e11d48', UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0xffe11d48, unit: UNIT_POINT });
    expect(encodeColorEntry('transparent', UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0x00000000, unit: UNIT_POINT });
    expect(encodeColorEntry('rgb(16 185 129 / 50%)', UNIT_POINT, UNIT_AUTO)).toEqual({
      value: 0x8010b981,
      unit: UNIT_POINT,
    });
    expect(encodeColorEntry(0xff2563eb, UNIT_POINT, UNIT_AUTO)).toEqual({ value: 0xff2563eb, unit: UNIT_POINT });

    expect(encodeColorEntry('not-a-color', UNIT_POINT, UNIT_AUTO)).toBeNull();
    expect(encodeColorEntry('var(--accent)', UNIT_POINT, UNIT_AUTO)).toBeNull();
    expect(encodeColorEntry('currentColor !important', UNIT_POINT, UNIT_AUTO)).toBeNull();
    expect(encodeColorEntry(undefined, UNIT_POINT, UNIT_AUTO)).toBeNull();
  });

  it('keeps tryParseColor returning null for currentColor while parsing concrete colors', () => {
    expect(tryParseColor('currentColor')).toBeNull();
    expect(tryParseColor('#ff0000')).toBe(0xffff0000);
    expect(parseColor('#00ff00')).toBe(0xff00ff00);
    expect(parseColor('bogus')).toBe(0);
  });

  it('parses all 20 named colors accepted by style.js, including maroon, fuchsia, lime, olive, and aqua', () => {
    const expected: Record<string, number> = {
      transparent: 0x00000000,
      black: 0xff000000,
      silver: 0xffc0c0c0,
      gray: 0xff808080,
      grey: 0xff808080,
      white: 0xffffffff,
      maroon: 0xff800000,
      red: 0xffff0000,
      purple: 0xff800080,
      fuchsia: 0xffff00ff,
      green: 0xff008000,
      lime: 0xff00ff00,
      olive: 0xff808000,
      yellow: 0xffffff00,
      navy: 0xff000080,
      blue: 0xff0000ff,
      teal: 0xff008080,
      aqua: 0xff00ffff,
      orange: 0xffffa500,
      pink: 0xffffc0cb,
    };
    for (const [name, argb] of Object.entries(expected)) {
      expect(tryParseColor(name), name).toBe(argb);
      expect(tryParseColor(name.toUpperCase()), name.toUpperCase()).toBe(argb);
      expect(encodeColorEntry(name, UNIT_POINT, UNIT_AUTO), name).toEqual({ value: argb, unit: UNIT_POINT });
    }
  });

  it('tracks all inline color style keys', () => {
    for (const key of [
      'backgroundColor',
      'borderColor',
      'borderTopColor',
      'borderRightColor',
      'borderBottomColor',
      'borderLeftColor',
      'outlineColor',
      'shadowColor',
      'color',
      'lineColor',
    ]) {
      expect(COLOR_KEYS.has(key)).toBe(true);
    }
  });
});
