// Every Intl.NumberFormat option that Android's own formatter gets from us below API 37 (#667), one by one.
export type Options = Intl.NumberFormatOptions;
type Row = [id: string, value: number, options?: Options];

const usd = { style: 'currency', currency: 'USD' } as const;
const accounting = { ...usd, currencySign: 'accounting' } as const;
const percent = { style: 'percent' } as const;
const compact = { notation: 'compact' } as const;
const long = { notation: 'compact', compactDisplay: 'long' } as const;
const scientific = { notation: 'scientific' } as const;
const engineering = { notation: 'engineering' } as const;
const unit = (name: string, unitDisplay: 'short' | 'narrow' | 'long' = 'short') =>
  ({ style: 'unit', unit: name, unitDisplay }) as const;

export const TOPICS: Record<string, Row[]> = {
  sign: [
    ['always', 5, { signDisplay: 'always' }],
    ['always-negative', -5, { signDisplay: 'always' }],
    ['always-zero', 0, { signDisplay: 'always' }],
    ['never-negative', -5, { signDisplay: 'never' }],
    ['except-zero', 5, { signDisplay: 'exceptZero' }],
    ['except-zero-negative', -5, { signDisplay: 'exceptZero' }],
    ['except-zero-zero', 0, { signDisplay: 'exceptZero' }],
    ['except-zero-rounded', -0.4, { signDisplay: 'exceptZero', maximumFractionDigits: 0 }],
    ['auto-negative-zero', -0],
    ['auto-rounded-to-zero', -0.4, { maximumFractionDigits: 0 }],
  ],
  'sign-styles': [
    ['percent-always', 0.1, { ...percent, signDisplay: 'always' }],
    ['percent-never', -0.1, { ...percent, signDisplay: 'never' }],
    ['percent-except-zero', 0, { ...percent, signDisplay: 'exceptZero' }],
    ['currency-always', 5, { ...usd, signDisplay: 'always' }],
    ['currency-never', -5, { ...usd, signDisplay: 'never' }],
    ['currency-except-zero', 0, { ...usd, signDisplay: 'exceptZero' }],
    ['code-always', 5, { ...usd, currencyDisplay: 'code', signDisplay: 'always' }],
    ['name-always', 5, { ...usd, currencyDisplay: 'name', signDisplay: 'always' }],
    ['unit-always', 5, { ...unit('kilometer'), signDisplay: 'always' }],
    ['unit-never', -5, { ...unit('kilometer'), signDisplay: 'never' }],
    ['compact-always', 12345678, { ...compact, signDisplay: 'always' }],
    ['scientific-always', 12345678, { ...scientific, signDisplay: 'always' }],
  ],
  currency: [
    ['symbol', -1234.5, usd],
    ['narrow', 1234.5, { ...usd, currencyDisplay: 'narrowSymbol' }],
    ['narrow-negative', -1234.5, { ...usd, currencyDisplay: 'narrowSymbol' }],
    ['narrow-won', 1234.5, { style: 'currency', currency: 'KRW', currencyDisplay: 'narrowSymbol' }],
    ['narrow-canadian', 1234.5, { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol' }],
    ['code', -1234.5, { ...usd, currencyDisplay: 'code' }],
    ['name', 1234.5, { ...usd, currencyDisplay: 'name' }],
    ['name-one', 1, { ...usd, currencyDisplay: 'name', maximumFractionDigits: 0 }],
    ['three-digits', 1234.5678, { style: 'currency', currency: 'KWD' }],
    ['no-digits', 1234.5, { ...usd, maximumFractionDigits: 0 }],
    ['no-grouping', 1234.5, { ...usd, useGrouping: false }],
  ],
  accounting: [
    ['positive', 5, accounting],
    ['negative', -5, accounting],
    ['always', 5, { ...accounting, signDisplay: 'always' }],
    ['always-negative', -5, { ...accounting, signDisplay: 'always' }],
    ['except-zero-negative', -5, { ...accounting, signDisplay: 'exceptZero' }],
    ['except-zero-zero', 0, { ...accounting, signDisplay: 'exceptZero' }],
    ['never-negative', -5, { ...accounting, signDisplay: 'never' }],
    ['narrow-negative', -5, { ...accounting, currencyDisplay: 'narrowSymbol' }],
    ['code-negative', -5, { ...accounting, currencyDisplay: 'code' }],
    ['name-negative', -5, { ...accounting, currencyDisplay: 'name' }],
    ['compact-negative', -12345678, { ...accounting, ...compact }],
  ],
  compact: [
    ['short', 12345678, compact],
    ['long', 12345678, long],
    ['small', 1234, compact],
    ['below-thousand', 12.34, compact],
    ['rounds-up', 999999, compact],
    ['very-large', 1234e15, compact],
    ['fraction', 1234567, { ...compact, maximumFractionDigits: 1 }],
    ['fixed-fraction', 1200000, { ...compact, minimumFractionDigits: 2 }],
    ['significant', 1234567, { ...compact, maximumSignificantDigits: 3 }],
  ],
  'compact-styles': [
    ['currency', 12345678, { ...usd, ...compact }],
    ['currency-long', 12345678, { ...usd, ...long }],
    ['currency-negative', -12345678, { ...usd, ...compact }],
    ['currency-code', 12345678, { ...usd, ...compact, currencyDisplay: 'code' }],
    ['currency-name', 12345678, { ...usd, ...compact, currencyDisplay: 'name' }],
    ['currency-narrow', 12345678, { ...usd, ...compact, currencyDisplay: 'narrowSymbol' }],
    ['percent', 123.45, { ...percent, ...compact }],
    ['percent-small', 0.12, { ...percent, ...compact }],
    ['percent-long', 123.45, { ...percent, ...long }],
    ['unit', 12345678, { ...unit('kilometer'), ...compact }],
    ['unit-long', 12345678, { ...unit('kilometer', 'long'), ...long }],
  ],
  exponent: [
    ['scientific', 12345678, scientific],
    ['scientific-small', 0.00012, scientific],
    ['scientific-negative', -12345678, scientific],
    ['scientific-digits', 12345678, { ...scientific, maximumSignificantDigits: 2 }],
    ['scientific-percent', 123.45, { ...percent, ...scientific }],
    ['scientific-currency', 12345678, { ...usd, ...scientific }],
    ['scientific-unit', 12345678, { ...unit('kilometer'), ...scientific }],
    ['engineering', 12345678, engineering],
    ['engineering-small', 0.00012, engineering],
    ['engineering-percent', 123.45, { ...percent, ...engineering }],
    ['engineering-currency', 12345678, { ...usd, ...engineering }],
  ],
  digits: [
    ['percent', 0.1234, percent],
    ['percent-fraction', 0.1234, { ...percent, minimumFractionDigits: 1 }],
    ['integer-digits', 5, { minimumIntegerDigits: 3 }],
    ['integer-digits-grouped', 5, { minimumIntegerDigits: 5 }],
    ['significant-max', 123456, { maximumSignificantDigits: 3 }],
    ['significant-min', 1.5, { minimumSignificantDigits: 4 }],
    ['no-grouping', 1234567, { useGrouping: false }],
    ['half', 2.5, { maximumFractionDigits: 0 }],
    ['half-negative', -2.5, { maximumFractionDigits: 0 }],
    ['not-a-number', NaN],
    ['infinity-percent', -Infinity, percent],
    ['infinity-currency', Infinity, usd],
  ],
  units: [
    ['short', 50, unit('kilometer')],
    ['narrow', 50, unit('kilometer', 'narrow')],
    ['long', 50, unit('kilometer', 'long')],
    ['long-one', 1, unit('kilometer', 'long')],
    ['long-two', 2, unit('day', 'long')],
    ['long-two-negative', -2, unit('day', 'long')],
    ['long-two-always', 2, { ...unit('day', 'long'), signDisplay: 'always' }],
    ['long-two-scientific', 2, { ...unit('day', 'long'), ...scientific }],
    ['long-two-million', 2e6, { ...unit('day', 'long'), ...compact }],
    ['negative', -5, unit('celsius')],
    ['fraction', 1.25, unit('liter')],
    ['speed', 50, unit('kilometer-per-hour')],
    ['speed-long', 50, unit('kilometer-per-hour', 'long')],
    ['per', 5, unit('liter-per-kilometer')],
    ['per-digital', 5, unit('megabyte-per-second')],
    ['per-rare', 5, unit('gram-per-petabyte')],
    ['percent-long', 5, unit('percent', 'long')],
    ['long-infinity', Infinity, unit('kilometer', 'long')],
    ['long-not-a-number', NaN, unit('kilometer', 'long')],
  ],
};

// Each unit the standard allows. Several share a row: only a unit the phone does not know is in question.
export const UNITS = [
  'acre bit byte celsius centimeter day degree fahrenheit',
  'fluid-ounce foot gallon gigabit gigabyte gram hectare hour',
  'inch kilobit kilobyte kilogram kilometer liter megabit megabyte',
  'meter microsecond mile mile-scandinavian milliliter millimeter millisecond minute',
  'month nanosecond ounce percent petabyte pound second stone',
  'terabit terabyte week yard year',
].map((names) => names.split(' '));

/** A unit row in the table for each name in UNITS. */
export const unitOptions = (name: string): Options => unit(name);
