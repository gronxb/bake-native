// pnpm exec vitest run packages/cli/test/intl-libraries.test.ts
// Where the build cannot follow `Intl`, app code is an error and a library is one warning (#505).
import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { intlFindings, judgeHiddenIntl } from '../src/intl-lint.ts';

const LUXON = 'node_modules/.pnpm/luxon@3.7.2/node_modules/luxon/build/es6/luxon.mjs';
const SCOPED = '../../node_modules/@formatjs/intl/index.js';

/** Checks one bundled chunk whose lines come from the given files. */
function check(lines: [file: string, code: string][], { locales = false, strict = false } = {}) {
  const starts: number[] = [];
  let code = '';
  for (const [, line] of lines) {
    starts.push(code.length);
    code += `${line}\n`;
  }
  const where = (offset: number) => {
    const at = starts.findLastIndex((start) => start <= offset);
    return { file: lines[at][0], line: at + 1, column: offset - starts[at] + 1 };
  };
  const { errors, hidden } = intlFindings({ program: parseAst(code), where }, 'android', locales);
  const judged = judgeHiddenIntl(hidden, 'android', { locales, strict });
  return { errors: [...errors, ...judged.errors], warnings: judged.warnings };
}

const PASSED = 'function a(make) { return make(Intl); } a();';
const RANGE = 'function b(f, x, y) { return f.formatRange(x, y); } b();';

describe('what the build cannot follow', () => {
  test.each([PASSED, RANGE])('is an error in app code: %s', (code) => {
    const { errors, warnings } = check([['src/App.tsx', code]]);
    assert.deepEqual(
      errors.map((e) => [e.id, e.file, e.line]),
      [['intl-unsupported', 'src/App.tsx', 1]],
    );
    assert.deepEqual(warnings, []);
  });

  test.each([
    [PASSED, false],
    [PASSED, true],
    [RANGE, false],
    [RANGE, true],
  ])('is a warning in a library: %s, locales %s', (code, locales) => {
    const { errors, warnings } = check([[LUXON, code]], { locales });
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^luxon: /);
    assert(warnings[0].includes(`${LUXON}:1`), warnings[0]);
    assert.match(warnings[0], /`intl: \{ strict: true \}` in bake\.config\.ts/);
  });

  test('says what happens on the device: everything is added with locales, nothing without', () => {
    assert.match(check([[LUXON, PASSED]], { locales: true }).warnings[0], /all eight/);
    const without = check([[LUXON, PASSED]]).warnings[0];
    assert.match(without, /can fail on the device/);
    assert.match(without, /`locales`/);
    assert.doesNotMatch(without, /all eight/);
    // No language data adds formatRange.
    assert.match(check([[LUXON, RANGE]], { locales: true }).warnings[0], /formatRange.*can fail on the device/);
  });

  test('app code with locales builds, and the build says that everything is added', () => {
    const { errors, warnings } = check([['src/App.tsx', PASSED]], { locales: true });
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /all eight.*src\/App\.tsx:1/);
    assert.doesNotMatch(warnings[0], /strict/);
  });

  test('gives one warning per package, with the number of other places', () => {
    const { warnings } = check([
      [LUXON, PASSED],
      [LUXON, 'function c(make) { return make(Intl); } c();'],
      [LUXON, RANGE],
      [SCOPED, 'function d(make) { return make(Intl); } d();'],
    ]);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /^luxon: .*and 2 more places/);
    assert.match(warnings[1], /^@formatjs\/intl: /);
    assert.doesNotMatch(warnings[1], /more place/);
  });

  test('is an error in a library too when bake.config.ts asks for it', () => {
    const { errors, warnings } = check([[LUXON, PASSED]], { strict: true });
    assert.deepEqual(
      errors.map((e) => e.file),
      [LUXON],
    );
    assert.deepEqual(warnings, []);
  });
});

describe('what the build can follow', () => {
  test('a library that names a missing API is an error, as in app code', () => {
    const code = "console.log(new Intl.PluralRules('ko'));";
    assert.equal(check([[LUXON, code]]).errors.length, 1);
    assert.deepEqual(check([[LUXON, code]], { locales: true }), { errors: [], warnings: [] });
  });

  test('a range on a known formatter is an error in a library too, with and without locales', () => {
    const code = "console.log(new Intl.DateTimeFormat('ko').formatRange(1, 2));";
    for (const locales of [false, true]) assert.equal(check([[LUXON, code]], { locales }).errors.length, 1);
  });

  test.each([
    'function f(x) { return x.formatRange ? x.formatRange(1, 2) : 0; } f();',
    "function f(x) { return typeof x.formatRange === 'function' ? x.formatRange(1, 2) : 0; } f();",
    'function f(x) { return x.formatRange?.(1, 2); } f();',
    'function f(x) { return x.dtf.formatRange ? x.dtf.formatRange(1, 2) : 0; } f();',
    'const own = { formatRange: (a, b) => a + b }; console.log(own.formatRange(1, 2));',
    'class Own { formatRange() {} } console.log(new Own().formatRange());',
    "console.log(new Intl.NumberFormat('ko').format(1));",
  ])('finds nothing in %s', (code) => {
    assert.deepEqual(check([['src/App.tsx', code]]), { errors: [], warnings: [] });
  });
});
