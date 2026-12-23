// What Chromium 159 shows for each row of tests/intl-format/react/src/libraries.ts. The web target is
// Chromium, so this table is checked there too. "<00A0>" is that character.
export const CHROMIUM_LIBRARIES: Record<string, Record<string, string>> = {
  'ko-i18next': {
    'plural-one': '사과 1개',
    'plural-other': '사과 3개',
    relative: '3일 전',
    list: '사과, 배 및 감',
    date: '2026년 12월 5일',
    amount: 'US$1,234.50',
  },
  'ko-react-intl': {
    'plural-one': '사과 1개',
    'plural-other': '사과 3개',
    relative: '3일 전',
    list: '사과, 배 및 감',
    date: '2026년 12월 5일',
    amount: 'US$1,234.50',
  },
  'ko-date-fns': {
    relative: '1일 전',
    'relative-intl': '어제',
    date: '2026년 12월 5일',
    'date-intl': '2026년 12월 5일',
  },
  'ko-dayjs': {
    relative: '하루 전',
    date: '2026년 12월 5일',
  },
  'ko-luxon': {
    'plural-one': '1시간',
    'plural-other': '3시간',
    relative: '1일 전',
    'relative-calendar': '어제',
    list: '1시간 및 2분',
    date: '2026년 12월 5일',
  },
  'en-i18next': {
    'plural-one': '1 apple',
    'plural-other': '3 apples',
    relative: '3 days ago',
    list: 'apples, pears, and plums',
    date: 'December 5, 2026',
    amount: '$1,234.50',
  },
  'en-react-intl': {
    'plural-one': '1 apple',
    'plural-other': '3 apples',
    relative: '3 days ago',
    list: 'apples, pears, and plums',
    date: 'December 5, 2026',
    amount: '$1,234.50',
  },
  'en-date-fns': {
    relative: '1 day ago',
    'relative-intl': 'yesterday',
    date: 'December 5th, 2026',
    'date-intl': 'December 5, 2026',
  },
  'en-dayjs': {
    relative: 'a day ago',
    date: 'December 5, 2026',
  },
  'en-luxon': {
    'plural-one': '1 hour',
    'plural-other': '3 hours',
    relative: '1 day ago',
    'relative-calendar': 'yesterday',
    list: '1 hour and 2 minutes',
    date: 'December 5, 2026',
  },
};
