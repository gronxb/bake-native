import { describe, expect, it } from 'vitest';
import { encodeExtraInlineCss, parseCssInlineString } from './style-keys.js';
import { hasExtraInlineCssProp, toCssPropName } from './extra-css.js';

describe('extra-css', () => {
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
      expect(() => encodeExtraInlineCss({ '--bad': 'oklch(0.7 0.1 180)' })).toThrow(TypeError);
    } finally {
      (globalThis as Record<string, unknown>).__bakeStrictHost = prevStrict;
    }
  });
});
