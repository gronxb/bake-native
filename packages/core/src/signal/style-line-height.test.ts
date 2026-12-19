import { describe, expect, it } from 'vitest';
import { UNIT_AUTO, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT, UNIT_REM, UNIT_VH, UNIT_VW } from './schema.js';
import { encodeLineHeightEntry } from './style-line-height.js';

const UNITS = {
  unitPoint: UNIT_POINT,
  unitPercent: UNIT_PERCENT,
  unitAuto: UNIT_AUTO,
  unitFr: UNIT_FR,
  unitVw: UNIT_VW,
  unitVh: UNIT_VH,
  unitEm: UNIT_EM,
  unitRem: UNIT_REM,
};

describe('style-line-height', () => {
  it('encodes unitless numbers and numeric strings as UNIT_FR multipliers', () => {
    expect(encodeLineHeightEntry(1.5, UNITS)).toEqual({ value: 1.5, unit: UNIT_FR });
    expect(encodeLineHeightEntry(0, UNITS)).toEqual({ value: 0, unit: UNIT_FR });
    expect(encodeLineHeightEntry(-0, UNITS)).toEqual({ value: 0, unit: UNIT_FR });
    expect(encodeLineHeightEntry('1.5', UNITS)).toEqual({ value: 1.5, unit: UNIT_FR });
    expect(encodeLineHeightEntry(' 1.25 ', UNITS)).toEqual({ value: 1.25, unit: UNIT_FR });
    expect(encodeLineHeightEntry('.8', UNITS)).toEqual({ value: 0.8, unit: UNIT_FR });
    expect(encodeLineHeightEntry('0', UNITS)).toEqual({ value: 0, unit: UNIT_FR });
  });

  it('encodes normal as UNIT_AUTO and explicit CSS lengths/percentages with their units', () => {
    expect(encodeLineHeightEntry('normal', UNITS)).toEqual({ value: 0, unit: UNIT_AUTO });
    expect(encodeLineHeightEntry(' NORMAL ', UNITS)).toEqual({ value: 0, unit: UNIT_AUTO });
    expect(encodeLineHeightEntry('24px', UNITS)).toEqual({ value: 24, unit: UNIT_POINT });
    expect(encodeLineHeightEntry('150%', UNITS)).toEqual({ value: 150, unit: UNIT_PERCENT });
    expect(encodeLineHeightEntry('1.5em', UNITS)).toEqual({ value: 1.5, unit: UNIT_EM });
    expect(encodeLineHeightEntry('1.5rem', UNITS)).toEqual({ value: 1.5, unit: UNIT_REM });
    expect(encodeLineHeightEntry('2vw', UNITS)).toEqual({ value: 2, unit: UNIT_VW });
    expect(encodeLineHeightEntry('3dvh', UNITS)).toEqual({ value: 3, unit: UNIT_VH });
  });

  it('rejects negative values, invalid units/keywords, CSS functions, and !important', () => {
    for (const bad of [
      -1,
      -0.01,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '',
      '   ',
      '-1.5',
      '-24px',
      '-150%',
      '-1em',
      'auto',
      '12pt',
      'big',
      'var(--lh)',
      'calc(1.25 / 0.875)',
      '1.5 !important',
      '24px !important',
      null,
      undefined,
    ]) {
      expect(encodeLineHeightEntry(bad, UNITS), `expected ${String(bad)} to return null`).toBeNull();
    }
  });
});
