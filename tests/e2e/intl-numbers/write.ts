// Writes the table that BakeNumberFormatTest.kt checks on each Android version: what Chromium shows for every
// number option, alone and in pairs. Run after changing options.ts or pairs.ts:
//   node tests/e2e/intl-numbers/write.ts
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { type Options, TOPICS, UNITS, unitOptions } from './options.ts';
import { covering, pairOptions } from './pairs.ts';
import { skeleton } from './skeleton.ts';

const LOCALES = ['ko-KR', 'en-US', 'de-DE', 'ar-EG'];
const VALUES = [1234567.891, -12.5, 0, -0.0004];
const OUT = new URL('../../../native/android/bakenative/src/test/resources/intl-numbers/chromium.tsv', import.meta.url);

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
writeFileSync(
  OUT,
  `# Chromium ${browser.version()}. Written by tests/e2e/intl-numbers/write.ts.\n${lines.join('\n')}\n`,
);
console.log(`${lines.length} rows, Chromium ${browser.version()}`);
await browser.close();
