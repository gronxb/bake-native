import { describe, expect, it } from 'vitest';
import { toCssPropName } from './extra-css.js';
import {
  FAMILY_BORDER,
  FAMILY_BORDER_RADIUS,
  FAMILY_INLINE_LOGICAL,
  FAMILY_INSET,
  FAMILY_MARGIN,
  FAMILY_PADDING,
  FAMILY_SCROLL_MARGIN,
  FAMILY_SCROLL_PADDING,
  FAMILY_SIZE,
  formatDelegatedCssValue,
  isDelegatedByLogicalMask,
  isLogicalStyleKey,
  logicalFamilyMask,
  serializeDelegatedStyleDecl,
} from './logical-props.js';

describe('logical-props', () => {
  it('recognizes every bake-css logical property and ignores physical properties', () => {
    for (const k of [
      'paddingInline',
      'paddingInlineStart',
      'paddingInlineEnd',
      'paddingBlock',
      'paddingBlockStart',
      'paddingBlockEnd',
      'WebkitPaddingStart',
      'webkitPaddingEnd',
      'marginInline',
      'marginInlineStart',
      'marginInlineEnd',
      'marginBlock',
      'marginBlockStart',
      'marginBlockEnd',
      'WebkitMarginBefore',
      'webkitMarginStart',
      'insetInline',
      'insetInlineStart',
      'insetInlineEnd',
      'insetBlock',
      'insetBlockStart',
      'insetBlockEnd',
      'inlineSize',
      'blockSize',
      'minInlineSize',
      'maxInlineSize',
      'minBlockSize',
      'maxBlockSize',
      'borderInline',
      'borderInlineStart',
      'borderInlineEnd',
      'borderInlineWidth',
      'borderInlineStyle',
      'borderInlineColor',
      'borderInlineStartWidth',
      'borderInlineStartStyle',
      'borderInlineStartColor',
      'borderBlock',
      'borderBlockStart',
      'borderBlockEnd',
      'borderBlockStartWidth',
      'borderStartStartRadius',
      'borderStartEndRadius',
      'borderEndStartRadius',
      'borderEndEndRadius',
      'scrollMarginInline',
      'scrollMarginBlockStart',
      'scrollPaddingInlineEnd',
      'scrollPaddingBlock',
    ]) {
      expect(isLogicalStyleKey(k), k).toBe(true);
    }

    for (const k of ['padding', 'paddingLeft', 'marginTop', 'inset', 'width', 'borderRadius', 'direction']) {
      expect(isLogicalStyleKey(k), k).toBe(false);
    }
  });

  it('computes family bitmasks and delegates only conflicting families and direction', () => {
    expect(logicalFamilyMask({ paddingLeft: 8, width: 100 })).toBe(0);
    expect(logicalFamilyMask({ paddingInline: undefined, marginBlock: null, insetInlineStart: '' })).toBe(0);
    expect(logicalFamilyMask({ paddingInline: '   ', marginBlock: '\t\n' })).toBe(0);
    expect(formatDelegatedCssValue('paddingInline', '   ')).toBeNull();
    expect(formatDelegatedCssValue('paddingInline', '  8px 24px  ')).toBe('8px 24px');

    const padInlineMask = logicalFamilyMask({ paddingInlineStart: 16 });
    expect(padInlineMask).toBe(FAMILY_PADDING | FAMILY_INLINE_LOGICAL);
    expect(isDelegatedByLogicalMask('paddingInlineStart', padInlineMask)).toBe(true);
    expect(isDelegatedByLogicalMask('paddingLeft', padInlineMask)).toBe(true);
    expect(isDelegatedByLogicalMask('padding', padInlineMask)).toBe(true);
    expect(isDelegatedByLogicalMask('paddingHorizontal', padInlineMask)).toBe(true);
    expect(isDelegatedByLogicalMask('direction', padInlineMask)).toBe(true);
    expect(isDelegatedByLogicalMask('marginLeft', padInlineMask)).toBe(false);
    expect(isDelegatedByLogicalMask('width', padInlineMask)).toBe(false);

    // Block-only logical properties do not depend on direction in horizontal-tb.
    const padBlockMask = logicalFamilyMask({ paddingBlock: 8 });
    expect(padBlockMask).toBe(FAMILY_PADDING);
    expect(isDelegatedByLogicalMask('paddingTop', padBlockMask)).toBe(true);
    expect(isDelegatedByLogicalMask('direction', padBlockMask)).toBe(false);

    expect(logicalFamilyMask({ marginBlock: 4 })).toBe(FAMILY_MARGIN);
    expect(logicalFamilyMask({ insetInline: 0 })).toBe(FAMILY_INSET | FAMILY_INLINE_LOGICAL);
    expect(logicalFamilyMask({ inlineSize: 200 })).toBe(FAMILY_SIZE);
    expect(logicalFamilyMask({ borderInlineStart: '2px solid red' })).toBe(FAMILY_BORDER | FAMILY_INLINE_LOGICAL);
    expect(logicalFamilyMask({ borderStartStartRadius: 8 })).toBe(FAMILY_BORDER_RADIUS | FAMILY_INLINE_LOGICAL);
    expect(logicalFamilyMask({ scrollMarginBlock: 10 })).toBe(FAMILY_SCROLL_MARGIN);
    expect(logicalFamilyMask({ scrollPaddingInline: 12 })).toBe(FAMILY_SCROLL_PADDING | FAMILY_INLINE_LOGICAL);
  });

  it('formats numeric px, zero, strings, RN shorthands, and rejects invalid non-finite/keyword numbers', () => {
    expect(formatDelegatedCssValue('paddingInline', 16)).toBe('16px');
    expect(formatDelegatedCssValue('paddingInline', 0)).toBe('0');
    expect(formatDelegatedCssValue('marginBlock', -8)).toBe('-8px');
    expect(formatDelegatedCssValue('paddingInline', '8px 24px')).toBe('8px 24px');
    expect(formatDelegatedCssValue('paddingInline', Number.NaN)).toBeNull();
    expect(formatDelegatedCssValue('paddingInline', Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatDelegatedCssValue('paddingInline', true)).toBeNull();
    expect(formatDelegatedCssValue('borderInlineStartStyle', 12)).toBeNull();
    expect(formatDelegatedCssValue('borderInlineStartColor', 12)).toBeNull();
    expect(formatDelegatedCssValue('borderColor', 0xff2563eb)).toBe('rgb(37,99,235)');
    expect(formatDelegatedCssValue('borderInlineStart', 0)).toBe('0');
    expect(formatDelegatedCssValue('borderInlineStart', 4)).toBeNull();
    expect(formatDelegatedCssValue('direction', 1)).toBe('rtl');
    expect(formatDelegatedCssValue('direction', 0)).toBe('ltr');

    expect(serializeDelegatedStyleDecl('paddingHorizontal', 12, toCssPropName)).toBe(
      'padding-left:12px;padding-right:12px;',
    );
    expect(serializeDelegatedStyleDecl('marginVertical', 'auto', toCssPropName)).toBe(
      'margin-top:auto;margin-bottom:auto;',
    );
    expect(serializeDelegatedStyleDecl('WebkitPaddingStart', 10, toCssPropName)).toBe('-webkit-padding-start:10px;');
  });
});
