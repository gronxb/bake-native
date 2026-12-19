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
