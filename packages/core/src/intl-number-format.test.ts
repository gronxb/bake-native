// Intl.NumberFormat on an engine without the compact notation and `formatToParts` (intl-number-format.js).
import { expect, test } from 'vitest';
import { installIntlNumberFormatPolyfill } from './intl-number-format.js';

/** The `Intl` of an engine that ignores `notation` and has no `formatToParts`. */
function poorIntl() {
  class NumberFormat {
    #real: Intl.NumberFormat;
    constructor(locales?: string, { notation: _, compactDisplay: __, ...options }: any = {}) {
      this.#real = new Intl.NumberFormat(locales, options);
    }
    format(value: number) {
      return this.#real.format(value);
    }
    resolvedOptions() {
      return this.#real.resolvedOptions();
    }
  }
  return { Intl: { NumberFormat } } as any;
}

test('an engine that has both keeps its own constructor', () => {
  const g = { Intl: { NumberFormat: Intl.NumberFormat } };
  installIntlNumberFormatPolyfill(g);
  // V8 writes the yen sign of `ja-JP` in full width, so nothing is missing.
  expect(g.Intl.NumberFormat).toBe(Intl.NumberFormat);
  expect(() => installIntlNumberFormatPolyfill({})).not.toThrow();
});

test('the compact notation and the parts are those of V8', () => {
  const g = poorIntl();
  installIntlNumberFormatPolyfill(g);
  for (const value of [0, 999, 1234, 12_345, 1_234_567, -2_500_000_000]) {
    const options = { notation: 'compact' } as const;
    expect(new g.Intl.NumberFormat('en-US', options).format(value)).toBe(
      new Intl.NumberFormat('en-US', options).format(value),
    );
  }
  for (const [value, options] of [
    [-1234.5, { style: 'currency', currency: 'USD' }],
    [0.256, { style: 'percent' }],
    [1_234_567, undefined],
  ] as const) {
    expect(new g.Intl.NumberFormat('en-US', options).formatToParts(value)).toEqual(
      new Intl.NumberFormat('en-US', options).formatToParts(value),
    );
  }
});

for (const locale of ['en-US', 'ko-KR', 'zh-CN', 'zh-Hant-TW', 'sr-RS']) {
  for (const compactDisplay of ['short', 'long'] as const) {
    test(`${locale} ${compactDisplay} compact scales and parts agree with ICU`, () => {
      const g = poorIntl();
      installIntlNumberFormatPolyfill(g);
      const options = { notation: 'compact', compactDisplay } as const;
      const actual = new g.Intl.NumberFormat(locale, options);
      const expected = new Intl.NumberFormat(locale, options);
      for (const value of [999, 1000, 9999, 10000, 12345678, 1234567890, -12345678, -1234567890]) {
        const parts = actual.formatToParts(value);
        expect(parts.map((part: Intl.NumberFormatPart) => part.value).join('')).toBe(actual.format(value));
        expect.soft(actual.format(value), String(value)).toBe(expected.format(value));
        expect.soft(parts, String(value)).toEqual(expected.formatToParts(value));
      }
    });
  }
}

test('compact affixes follow rounded scale boundaries and Serbian plural forms', () => {
  const g = poorIntl();
  installIntlNumberFormatPolyfill(g);
  for (const [locale, values] of [
    ['ko-KR', [9_949, 9_950, 99_995_000]],
    ['zh-TW', [9_999, 10_000, 100_000_000, 1e12]],
    ['sr-RS', [1e9, 2e9, 5e9, 11e9, 21e9, 1.1e9, 1.3e9, 1.5e9]],
  ] as const) {
    const options = { notation: 'compact', compactDisplay: 'long' } as const;
    const actual = new g.Intl.NumberFormat(locale, options);
    const expected = new Intl.NumberFormat(locale, options);
    for (const value of values) expect(actual.formatToParts(value)).toEqual(expected.formatToParts(value));
  }
});
