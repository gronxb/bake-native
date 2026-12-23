// The size `bake build` names once when it adds every `Intl` API because it cannot tell which are read (#505).
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'vitest';
import { type IntlLink, packKinds } from '@bake-native/compiler';
import { parseAst } from 'vite';
import { intlFindings, intlSizeWarning } from '../src/intl-lint.ts';

const ALL = [
  'supportedValuesOf',
  'Locale',
  'PluralRules',
  'ListFormat',
  'DisplayNames',
  'Segmenter',
  'RelativeTimeFormat',
  'DurationFormat',
];

/** One record per kind and language: 1000, 2000, … bytes in the order of `packKinds`; `é` is two bytes. */
function link(apis: string[], locales = ['ko']): IntlLink {
  const packs = packKinds(ALL).flatMap((kind, i) =>
    locales.map((locale) => {
      const head = `${kind}${locale}é`;
      return { kind, locale, tags: [locale], json: head.padEnd((i + 1) * 1000 - 1, 'x') };
    }),
  );
  return { sdk: '/sdk', version: '1', locales, apis, packs: packs.filter((p) => packKinds(apis).includes(p.kind)) };
}
const compressed = (texts: string[]) => `${(gzipSync(texts.join('')).length / 1000).toFixed(1)} kB compressed`;

test('it is the language data of all APIs, in UTF-8 bytes and compressed', () => {
  assert.deepEqual(packKinds(ALL), ['PluralRules', 'ListFormat', 'DisplayNames', 'RelativeTimeFormat', 'NumberFormat']);
  const all = link(ALL);
  const text = intlSizeWarning(all, [])!;
  assert(text.includes(`15.0 kB of language data for ko (${compressed(all.packs.map((p) => p.json))})`), text);
});

test('data that the APIs the build can name need anyway is not counted', () => {
  // DurationFormat needs the records of NumberFormat and ListFormat: 5000 + 2000 of the 15000.
  assert.match(intlSizeWarning(link(ALL), ['DurationFormat'])!, / 8\.0 kB of language data for ko /);
  assert.match(intlSizeWarning(link(ALL), ['Locale'])!, / 15\.0 kB of language data for ko /);
});

test('a record that several languages or kinds share is counted once, as the app holds it once', () => {
  const both = link(ALL, ['ko', 'en']);
  assert.match(intlSizeWarning(both, [])!, / 30\.0 kB of language data for ko and en /);
  const alias = link(ALL);
  alias.locales = ['ko', 'ko-KR'];
  alias.packs = alias.packs.flatMap((p) => [p, { ...p, tags: ['ko-KR'] }]);
  assert.match(intlSizeWarning(alias, [])!, / 15\.0 kB /);
  // A record that a named API holds already adds nothing under another kind.
  const shared = link(ALL);
  shared.packs = shared.packs.map((p) => ({ ...p, json: 'same' }));
  assert.equal(intlSizeWarning(shared, ['PluralRules']), undefined);
});

test('nothing is said when nothing is added', () => {
  assert.equal(intlSizeWarning(link(ALL), ALL), undefined);
});

test('the APIs a chunk names are known also when it hides others, without Hermes own ones', () => {
  const program = parseAst('new Intl.PluralRules(); new Intl.NumberFormat(); (0, eval)(Intl); f(Intl)');
  const where = (offset: number) => ({ file: 'app.js', line: 1, column: offset + 1 });
  assert.deepEqual(intlFindings({ program, where }, 'android', true).named, ['PluralRules']);
});
