// pnpm exec vitest run packages/cli/test/intl-lint.test.ts
// The fail-closed Intl lint of the Hermes targets: Intl members Hermes does not have are errors on
// iOS, macOS, Android and Windows; the members it has, and the locale arguments, are not.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { HERMES_INTL, HERMES_TARGETS, intlMessage, intlUses } from '../dist/internal.js';

const uses = (code) => intlUses(parseAst(code)).map((u) => u.name);

test('targets and the supported surface', () => {
  assert.deepEqual([...HERMES_TARGETS].sort(), ['android', 'ios', 'mac', 'windows']);
  assert.equal(HERMES_TARGETS.has('web'), false);
  assert.deepEqual([...HERMES_INTL].sort(), ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales']);
});

test('the members Hermes has, and locale arguments, are allowed', () => {
  assert.deepEqual(uses(`new Intl.NumberFormat('ko-KR').format(1); Intl.DateTimeFormat('en', { month: 'short' })`), []);
  assert.deepEqual(uses(`const c = new Intl.Collator('de'); Intl.getCanonicalLocales('EN-us'); const I = Intl`), []);
  assert.deepEqual(
    uses(
      `d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); a.localeCompare(b, 'ko'); n.toLocaleString('de')`,
    ),
    [],
  );
  assert.deepEqual(uses(`const { NumberFormat } = Intl; Intl['Collator']`), []);
});

test('members Hermes does not have are errors', () => {
  assert.deepEqual(uses(`new Intl.PluralRules('en').select(1)`), ['PluralRules']);
  assert.deepEqual(uses(`new Intl.RelativeTimeFormat('en').format(-1, 'day'); new Intl.ListFormat('en')`), [
    'RelativeTimeFormat',
    'ListFormat',
  ]);
  assert.deepEqual(uses(`new Intl['Segmenter']('en'); Intl.supportedValuesOf('currency')`), [
    'Segmenter',
    'supportedValuesOf',
  ]);
  assert.deepEqual(uses(`const { DisplayNames, NumberFormat, Locale: L } = Intl`), ['DisplayNames', 'Locale']);
  assert.deepEqual(uses(`new globalThis.Intl.PluralRules('en'); window.Intl.NumberFormat`), ['PluralRules']);
});

test('feature detection, other objects and keys are not', () => {
  assert.deepEqual(uses(`if (typeof Intl.PluralRules !== 'undefined') {} const s = 'Segmenter' in Intl`), []);
  assert.deepEqual(uses(`const o = { PluralRules: 1 }; o.PluralRules; globalThis.Intl; x.Intl.PluralRules`), []);
});

test('the message names the target, the rule and an alternative', () => {
  const m = intlMessage('PluralRules', 'ios');
  assert.match(m, /^`Intl\.PluralRules` is not supported on ios: Hermes has no Intl\.PluralRules on any native target/);
  assert.match(m, /Instead: .+ \(intl-unsupported\)\.$/);
  assert.match(m, /Add `intl: \['PluralRules'\]` beside `locales` in bake\.config\.ts/);
  // The whole list, so that pasting it over the old one keeps what the app has.
  assert.match(
    intlMessage('PluralRules', 'ios', { entry: ['PluralRules', 'ListFormat'], change: true }),
    /Change `intl` in bake\.config\.ts to `intl: \['PluralRules', 'ListFormat'\]`/,
  );
  // A worker never gets one of these APIs, so the message must not send anybody to the config.
  assert.doesNotMatch(intlMessage('PluralRules', 'ios', { entry: [] }), /bake\.config/);
  assert.match(intlMessage('DurationFormat', 'android'), /Instead: format each part with `Intl\.NumberFormat`/);
  assert.match(intlMessage('SomethingNew', 'windows'), /Instead: `Intl\.DateTimeFormat`, `Intl\.NumberFormat`/);
});
