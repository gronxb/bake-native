import { encodeWithMockHost as encodeExtraInlineCss } from '../../test/inline-css-host.ts';
import { describe, expect, it } from 'vitest';
import { transform } from '../transform.js';
import { STYLE_KEY, UNIT_DEG, UNIT_POINT, encodePropsStyles } from './style-keys.js';
import { parseScaleNum } from './style-transform.js';

function toRecord(style: Record<string, unknown>) {
  return Object.fromEntries(encodePropsStyles({ style }));
}

describe('parseScaleNum', () => {
  it('parses finite numbers and percentages and rejects empty or non-finite inputs', () => {
    expect(parseScaleNum(2)).toBe(2);
    expect(parseScaleNum('1.5')).toBe(1.5);
    expect(parseScaleNum('100%')).toBe(1);
    expect(parseScaleNum('50%')).toBe(0.5);
    expect(parseScaleNum(' 25% ')).toBe(0.25);
    expect(parseScaleNum('')).toBeNull();
    expect(parseScaleNum('   ')).toBeNull();
    expect(parseScaleNum('%')).toBeNull();
    expect(parseScaleNum('bogus')).toBeNull();
    expect(parseScaleNum('Infinity')).toBeNull();
    expect(parseScaleNum(Number.NaN)).toBeNull();
    expect(parseScaleNum(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('encodePropsStyles transform fixed-CB support', () => {
  it('encodes translateZ(0), scaleZ(1), translate3d(0,0,0), and scale3d(1,1,1) with non-empty transform keys', () => {
    expect(toRecord({ transform: 'translateZ(0)' })).toEqual({
      [STYLE_KEY.translateX]: { value: 0, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scaleZ(1)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 1, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'translate3d(0, 0, 0)' })).toEqual({
      [STYLE_KEY.translateX]: { value: 0, unit: UNIT_POINT },
      [STYLE_KEY.translateY]: { value: 0, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scale3d(1, 1, 1)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 1, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 1, unit: UNIT_POINT },
    });
  });

  it('supports percentage scale values across scale, scaleX, scaleY, scaleZ, and scale3d', () => {
    expect(toRecord({ transform: 'scale(50%)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 0.5, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 0.5, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scale(50%, 150%)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 0.5, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 1.5, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scaleX(200%)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 2, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scaleY(25%)' })).toEqual({
      [STYLE_KEY.scaleY]: { value: 0.25, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scaleZ(100%)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 1, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scale3d(100%, 50%, 100%)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 1, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 0.5, unit: UNIT_POINT },
    });
  });

  it('accepts transform: "none" as valid identity and rejects empty, invalid, or unsupported functions consistently with bake-css', () => {
    expect(toRecord({ transform: 'none' })).toEqual({});
    for (const invalid of [
      'scale()',
      'scale(1, )',
      'scale(1, 2, 3)',
      'scale3d()',
      'scale3d(1, 1)',
      'scale3d(1, 1, bogus)',
      'scale3d(1, 1, )',
      'scaleZ()',
      'scaleZ(Infinity)',
      'translate3d(0)',
      'translate3d(10px, 20px)',
      'translate3d(0, 0, bogus)',
      'translate3d(0, 0, auto)',
      'translateZ()',
      'translateZ(bogus)',
      'translateZ(auto)',
      'perspective(500px)',
    ]) {
      expect(() => encodePropsStyles({ style: { transform: invalid } }, { checked: true }), invalid).toThrow(
        /transform/,
      );
      expect(
        Object.fromEntries(encodePropsStyles({ style: { transform: invalid } }, { checked: false })),
        invalid,
      ).toEqual({});
    }
  });

  it('preserves existing 2D translateX/scaleX when combined with translateZ/scaleZ', () => {
    expect(toRecord({ transform: 'translateX(12px) translateZ(0)' })).toEqual({
      [STYLE_KEY.translateX]: { value: 12, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'scaleX(2) scaleZ(3)' })).toEqual({
      [STYLE_KEY.scaleX]: { value: 2, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: 'translate3d(10px, 20px, 0)' })).toEqual({
      [STYLE_KEY.translateX]: { value: 10, unit: UNIT_POINT },
      [STYLE_KEY.translateY]: { value: 20, unit: UNIT_POINT },
    });
  });

  it('encodes RN transform array forms including translateZ, scaleZ, rotateZ, and percentage scales', () => {
    expect(toRecord({ transform: [{ translateZ: 0 }] })).toEqual({
      [STYLE_KEY.translateX]: { value: 0, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: [{ translateX: 10 }, { translateZ: 5 }] })).toEqual({
      [STYLE_KEY.translateX]: { value: 10, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: [{ scaleZ: 1 }] })).toEqual({
      [STYLE_KEY.scaleX]: { value: 1, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: [{ scaleX: 2 }, { scaleZ: 3 }] })).toEqual({
      [STYLE_KEY.scaleX]: { value: 2, unit: UNIT_POINT },
    });
    expect(toRecord({ transform: [{ rotateZ: '45deg' }] })).toEqual({
      [STYLE_KEY.rotate]: { value: 45, unit: UNIT_DEG },
    });
    expect(toRecord({ transform: [{ scale: '50%' }] })).toEqual({
      [STYLE_KEY.scaleX]: { value: 0.5, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 0.5, unit: UNIT_POINT },
    });
    expect(() =>
      encodePropsStyles(
        { style: { transform: [{ scale: '' }, { translateZ: 'bogus' }, { scaleZ: 'NaN' }] } },
        { checked: true },
      ),
    ).toThrow(/transform/);
    expect(
      Object.fromEntries(
        encodePropsStyles(
          { style: { transform: [{ scale: '' }, { translateZ: 'bogus' }, { scaleZ: 'NaN' }] } },
          { checked: false },
        ),
      ),
    ).toEqual({});
  });

  it('encodes Transform builder instances directly into STYLE_KEY entries', () => {
    expect(toRecord({ transform: transform().translate(10, 20) })).toEqual({
      [STYLE_KEY.translateX]: { value: 10, unit: UNIT_POINT },
      [STYLE_KEY.translateY]: { value: 20, unit: UNIT_POINT },
    });
    expect(encodeExtraInlineCss({ transform: transform().translate(10, 20) })).toBe('');
    expect(toRecord({ transform: transform().translate(10, -4).rotate(45).scale(1.5, 2) })).toEqual({
      [STYLE_KEY.translateX]: { value: 10, unit: UNIT_POINT },
      [STYLE_KEY.translateY]: { value: -4, unit: UNIT_POINT },
      [STYLE_KEY.rotate]: { value: 45, unit: UNIT_DEG },
      [STYLE_KEY.scaleX]: { value: 1.5, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 2, unit: UNIT_POINT },
    });
    expect(encodeExtraInlineCss({ transform: transform().translate(10, -4).rotate(45).scale(1.5, 2) })).toBe('');
    expect(toRecord({ transform: transform() })).toEqual({});
    expect(encodeExtraInlineCss({ transform: transform() })).toBe('');
  });

  it('delegates repeated or reordered Transform builder lists to ordered CSS text instead of overwriting STYLE_KEY slots', () => {
    const repeated = transform().translate(10, 0).rotate(45).translate(10, 0);
    expect(toRecord({ transform: repeated })).toEqual({});
    expect(encodeExtraInlineCss({ transform: repeated })).toBe(
      'transform:translate(10px, 0px) rotate(45deg) translate(10px, 0px);',
    );

    const scaleThenTranslate = transform().scale(2).translate(10, 0);
    expect(toRecord({ transform: scaleThenTranslate })).toEqual({});
    expect(encodeExtraInlineCss({ transform: scaleThenTranslate })).toBe('transform:scale(2) translate(10px, 0px);');

    const translateThenScale = transform().translate(10, 0).scale(2);
    expect(toRecord({ transform: translateThenScale })).toEqual({
      [STYLE_KEY.translateX]: { value: 10, unit: UNIT_POINT },
      [STYLE_KEY.translateY]: { value: 0, unit: UNIT_POINT },
      [STYLE_KEY.scaleX]: { value: 2, unit: UNIT_POINT },
      [STYLE_KEY.scaleY]: { value: 2, unit: UNIT_POINT },
    });
    expect(encodeExtraInlineCss({ transform: translateThenScale })).toBe('');
  });

  it('delegates repeated or reordered RN transform arrays to ordered CSS text instead of overwriting STYLE_KEY slots', () => {
    const repeated = [{ translateX: 10 }, { rotate: '45deg' }, { translateX: 10 }];
    expect(toRecord({ transform: repeated })).toEqual({});
    expect(encodeExtraInlineCss({ transform: repeated })).toBe(
      'transform:translateX(10px) rotate(45deg) translateX(10px);',
    );

    const scaleThenTranslate = [{ scale: 2 }, { translateX: 10 }];
    expect(toRecord({ transform: scaleThenTranslate })).toEqual({});
    expect(encodeExtraInlineCss({ transform: scaleThenTranslate })).toBe('transform:scale(2) translateX(10px);');

    const skewBoth = [{ skewX: '15deg' }, { skewY: '20deg' }];
    expect(toRecord({ transform: skewBoth })).toEqual({});
    expect(encodeExtraInlineCss({ transform: skewBoth })).toBe('transform:skewX(15deg) skewY(20deg);');
  });

  it('delegates repeated or reordered CSS transform strings to ordered CSS text', () => {
    const repeated = 'translate(10px, 0) rotate(45deg) translate(10px, 0)';
    expect(toRecord({ transform: repeated })).toEqual({});
    expect(encodeExtraInlineCss({ transform: repeated })).toBe(
      'transform:translate(10px, 0px) rotate(45deg) translate(10px, 0px);',
    );

    const scaleThenTranslate = 'scale(2) translate(10px, 0)';
    expect(toRecord({ transform: scaleThenTranslate })).toEqual({});
    expect(encodeExtraInlineCss({ transform: scaleThenTranslate })).toBe('transform:scale(2) translate(10px, 0px);');
  });
});
