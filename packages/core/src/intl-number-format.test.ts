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
