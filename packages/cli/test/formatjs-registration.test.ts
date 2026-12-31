import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { IntlLink } from '@bake-native/compiler';
import { intlInstaller, packKinds } from '@bake-native/compiler';

function link(apis: string[]): IntlLink {
  return {
    sdk: '/sdk',
    version: '2.3.3',
    locales: ['ko-KR', 'en', 'ko'],
    apis,
    packs: packKinds(apis).flatMap((kind) =>
      ['en', 'ko'].map((locale) => ({
        kind,
        locale,
        tags: locale === 'ko' ? ['ko', 'ko-KR'] : ['en'],
        json: JSON.stringify({ kind, locale, sample: '서울 🍩 "test" \\ \n' }) + '\n',
      })),
    ),
  };
}

test('the Windows installer preserves large UTF-8 records across MSVC literal limits', () => {
  const plan = link(['PluralRules']);
  const json = JSON.stringify({ label: '한국어'.repeat(8192) });
  const source = intlInstaller(
    { ...plan, packs: [{ kind: 'PluralRules', locale: 'ko', tags: plan.locales, json }] },
    { msvc: true },
  );
  const bytes = source.match(/unsigned char pack0Bytes\[\] = \{([^}]+)\}/)![1];
  assert.deepEqual(Buffer.from(bytes.split(',').map(Number)), Buffer.from(json));
  assert(!source.includes(json));
});

test('DurationFormat reuses the ListFormat packs and leaves the OS NumberFormat installed', () => {
  const plan = link(['ListFormat', 'DurationFormat']);
  assert.deepEqual(packKinds(plan.apis), ['ListFormat', 'NumberFormat']);
  const source = intlInstaller(plan);
  assert.match(source, /installListFormat\(rt\);\s*load\("__addLocaleData", ListFormatData\);/);
  assert.match(
    source,
    /installDurationFormat\(rt\);\s*load\("__addNumberFormatData", NumberFormatData\);\s*load\("__addListFormatData", ListFormatData\);/,
  );
  assert.doesNotMatch(source, /installNumberFormat|installPluralRules|installIntl/);
  assert.deepEqual(
    [...source.matchAll(/constexpr char pack\d+\[\] = (.+);/g)].map((m) => JSON.parse(m[1])).sort(),
    plan.packs.map((p) => p.json).sort(),
  );
  assert.match(source, /ListFormatData\[\] = \{pack0, pack1, pack0\}/);
  assert.match(source, /NumberFormatData\[\] = \{pack2, pack3, pack2\}/);
  assert.equal(intlInstaller({ ...plan, packs: [...plan.packs].reverse() }), source);
});

test('only the requested extensions and their actual data dependencies reach the installer', () => {
  const fixed = link(['supportedValuesOf', 'Locale', 'Segmenter']);
  assert.deepEqual(fixed.packs, []);
  const source = intlInstaller(fixed);
  assert.match(source, /installSupportedValuesOf\(rt\)/);
  assert.match(source, /installLocale\(rt\)/);
  assert.match(source, /installSegmenter\(rt\)/);
  assert.doesNotMatch(source, /__add|load\(|pack0/);
  const selected = ['PluralRules', 'RelativeTimeFormat', 'DisplayNames'];
  assert.deepEqual(packKinds(selected), selected);
  // Asked for another API, as an update may, it installs nothing instead of throwing.
  assert.doesNotMatch(source, /Rebuild the host for Intl\."/);
  // Another version, or a language without data, is an error.
  assert.match(source, /throw jsi::JSError\(rt, "Rebuild the host for this FormatJS version"\)/);
  assert.match(source, /throw jsi::JSError\(rt, "Rebuild the host for Intl locale " \+ tag\)/);
  const subset = intlInstaller(link(selected));
  for (const api of selected) assert.ok(subset.includes(`load("__addLocaleData", ${api}Data);`));
  assert.doesNotMatch(subset, /NumberFormat|ListFormat|DurationFormat|Segmenter|Collator/);
});

test('incomplete and conflicting pack mappings fail before the native build', () => {
  const plan = link(['PluralRules']);
  assert.throws(
    () => intlInstaller({ ...plan, packs: plan.packs.slice(1) }),
    /Missing FormatJS PluralRules data for en/,
  );
  assert.throws(
    () => intlInstaller({ ...plan, packs: [...plan.packs, { ...plan.packs[0], json: '{}' }] }),
    /Conflicting FormatJS PluralRules data for en/,
  );
  assert.throws(() => intlInstaller({ ...plan, apis: ['unknown'] }), /Unknown FormatJS extension/);
});

test('an installer in a library of its own says its JSI and hands its errors to Hermes', () => {
  const plan = link(['PluralRules']);
  const library = intlInstaller(plan, { library: true });
  assert.match(library, /^#include <bake_intl_library\.h>/);
  assert.match(library, /const char bake_app_intl_jsi\[\] = BAKE_JSI_VERSION;/);
  assert.match(library, /bake::own_jsi::guarded\(rt, /);
  // A host that links the installer has one JSI: nothing to compare and nothing to hand over.
  assert.doesNotMatch(intlInstaller(plan), /bake_intl_library|BAKE_JSI_VERSION|own_jsi/);
});
