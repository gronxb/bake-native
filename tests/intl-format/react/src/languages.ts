// The four Intl members every host has (NumberFormat, DateTimeFormat, Collator, getCanonicalLocales),
// in Korean, English and French. The screen shows one group at a time: "<language>-<numbers|dates>".
// Everything is formatted with explicit locales and time zones, so the device settings do not matter.
export type Case = [id: string, format: () => string];

const WINTER = new Date(Date.UTC(2026, 11, 5, 15, 4, 5, 678));
const SUMMER = new Date(Date.UTC(2026, 6, 5, 15, 4, 5, 678));

const LANGUAGES = {
  ko: { tag: 'ko-KR', currency: 'KRW', words: ['하늘', '가방', '바다', '나무', 'Zoo', 'apple'] },
  en: { tag: 'en-US', currency: 'USD', words: ['résumé', 'Zoo', 'resume', 'apple', 'Résumé', 'Apple'] },
  fr: { tag: 'fr-FR', currency: 'EUR', words: ['côté', 'cote', 'Zoé', 'coté', 'élan', 'côte'] },
};
type Language = keyof typeof LANGUAGES;

const parts = (ps: { type: string; value: string }[]) => ps.map((p) => `${p.type}:${p.value}`).join('|');

/** Spells out spaces other than U+0020 and invisible marks: accessibility text drops or merges them. */
export const visible = (text: string) =>
  text.replace(
    /[\u00a0\u061c\u2000-\u200f\u2028-\u202f\u2060-\u2069]/g,
    (c) => `<${c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}>`,
  );

function numbers({ tag, currency, words }: (typeof LANGUAGES)[Language]): Case[] {
  const number = (value: number, options?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(tag, options).format(value);
  return [
    ['plain', () => number(1234567.891)],
    ['negative', () => number(-1234.5)],
    ['locale-string', () => (9876.54).toLocaleString(tag)],
    ['percent', () => number(0.1234, { style: 'percent', maximumFractionDigits: 1 })],
    ['compact', () => number(12345678, { notation: 'compact' })],
    ['sign', () => number(5, { signDisplay: 'always' })],
    ['unit', () => number(50, { style: 'unit', unit: 'kilometer-per-hour' })],
    ['currency', () => number(1234567.891, { style: 'currency', currency })],
    ['currency-usd', () => number(-1234.5, { style: 'currency', currency: 'USD' })],
    ['currency-name', () => number(2, { style: 'currency', currency, currencyDisplay: 'name' })],
    ['currency-parts', () => parts(new Intl.NumberFormat(tag, { style: 'currency', currency }).formatToParts(-1234.5))],
    ['sort', () => [...words].sort(new Intl.Collator(tag).compare).join(' ')],
    ['sort-locale-compare', () => [...words].sort((a, b) => a.localeCompare(b, tag)).join(' ')],
    ['sort-numeric', () => ['10', '9', '1'].sort(new Intl.Collator(tag, { numeric: true }).compare).join(' ')],
    ['base-equal', () => String(new Intl.Collator(tag, { sensitivity: 'base' }).compare('Résumé', 'resume'))],
    ['canonical', () => Intl.getCanonicalLocales(tag.toUpperCase()).join(' ')],
  ];
}

function dates({ tag }: (typeof LANGUAGES)[Language]): Case[] {
  const date = (value: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(tag, { timeZone: 'UTC', ...options }).format(value);
  return [
    ['default', () => date(WINTER, {})],
    ['full', () => date(WINTER, { dateStyle: 'full' })],
    ['long', () => date(WINTER, { dateStyle: 'long' })],
    ['medium', () => date(WINTER, { dateStyle: 'medium' })],
    ['short', () => date(WINTER, { dateStyle: 'short' })],
    ['date-time', () => date(WINTER, { dateStyle: 'medium', timeStyle: 'short' })],
    ['month-day', () => date(WINTER, { month: 'long', day: 'numeric', weekday: 'short' })],
    ['time-24', () => date(WINTER, { hour: '2-digit', minute: '2-digit', hour12: false })],
    [
      'parts',
      () =>
        parts(new Intl.DateTimeFormat(tag, { month: 'short', day: 'numeric', timeZone: 'UTC' }).formatToParts(WINTER)),
    ],
    ['seoul', () => date(WINTER, { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Seoul' })],
    ['new-york-winter', () => date(WINTER, { timeStyle: 'short', timeZone: 'America/New_York' })],
    ['new-york-summer', () => date(SUMMER, { timeStyle: 'short', timeZone: 'America/New_York' })],
    ['zone-short', () => date(SUMMER, { hour: 'numeric', timeZone: 'America/New_York', timeZoneName: 'short' })],
    ['zone-long', () => date(WINTER, { hour: 'numeric', timeZone: 'Europe/Paris', timeZoneName: 'long' })],
    ['zone-id', () => new Intl.DateTimeFormat(tag, { timeZone: 'Asia/Seoul' }).resolvedOptions().timeZone],
    ['locale', () => new Intl.DateTimeFormat(tag).resolvedOptions().locale],
  ];
}

export const GROUPS: Record<string, Case[]> = Object.fromEntries(
  (Object.keys(LANGUAGES) as Language[]).flatMap((language) => [
    [`${language}-numbers`, numbers(LANGUAGES[language])],
    [`${language}-dates`, dates(LANGUAGES[language])],
  ]),
);
