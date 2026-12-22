import { encodeWithMockHost as encodeExtraInlineCss } from '../../test/inline-css-host.ts';
import { describe, expect, it, vi } from 'vitest';
import { parseCssInlineString as parseCssInlineValidation } from '../css-var-validation.js';
import { getStyleOverlay, setStyleOverlay } from '../direct-style.js';
import { createStyleEngine } from '../style.js';
import { encodePropsStyles, parseCssInlineString, STYLE_KEY } from './style-keys.js';
import { STYLE_KEY_NAMES } from './schema.js';
import { hasExtraInlineCssProp, styleKey, toCssPropName } from './extra-css.js';
import { parseCssStyleObject } from './svg.js';

describe('extra-css', () => {
  const dimensions = [
    ['padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    ['margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
    ['inset', 'top', 'right', 'bottom', 'left'],
    ['borderWidth', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'],
    [
      'borderRadius',
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomRightRadius',
      'borderBottomLeftRadius',
    ],
    ['gap', 'rowGap', 'columnGap'],
    ['paddingHorizontal', 'paddingLeft', 'paddingRight'],
    ['paddingVertical', 'paddingTop', 'paddingBottom'],
    ['marginHorizontal', 'marginLeft', 'marginRight'],
    ['marginVertical', 'marginTop', 'marginBottom'],
  ];
  const sides = ['Top', 'Right', 'Bottom', 'Left'];
  it.each([
    ...dimensions.flatMap(([shorthand, ...keys]) =>
      keys.flatMap((key) =>
        ['env(safe-area-inset-top)', 'var(--value)'].map((initial) => ({ shorthand, key, initial, all: 16, val: 4 })),
      ),
    ),
    ...sides.map((side) => ({
      shorthand: 'borderColor',
      key: `border${side}Color`,
      initial: 'var(--value)',
      all: 'blue',
      val: 'red',
    })),
    ...sides.map((side) => ({
      shorthand: 'borderStyle',
      key: `border${side}Style`,
      initial: 'var(--value)',
      all: 'solid',
      val: 'dashed',
    })),
  ])('keeps $shorthand when an unchecked overlay replaces $key: $initial', ({ shorthand, key, initial, all, val }) => {
    const base = Object.freeze({ [key]: initial, [shorthand]: all });
    const flat = { [shorthand]: all, [key]: val };
    const overlay = { ...flat };
    setStyleOverlay(overlay, { base, key, val });
    expect(encodePropsStyles({ style: overlay }, { checked: false })).toEqual(
      encodePropsStyles({ style: flat }, { checked: false }),
    );
    expect(encodeExtraInlineCss(overlay)).toBe(encodeExtraInlineCss(flat));
  });

  it('preserves vendor-prefixed webkit properties in both PascalCase and camelCase', () => {
    expect(toCssPropName('WebkitLineClamp')).toBe('-webkit-line-clamp');
    expect(toCssPropName('webkitLineClamp')).toBe('-webkit-line-clamp');
    expect(toCssPropName('WebkitBoxOrient')).toBe('-webkit-box-orient');
    expect(toCssPropName('webkitBoxOrient')).toBe('-webkit-box-orient');
    expect(toCssPropName('fontFamily')).toBe('font-family');
    expect(toCssPropName('--custom-gap')).toBe('--custom-gap');
  });

  it('encodes React inline -webkit-line-clamp idioms into extra CSS declarations', () => {
    expect(
      encodeExtraInlineCss({
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
        width: 200,
      }),
    ).toBe('display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;');

    expect(
      encodeExtraInlineCss({
        display: '-webkit-inline-box',
        webkitLineClamp: 3,
        webkitBoxOrient: 'vertical',
      }),
    ).toBe('display:-webkit-inline-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;');

    const parsed = parseCssInlineString('display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;');
    expect(encodeExtraInlineCss(parsed)).toBe('display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;');
  });

  it('recognizes -webkit-box display values without matching standard display keywords', () => {
    expect(hasExtraInlineCssProp('display', '-webkit-box')).toBe(true);
    expect(hasExtraInlineCssProp('display', '-webkit-inline-box')).toBe(true);
    expect(hasExtraInlineCssProp('display', 'flex')).toBe(false);
    expect(hasExtraInlineCssProp('display', 'block')).toBe(false);
    expect(hasExtraInlineCssProp('WebkitLineClamp', 2)).toBe(true);
    expect(hasExtraInlineCssProp('WebkitBoxOrient', 'vertical')).toBe(true);
  });

  it('validates inline CSS custom property values via checkRuntimeCssVar', () => {
    expect(encodeExtraInlineCss({ '--good': '12px' })).toBe('--good:12px;');
    const prevStrict = (globalThis as Record<string, unknown>).__bakeStrictHost;
    try {
      (globalThis as Record<string, unknown>).__bakeStrictHost = true;
      expect(() => encodeExtraInlineCss({ '--bad': 'color(rec2020 1 0 0)' })).toThrow(TypeError);
    } finally {
      (globalThis as Record<string, unknown>).__bakeStrictHost = prevStrict;
    }
  });

  it('normalizes and serializes standard and webkit-prefixed mask properties', () => {
    expect(toCssPropName('maskImage')).toBe('mask-image');
    expect(toCssPropName('WebkitMaskImage')).toBe('-webkit-mask-image');
    expect(toCssPropName('webkitMaskImage')).toBe('-webkit-mask-image');
    expect(toCssPropName('WebkitMaskSize')).toBe('-webkit-mask-size');
    expect(toCssPropName('webkitMaskRepeat')).toBe('-webkit-mask-repeat');
    expect(toCssPropName('WebkitMask')).toBe('-webkit-mask');
    expect(styleKey('-webkit-mask-image')).toBe('WebkitMaskImage');
    expect(styleKey('mask-image')).toBe('maskImage');
    expect(hasExtraInlineCssProp('maskImage', 'none')).toBe(true);
    expect(hasExtraInlineCssProp('webkitMaskImage', 'none')).toBe(true);
    expect(hasExtraInlineCssProp('mask', 'none')).toBe(true);

    const icon = 'url("data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%3E%3C/svg%3E")';
    expect(
      encodeExtraInlineCss({
        width: 24,
        height: 24,
        backgroundColor: '#2563eb',
        maskImage: icon,
        WebkitMaskImage: icon,
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
        maskPosition: 'center',
        maskRepeat: 'no-repeat',
        maskMode: 'alpha',
      }),
    ).toBe(
      `mask-image:${icon};-webkit-mask-image:${icon};mask-size:contain;-webkit-mask-size:contain;mask-position:center;mask-repeat:no-repeat;mask-mode:alpha;`,
    );

    expect(
      encodeExtraInlineCss({
        webkitMaskImage: 'none',
        webkitMaskPosition: 'center',
        mask: 'url("icon.svg") center / contain no-repeat',
      }),
    ).toBe('-webkit-mask-image:none;-webkit-mask-position:center;mask:url("icon.svg") center / contain no-repeat;');
  });

  it('parseCssInlineString preserves semicolons inside base64 and utf8 data URIs', () => {
    const css =
      'width: 24px; mask-image: url("data:image/svg+xml;base64,PHN2Zy8+"); -webkit-mask-image: url(\'data:image/svg+xml;utf8,<svg/>\'); background-image: url(data:image/svg+xml;base64,QUJD); content: "a\\";b"; background-color: #2563eb;';
    const expected = {
      width: '24px',
      maskImage: 'url("data:image/svg+xml;base64,PHN2Zy8+")',
      WebkitMaskImage: "url('data:image/svg+xml;utf8,<svg/>')",
      backgroundImage: 'url(data:image/svg+xml;base64,QUJD)',
      content: '"a\\";b"',
      backgroundColor: '#2563eb',
    };
    expect(parseCssInlineString(css)).toEqual(expected);
    expect(parseCssInlineValidation(css)).toEqual(expected);
  });

  it('encodes CSS logical properties with numeric px, 2-value shorthands, and exact logical-vs-physical order', () => {
    expect(hasExtraInlineCssProp('paddingInline', 16)).toBe(true);
    expect(hasExtraInlineCssProp('marginBlock', '4px 12px')).toBe(true);
    expect(hasExtraInlineCssProp('insetInlineStart', 0)).toBe(true);
    expect(hasExtraInlineCssProp('borderStartStartRadius', 10)).toBe(true);

    expect(
      encodeExtraInlineCss({
        paddingInline: 16,
        marginBlock: '4px 12px',
        insetInlineStart: 12,
        inlineSize: 200,
        borderInlineStart: '2px solid #2563eb',
        borderStartStartRadius: 10,
      }),
    ).toBe(
      'padding-inline:16px;margin-block:4px 12px;inset-inline-start:12px;inline-size:200px;border-inline-start:2px solid #2563eb;border-start-start-radius:10px;',
    );

    // Logical-vs-physical sibling order is preserved verbatim and omitted from direct numeric STYLE_KEY entries
    const physThenLog = { paddingLeft: 4, paddingInlineStart: 24, opacity: 0.8 };
    expect(encodeExtraInlineCss(physThenLog)).toBe('padding-left:4px;padding-inline-start:24px;');
    const physThenLogMap = encodePropsStyles({ style: physThenLog });
    expect(physThenLogMap.has(STYLE_KEY.paddingLeft)).toBe(false);
    expect(physThenLogMap.get(STYLE_KEY.opacity)?.value).toBe(0.8);

    const logThenPhys = { paddingInline: 16, paddingLeft: 4 };
    expect(encodeExtraInlineCss(logThenPhys)).toBe('padding-inline:16px;padding-left:4px;');
    expect(encodePropsStyles({ style: logThenPhys }).has(STYLE_KEY.paddingLeft)).toBe(false);

    // Direction on the same element is delegated alongside inline-logical properties
    const withDir = { direction: 'rtl', paddingInlineStart: 24 };
    expect(encodeExtraInlineCss(withDir)).toBe('direction:rtl;padding-inline-start:24px;');
    expect(encodePropsStyles({ style: withDir }).has(STYLE_KEY.direction)).toBe(false);

    // Style arrays preserve override order when repeating a physical key after a logical key
    const arr = [{ paddingLeft: 4 }, { paddingInlineStart: 24 }, { paddingLeft: 8 }];
    expect(encodeExtraInlineCss(arr)).toBe('padding-inline-start:24px;padding-left:8px;');
    expect(encodePropsStyles({ style: arr }).has(STYLE_KEY.paddingLeft)).toBe(false);

    // Frozen style overlays combining physical base + logical override delegate the whole family
    const base = Object.freeze({ paddingLeft: 4, width: 100 });
    const derived = Object.freeze({ ...base, paddingInlineStart: 24 });
    setStyleOverlay(derived, { base, key: 'paddingInlineStart', val: 24 });
    expect(encodeExtraInlineCss(derived)).toBe('padding-left:4px;padding-inline-start:24px;');
    const derivedMap = encodePropsStyles({ style: derived });
    expect(derivedMap.has(STYLE_KEY.paddingLeft)).toBe(false);
    expect(derivedMap.get(STYLE_KEY.width)?.value).toBe(100);

    // Frozen style overlay clearing a base logical property restores the physical sibling in STYLE_KEY
    const logicalBase = Object.freeze({ paddingLeft: 4, paddingInlineStart: 24, width: 100 });
    expect(encodePropsStyles({ style: logicalBase }).has(STYLE_KEY.paddingLeft)).toBe(false);
    const cleared = Object.freeze({ ...logicalBase, paddingInlineStart: undefined });
    setStyleOverlay(cleared, { base: logicalBase, key: 'paddingInlineStart', val: undefined });
    expect(encodeExtraInlineCss(cleared)).toBe('');
    const clearedMap = encodePropsStyles({ style: cleared });
    expect(clearedMap.get(STYLE_KEY.paddingLeft)?.value).toBe(4);
    expect(clearedMap.get(STYLE_KEY.width)?.value).toBe(100);

    // parseCssStyleObject preserves declaration order for repeated physical/logical keys with calc()/rgb()/comments
    const parsedComplex = parseCssStyleObject(
      'padding-left: 4px; /* mid */ padding-inline-start: calc(10px + 6px); padding-left: 8px; border-inline-start-color: rgb(1, 2, 3);',
    );
    expect(Object.keys(parsedComplex)).toEqual(['paddingInlineStart', 'paddingLeft', 'borderInlineStartColor']);
    expect(encodeExtraInlineCss(parsedComplex)).toBe(
      'padding-inline-start:calc(10px + 6px);padding-left:8px;border-inline-start-color:rgb(1, 2, 3);',
    );
  });

  it('encodes inline verticalAlign keywords, lengths, percentages, and numeric px offsets', () => {
    expect(hasExtraInlineCssProp('verticalAlign', 'middle')).toBe(true);
    expect(hasExtraInlineCssProp('verticalAlign', -2)).toBe(true);
    expect(encodeExtraInlineCss({ display: 'inline-block', verticalAlign: 'middle' })).toBe('vertical-align:middle;');
    expect(encodeExtraInlineCss({ verticalAlign: '-2px' })).toBe('vertical-align:-2px;');
    expect(encodeExtraInlineCss({ verticalAlign: '50%' })).toBe('vertical-align:50%;');
    expect(encodeExtraInlineCss({ verticalAlign: 4 })).toBe('vertical-align:4px;');
    expect(encodeExtraInlineCss({ verticalAlign: 0 })).toBe('vertical-align:0;');
    expect(encodeExtraInlineCss({ verticalAlign: Number.NaN })).toBe('');
    expect(encodeExtraInlineCss({ verticalAlign: Number.POSITIVE_INFINITY })).toBe('');
    expect(encodeExtraInlineCss({ verticalAlign: true })).toBe('');
    expect(encodeExtraInlineCss({ verticalAlign: {} })).toBe('');
    expect(encodeExtraInlineCss({ verticalAlign: '   ' })).toBe('');
    expect(encodeExtraInlineCss('vertical-align: middle; display: inline-block;')).toBe('vertical-align:middle;');
  });
});

// `style={[sheet, { key: value }]}` in a release build: the engine hands over the sheet's style with one
// replaced value, and it must encode like the same style written as one object.
describe('release overlay of one value', () => {
  const padding = ['paddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop'];
  it.each([
    { sheet: { padding: 16 }, patch: { transform: 'scale(2)' }, keys: [...padding, 'scaleX', 'scaleY'], css: '' },
    {
      sheet: { transform: [{ rotate: '45deg' }] },
      patch: { transform: 'scale(2)' },
      keys: ['scaleX', 'scaleY'],
      css: '',
    },
    { sheet: { width: 6 }, patch: { width: '5vmin' }, keys: [], css: 'width:5vmin;' },
    { sheet: { width: 6 }, patch: { width: Number.NaN }, keys: [], css: '' },
    { sheet: { opacity: 0.5 }, patch: { opacity: '  ' }, keys: [], css: '' },
    { sheet: { backgroundColor: 'red' }, patch: { backgroundColor: '' }, keys: [], css: '' },
  ])('$sheet then $patch', ({ sheet, patch, keys, css }) => {
    vi.stubGlobal('__BAKE_TARGET__', 'ios');
    try {
      const engine = createStyleEngine(false);
      const base = engine.StyleSheet.create({ base: sheet }).base;
      const style = engine.hostStyle(engine.styleKind('View'), [base, patch]) as object;
      expect(getStyleOverlay(style)).toBeDefined();
      const encoded = encodePropsStyles({ style }, { checked: false });
      expect([...encoded.keys()].map((id) => STYLE_KEY_NAMES[id]).sort()).toEqual(keys);
      expect(encodeExtraInlineCss(style)).toBe(css);
      expect(encoded).toEqual(encodePropsStyles({ style: { ...style } }, { checked: false }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// `{ ...base, [key]: value }` keeps the place of the key, so a shorthand after it still wins.
it.each([
  [{ paddingTop: 2, padding: 16 }, { paddingTop: 4 }],
  [{ marginBottom: 2, margin: 10 }, { marginBottom: 8 }],
  [{ left: 2, inset: 0 }, { left: 12 }],
  [{ backgroundColor: 'red', background: 'blue' }, { backgroundColor: 'green' }],
])('an overlay keeps the order of a base with a shorthand: %j then %j', (base, patch) => {
  const [[key, val]] = Object.entries(patch);
  const style = { ...base, ...patch };
  setStyleOverlay(style, { base: Object.freeze(base), key, val });
  const encode = (value: object) => encodePropsStyles({ style: value }, { checked: false });
  expect(encode(style)).toEqual(encode({ ...style }));
});
