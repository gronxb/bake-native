// Writes the table that BakeNumberFormatTest.kt checks on each Android version: what Chromium shows for every
// number option, alone and in pairs. Run after changing options.ts or pairs.ts:
//   node tests/e2e/intl-numbers/write.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { doubledCurrencies, localesWithData, moneyNumbers } from './locales.ts';
import { type Options, TOPICS, UNITS, unitOptions } from './options.ts';
import { covering, pairOptions } from './pairs.ts';
import { skeleton } from './skeleton.ts';

const LOCALES = ['ko-KR', 'en-US', 'de-DE', 'ar-EG'];
const VALUES = [1234567.891, -12.5, 0, -0.0004];
const OUT = new URL('../../../native/android/bakenative/src/test/resources/intl-numbers/', import.meta.url);

type Row = { name: string; locale: string; options: Options; value: number };
const rows: Row[] = LOCALES.flatMap((locale) => [
  ...Object.entries(TOPICS).flatMap(([topic, list]) =>
    list.map(([id, value, options = {}]) => ({ name: `${topic} ${id}`, locale, options, value })),
  ),
  ...UNITS.flat().map((unit) => ({ name: `unit ${unit}`, locale, options: unitOptions(unit), value: 5 })),
  ...covering().flatMap((row) =>
    VALUES.map((value) => ({ name: row.join('+'), locale, options: pairOptions(row), value })),
  ),
]);

// Names of currencies in locales whose money has separators or a pattern of its own.
for (const [locale, currency] of [
  ['tr-TR', 'TRY'],
  ['de-AT', 'EUR'],
  ['nl', 'EUR'],
  ['de-CH', 'CHF'],
])
  rows.push({
    name: `currency name ${currency}`,
    locale,
    options: { style: 'currency', currency, currencyDisplay: 'name', minimumFractionDigits: 2 } as Options,
    value: -12345.678,
  });

const text = (value: number) => (Object.is(value, -0) ? '-0.0' : String(value));
/** Spaces other than U+0020 and direction marks are spelled out. */
const visible = (s: string) =>
  s.replace(/[^\S ]|[\u061c\u200b-\u200f\u2060-\u2064]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const browser = await chromium.launch();
const page = await browser.newPage();
const shown: string[] = await page.evaluate(
  (list) =>
    list.map(({ locale, options, value }) =>
      new Intl.NumberFormat(locale, options)
        .formatToParts(Number(value))
        .map((p) => `${p.type}:${p.value}`)
        .join('|'),
    ),
  rows.map((r) => ({ ...r, value: text(r.value) })),
);
const lines = rows.map((r, i) => [r.locale, r.name, text(r.value), skeleton(r.options), visible(shown[i])].join('\t'));

// A locale that Chromium has no data for is asked in ICU 78.3, which this Node has.
if (process.versions.icu !== '78.3')
  throw new Error(`Run this with a Node that has ICU 78.3, not ${process.versions.icu}`);
const inChromium = await page.evaluate(localesWithData, null);
const known = new Set(inChromium);
const onlyInIcu = localesWithData(null).filter((l) => !known.has(l));
// A newer Chromium can gain or lose the data of a locale. Then its rows compare with another source, which a person decides.
const MONEY = new URL('money.tsv', OUT);
if (existsSync(MONEY)) {
  const now = new Map([
    ...inChromium.map((l) => [l, 'Chromium'] as const),
    ...onlyInIcu.map((l) => [l, 'ICU 78.3'] as const),
  ]);
  const moved = new Set<string>();
  for (const line of readFileSync(MONEY, 'utf8').split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const [from, , ids] = line.split('\t');
    for (const id of ids.split(' ')) {
      const locale = id.split('/')[0];
      if (now.get(locale) !== from) moved.add(`${locale}: ${from} -> ${now.get(locale) ?? 'no data'}`);
    }
  }
  if (moved.size > 0)
    throw new Error(
      `The source of these locales changed. Check them, then delete money.tsv and run again:\n${[...moved].join('\n')}`,
    );
}
const source = (rows: string[][], from: string) => rows.map((row) => [from, ...row.map(visible)].join('\t'));

writeFileSync(
  new URL('chromium.tsv', OUT),
  `# Chromium ${browser.version()}. Written by tests/e2e/intl-numbers/write.ts.\n${lines.join('\n')}\n`,
);

// The numbers of days that Chromium writes as one word, such as "two days" in Arabic, in every language it has.
const days: { options: Options; value: number }[] = (['auto', 'always', 'exceptZero', 'never'] as const).flatMap(
  (signDisplay) =>
    (['standard', 'compact', 'scientific', 'engineering'] as const).flatMap((notation) =>
      (['short', 'long'] as const).slice(0, notation === 'compact' ? 2 : 1).flatMap((compactDisplay) =>
        [0, 1, 2, -2, -0.254, 12345.678, -9876543.21, 99999.6, 2e6].map((value) => ({
          options: {
            style: 'unit',
            unit: 'day',
            unitDisplay: 'long',
            notation,
            compactDisplay,
            signDisplay,
          } as Options,
          value,
        })),
      ),
    ),
);
const words = await page.evaluate(
  ({ languages, days }) =>
    languages.flatMap((language) =>
      days.flatMap(({ options, value }, day) => {
        const parts = new Intl.NumberFormat(language, options).formatToParts(value);
        return parts.some((p) => p.type === 'integer')
          ? []
          : [{ language, day, word: parts.map((p) => p.value).join('') }];
      }),
    ),
  { languages: inChromium.filter((l) => !l.includes('-')), days },
);
writeFileSync(
  new URL('number-words.tsv', OUT),
  `# Chromium ${browser.version()}. Written by tests/e2e/intl-numbers/write.ts.\n${words
    .map(({ language, day, word }) =>
      [language, skeleton(days[day].options), days[day].value.toFixed(3), visible(word)].join('\t'),
    )
    .join('\n')}\n`,
);

// A currency with a pattern of its own in the locale: Chromium writes the symbol and the name, and may put the name
// inside the digits ("TRY 12,345.6 Turkish Lira8"). ECMA-402 asks for the name, so we show the name once.
const doubled = [
  ...source(await page.evaluate(doubledCurrencies, inChromium), 'Chromium'),
  ...source(doubledCurrencies(onlyInIcu), 'ICU 78.3'),
];
writeFileSync(
  new URL('currency-names.tsv', OUT),
  `# Chromium ${browser.version()}, and ICU 78.3 for a locale that Chromium has no data for. Written by tests/e2e/intl-numbers/write.ts.
# Source, locale, currency, its symbol, -12345.678 with its name.
# Both are wrong here on every API level: they write the currency twice, because the locale has a pattern of its own for
# the currency. It is a known fault of ICU: ICU-23503, ICU-23514 and ICU-23618. BakeNative writes the name once. The digits,
# separators, sign and name are the same.
${doubled.join('\n')}\n`,
);

// The number of an amount in every locale: each form of an amount has its separators.
const byNumber = (list: [string, string][]) =>
  [...Map.groupBy(list, ([number]) => number)].map(([number, ids]) => [number, ids.map(([, id]) => id).join(' ')]);
const money = await page.evaluate(moneyNumbers, inChromium);
writeFileSync(
  MONEY,
  `# Chromium ${browser.version()}, and ICU 78.3 for a locale that Chromium has no data for. Written by tests/e2e/intl-numbers/write.ts.
# Source, 1234567.891 as money without the currency and in Latin digits, locale/currency.
${[...source(byNumber(money), 'Chromium'), ...source(byNumber(moneyNumbers(onlyInIcu)), 'ICU 78.3')].join('\n')}\n`,
);
console.log(`${inChromium.length} locales with data in Chromium, ${onlyInIcu.length} more in ICU 78.3`);
console.log(`${doubled.length} currency names written twice`);
console.log(`${words.length} numbers written as a word`);
console.log(`${lines.length} rows, Chromium ${browser.version()}`);
await browser.close();
