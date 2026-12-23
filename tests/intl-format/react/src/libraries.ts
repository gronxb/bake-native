// A plural, a relative time, a list, a date and an amount as five common libraries write them (#505),
// in Korean and English. A library without its own call for one of them has no row for it.
// The expected strings are in tests/e2e/support/intl-libraries.ts, written by Chromium.
import { format, formatDistance, intlFormat, intlFormatDistance } from 'date-fns';
import { enUS, ko } from 'date-fns/locale';
import dayjs from 'dayjs';
import 'dayjs/locale/ko';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import relativeTime from 'dayjs/plugin/relativeTime';
import utc from 'dayjs/plugin/utc';
import { createInstance } from 'i18next';
import { DateTime, Duration } from 'luxon';
import { createIntl } from 'react-intl';

dayjs.extend(localizedFormat);
dayjs.extend(relativeTime);
dayjs.extend(utc);

// Noon, so that a formatter without a time zone option shows this day in every zone from UTC-11 to UTC+11.
const DAY = Date.UTC(2026, 11, 5, 12);
const YESTERDAY = DAY - 86_400_000;

const LANGUAGES = {
  ko: { tag: 'ko-KR', dateFns: ko, items: ['사과', '배', '감'], one: '사과 #개', other: '사과 #개' },
  en: { tag: 'en-US', dateFns: enUS, items: ['apples', 'pears', 'plums'], one: '# apple', other: '# apples' },
};
type Language = keyof typeof LANGUAGES;
type Row = [id: string, format: () => string];

function i18next(language: Language): Row[] {
  const { tag, items, one, other } = LANGUAGES[language];
  const count = (text: string) => text.replace('#', '{{count}}');
  const i18n = createInstance();
  void i18n.init({
    lng: tag,
    initAsync: false,
    interpolation: { escapeValue: false },
    resources: {
      [tag]: {
        translation: {
          apple_one: count(one),
          apple_other: count(other),
          ago: '{{v, relativetime(day)}}',
          list: '{{v, list}}',
          date: '{{v, datetime(dateStyle: long; timeZone: UTC)}}',
          amount: '{{v, currency(USD)}}',
        },
      },
    },
  });
  return [
    ['plural-one', () => i18n.t('apple', { count: 1 })],
    ['plural-other', () => i18n.t('apple', { count: 3 })],
    ['relative', () => i18n.t('ago', { v: -3 })],
    ['list', () => i18n.t('list', { v: items })],
    ['date', () => i18n.t('date', { v: new Date(DAY) })],
    ['amount', () => i18n.t('amount', { v: 1234.5 })],
  ];
}

function reactIntl(language: Language): Row[] {
  const { tag, items, one, other } = LANGUAGES[language];
  const intl = createIntl({
    locale: tag,
    timeZone: 'UTC',
    messages: { apple: `{count, plural, one {${one}} other {${other}}}` },
    onError(error) {
      throw error;
    },
  });
  return [
    ['plural-one', () => intl.formatMessage({ id: 'apple' }, { count: 1 })],
    ['plural-other', () => intl.formatMessage({ id: 'apple' }, { count: 3 })],
    ['relative', () => intl.formatRelativeTime(-3, 'day')],
    ['list', () => intl.formatList(items)],
    ['date', () => intl.formatDate(DAY, { dateStyle: 'long' })],
    ['amount', () => intl.formatNumber(1234.5, { style: 'currency', currency: 'USD' })],
  ];
}

function dateFns(language: Language): Row[] {
  const { tag, dateFns: locale } = LANGUAGES[language];
  return [
    ['relative', () => formatDistance(YESTERDAY, DAY, { locale, addSuffix: true })],
    ['relative-intl', () => intlFormatDistance(YESTERDAY, DAY, { locale: tag })],
    ['date', () => format(DAY, 'PPP', { locale })],
    ['date-intl', () => intlFormat(DAY, { dateStyle: 'long', timeZone: 'UTC' }, { locale: tag })],
  ];
}

function dayjsRows(language: Language): Row[] {
  const day = (time: number) => dayjs.utc(time).locale(language);
  return [
    ['relative', () => day(YESTERDAY).from(day(DAY))],
    ['date', () => day(DAY).format('LL')],
  ];
}

function luxon(language: Language): Row[] {
  const { tag } = LANGUAGES[language];
  const day = (time: number) => DateTime.fromMillis(time, { zone: 'utc', locale: tag });
  return [
    ['plural-one', () => Duration.fromObject({ hours: 1 }, { locale: tag }).toHuman()],
    ['plural-other', () => Duration.fromObject({ hours: 3 }, { locale: tag }).toHuman()],
    ['relative', () => day(YESTERDAY).toRelative({ base: day(DAY) }) ?? 'null'],
    ['relative-calendar', () => day(YESTERDAY).toRelativeCalendar({ base: day(DAY) }) ?? 'null'],
    ['list', () => Duration.fromObject({ hours: 1, minutes: 2 }, { locale: tag }).toHuman({ listStyle: 'long' })],
    ['date', () => day(DAY).toLocaleString(DateTime.DATE_FULL)],
  ];
}

/** The rows of one screen, by name: "<language>-<library>". Made when shown, so that one library's error stays its own. */
export const LIBRARIES: Record<string, () => Row[]> = Object.fromEntries(
  (Object.keys(LANGUAGES) as Language[]).flatMap((language): [string, () => Row[]][] => [
    [`${language}-i18next`, () => i18next(language)],
    [`${language}-react-intl`, () => reactIntl(language)],
    [`${language}-date-fns`, () => dateFns(language)],
    [`${language}-dayjs`, () => dayjsRows(language)],
    [`${language}-luxon`, () => luxon(language)],
  ]),
);
