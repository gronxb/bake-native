import { Text, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import { GROUPS as LANGUAGE_GROUPS, visible } from './languages.ts';
import { LIBRARIES } from './libraries.ts';
import { NUMBER_OPTIONS } from './number-options.ts';

const GROUPS: Record<string, [string, () => string][]> = { ...LANGUAGE_GROUPS, ...NUMBER_OPTIONS };
const NAMES = [...Object.keys(GROUPS), ...Object.keys(LIBRARIES)];

// Formats one fixed instant and a few numbers with explicit locales and options, as an app ported
// from React Native does (Intl.DateTimeFormat, Intl.NumberFormat, toLocaleDateString,
// localeCompare). Each row is "<id> = <value>". tests/e2e/intl-format compares the rows on every
// host with the strings Chromium gives.
//
// The formatting runs in an effect: the first render shows "pending", because a baked first screen
// must not hold a string from the build machine's ICU (the bake rejects Intl in the first render).
const AT = new Date(Date.UTC(2026, 11, 5, 15, 4, 5, 678));
const UTC = { timeZone: 'UTC' } as const;
const parts = (ps: { type: string; value: string }[]) => ps.map((p) => `${p.type}:${p.value}`).join('|');

const CASES: [string, () => string][] = [
  ['date-short', () => AT.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...UTC })],
  [
    'date-ko',
    () =>
      new Intl.DateTimeFormat('ko-KR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
        ...UTC,
      }).format(AT),
  ],
  ['date-de', () => AT.toLocaleDateString('de-DE', UTC)],
  ['time-gb', () => AT.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...UTC })],
  [
    'date-parts',
    () => parts(new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...UTC }).formatToParts(AT)),
  ],
  ['num-en', () => (1234.5).toLocaleString('en-US')],
  ['num-eur', () => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234567.891)],
  ['num-jpy', () => new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(5000)],
  ['num-percent', () => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(0.1234)],
  ['num-compact', () => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(1234567)],
  [
    'num-fixed',
    () => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(3.14159),
  ],
  ['num-unit', () => new Intl.NumberFormat('en-US', { style: 'unit', unit: 'kilometer-per-hour' }).format(50)],
  [
    'num-parts',
    () => parts(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).formatToParts(-1234.5)),
  ],
  ['sort-de', () => ['b', 'A', 'ä', 'a', 'Z'].sort(new Intl.Collator('de').compare).join(' ')],
  ['sort-sv', () => ['z', 'ä', 'a'].sort(new Intl.Collator('sv').compare).join(' ')],
  ['sort-numeric', () => ['10', '9', '1'].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(' ')],
  ['upper-tr', () => 'i'.toLocaleUpperCase('tr')],
  ['zone', () => new Intl.DateTimeFormat('en-US', UTC).resolvedOptions().timeZone],
  // The ported app's own call: no locale, so the device's (the test formats the same with the
  // locale the next row shows).
  ['default-date', () => AT.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...UTC })],
  ['default-locale', () => new Intl.DateTimeFormat().resolvedOptions().locale],
];

function run(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `error: ${(e as Error)?.message ?? String(e)}`;
  }
}

export default function App() {
  const [rows, setRows] = useState<[string, string][] | null>(null);
  const [group, setGroup] = useState('basic');
  useEffect(() => setRows(CASES.map(([id, f]) => [id, run(f)])), []);
  const show = (name: string) => {
    setGroup(name);
    const cases = GROUPS[name] ?? LIBRARIES[name]();
    setRows(cases.map(([id, f]) => [`${name}-${id}`, visible(run(f))]));
  };
  return (
    <View className="page">
      <Text role="paragraph" className="row" testID="state">
        {rows ? (group === 'basic' ? 'formatted' : `formatted ${group}`) : 'pending'}
      </Text>
      {/* The buttons go once a group is chosen, so that its rows fit on a phone without scrolling. */}
      {group === 'basic' && (
        <View className="groups">
          {NAMES.map((name) => (
            <View key={name} role="button" aria-label={`show ${name}`} className="group" onClick={() => show(name)}>
              <Text className="group-text">{name}</Text>
            </View>
          ))}
        </View>
      )}
      {(rows ?? []).map(([id, value]) => (
        <Text role="paragraph" key={id} className="row" testID={id}>{`${id} = ${value}`}</Text>
      ))}
    </View>
  );
}
