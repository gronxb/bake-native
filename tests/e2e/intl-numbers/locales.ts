// Questions about every locale. Each function runs in Chromium and in Node, so it uses nothing from outside itself.

/** The locales with language data of their own. A browser also names locales it has no data for: `az` in Chromium. */
export function localesWithData(_: null): string[] {
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const codes = letters.flatMap((a) => letters.flatMap((b) => [a + b, ...letters.map((c) => a + b + c)]));
  const regions = letters.flatMap((a) => letters.map((b) => (a + b).toUpperCase()));
  const has = (tag: string) => new Intl.NumberFormat(tag).resolvedOptions().locale === tag;
  // Without data, a month has no name.
  const named = (tag: string) => new Intl.DateTimeFormat(tag, { month: 'long' }).format(0) !== 'M01';
  return Intl.NumberFormat.supportedLocalesOf(codes)
    .filter((l) => !l.includes('-') && has(l) && named(l))
    .flatMap((l) => [l, ...regions.map((r) => `${l}-${r}`).filter(has)]);
}

/** Locale, currency, symbol and parts of -12345.678 where the text has the currency's symbol and its name. */
export function doubledCurrencies(locales: string[]): string[][] {
  return locales.flatMap((locale) =>
    ['USD', 'EUR', 'GBP', 'JPY', 'KRW', 'CHF', 'TRY'].flatMap((currency) => {
      const parts = (currencyDisplay: 'name' | 'symbol') =>
        new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          currencyDisplay,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).formatToParts(-12345.678);
      const symbol = parts('symbol').find((p) => p.type === 'currency')!.value;
      const name = parts('name');
      const own = name.filter((p) => p.type === 'currency').map((p) => p.value);
      // pt-CV has both in one part: "US$ dólares". A name can also begin with its symbol: "CFA Fraŋ".
      const full = new Intl.DisplayNames(locale, { type: 'currency' }).of(currency)!;
      const both = own[0].startsWith(symbol) && /^\s/.test(own[0].slice(symbol.length)) && !full.startsWith(symbol);
      if (own.length < 2 && !both) return [];
      return [[locale, currency, symbol, name.map((p) => `${p.type}:${p.value}`).join('|')]];
    }),
  );
}

/** `1234567.891` as money with two decimals, in Latin digits and without the currency, and the locale and currency. */
export function moneyNumbers(locales: string[]): [string, string][] {
  return locales.flatMap((locale) =>
    ['USD', 'EUR', 'KRW', 'CHF', 'TRY'].map((currency): [string, string] => {
      const options = { style: 'currency', currency, minimumFractionDigits: 2 } as const;
      const digits = [...'123456789'];
      const number = new Intl.NumberFormat(locale, options)
        .formatToParts(1234567.891)
        .filter((p) => /^(integer|group|decimal|fraction)$/.test(p.type))
        .map((p) => p.value.replace(/\p{Nd}/gu, () => digits.shift()!))
        .join('');
      return [number, `${locale}/${currency}`];
    }),
  );
}
