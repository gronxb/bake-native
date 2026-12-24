import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Options, TOPICS, UNITS, unitOptions } from '../../../tests/e2e/intl-numbers/options.ts';
import { covering, pairOptions } from '../../../tests/e2e/intl-numbers/pairs.ts';
import { skeleton } from '../../../tests/e2e/intl-numbers/skeleton.ts';

const sent = (o: Options) => [
  'skeleton',
  o.style ?? 'decimal',
  o.currency,
  o.currency && (o.currencyDisplay ?? 'symbol'),
  o.currency && (o.currencySign ?? 'standard'),
  o.unit,
  o.unit && (o.unitDisplay ?? 'short'),
  o.notation ?? 'standard',
  o.notation === 'compact' ? (o.compactDisplay ?? 'short') : '',
  o.signDisplay ?? 'auto',
  o.minimumSignificantDigits,
  o.maximumSignificantDigits,
  o.minimumFractionDigits,
  o.maximumFractionDigits,
  o.minimumIntegerDigits,
  o.useGrouping,
];

// PlatformIntlBake.cpp is not built for Windows hosts here: Hermes' own Windows build compiles the same header.
describe.skipIf(process.platform === 'win32')('the number rules of Hermes’ Intl backend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-intl-numbers-'));
  const program = join(dir, 'check');
  const ask = (questions: unknown[][]) =>
    execFileSync(program, { input: questions.map((q) => q.join('\t')).join('\n'), encoding: 'utf8' })
      .split('\n')
      .slice(0, questions.length);

  beforeAll(() => {
    const source = join(import.meta.dirname, 'bake_intl_numbers_check.cpp');
    execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', source, '-o', program]);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('every option gives the skeleton of the model', () => {
    const options = [
      ...Object.values(TOPICS).flatMap((rows) => rows.map((row) => row[2] ?? {})),
      ...UNITS.flat().map(unitOptions),
      ...covering().map(pairOptions),
    ];
    expect(options.length).toBeGreaterThan(200);
    expect(ask(options.map(sent))).toEqual(options.map(skeleton));
  });

  test('a currency has its own digits only in the standard notation', () => {
    const won = { style: 'currency', currency: 'KRW' } as const;
    const all: Options[] = [won, { ...won, notation: 'scientific' }, { ...won, notation: 'engineering' }];
    const digits = ask(all.map(sent)).map((s) => s.split(' ').find((t) => t.startsWith('precision') || t[0] === '.'));
    expect(digits).toEqual(['precision-integer', '.###', '.###']);
  });

  test('a minimum above the maximum is an error, and a missing one stays within the other', () => {
    const digits = (minimumFractionDigits?: number, maximumFractionDigits?: number) =>
      sent({ style: 'currency', currency: 'USD', minimumFractionDigits, maximumFractionDigits });
    const [error, low, high] = ask([digits(3, 1), digits(undefined, 1), digits(5)]);
    expect(error).toBe('RangeError');
    expect(low).toContain(' .0 ');
    expect(high).toContain(' .00000 ');
  });

  test('the units are those of ECMA-402', () => {
    const names = [...UNITS.flat(), 'kilometer-per-hour', 'byte-per-nanosecond'];
    const wrong = ['', 'furlong', 'kilometers', '-per-', 'meter-per-', '-per-hour', 'meter-per-hour-per-day', 'Meter'];
    const valid = (unit: string) => {
      try {
        return Boolean(new Intl.NumberFormat('en', { style: 'unit', unit }));
      } catch {
        return false;
      }
    };
    const all = [...names, ...wrong];
    expect(ask(all.map((u) => ['unit', u])).map((a) => a.startsWith('yes'))).toEqual(all.map(valid));
    expect(names.every(valid)).toBe(true);
  });

  test('only a unit that Android 9 lacks costs a question to the device', () => {
    const missing = ['petabyte', 'petabyte-per-second', 'gram-per-petabyte', 'percent-per-second', 'meter-per-percent'];
    const units = [...UNITS.flat(), ...missing.slice(1), 'meter-per-second'];
    const asked = ask(units.map((u) => ['unit', u]));
    expect(units.filter((_, i) => asked[i] === 'yes ask')).toEqual(missing);
  });

  test('the error for a missing unit says what works on Android 9', () => {
    const terabyte = '; terabyte works';
    const short = "; unitDisplay 'short' works";
    const instead = {
      petabyte: terabyte,
      'petabyte-per-second': terabyte,
      'gram-per-petabyte': terabyte,
      'percent-per-second': short,
      'percent-per-percent': short,
      'meter-per-percent': '',
      'petabyte-per-percent': '',
    };
    expect(ask(Object.keys(instead).map((u) => ['instead', u]))).toEqual(
      Object.entries(instead).map(([unit, works]) => `This device cannot show the unit ${unit}${works}`),
    );
  });

  test('the numbering systems are those of ECMA-402', () => {
    const wrong = ['', 'roman', 'native', 'traditio', 'finance', 'hans', 'ARAB', 'zzzz'];
    const all = [...Intl.supportedValuesOf('numberingSystem'), ...wrong];
    expect(all.length).toBeGreaterThan(70);
    const kept = (nu: string) => new Intl.NumberFormat(`en-u-nu-${nu}`).resolvedOptions().numberingSystem === nu;
    expect(ask(all.map((nu) => ['system', nu]))).toEqual(all.map((nu) => (nu !== '' && kept(nu) ? 'yes' : 'no')));
  });

  test('a request ends with what is wanted: 1 for the text, 0 for the parts', () => {
    const expected = (textOnly: number) => {
      const field = (s: string) => {
        const bytes = Buffer.from(s);
        const length = Buffer.alloc(4);
        length.writeUInt32LE(bytes.length);
        return Buffer.concat([length, bytes]);
      };
      const numbers = Buffer.alloc(16);
      numbers.writeDoubleLE(-1234.5, 0);
      numbers.writeDoubleLE(textOnly, 8);
      return Buffer.concat([field('ko-KR'), field('percent'), numbers]).toString('hex');
    };
    const request = ['request', 'ko-KR', 'percent', -1234.5];
    expect(
      ask([
        [...request, 'text'],
        [...request, 'parts'],
      ]),
    ).toEqual([expected(1), expected(0)]);
  });

  test('the text of an answer is all its values, whether it is one part or many', () => {
    const parts = ['currency', '₩', 'integer', '1', 'group', ',', 'integer', '234'];
    expect(ask([['answer', 'literal', '₩1,234'], ['answer', ...parts], ['answer']])).toEqual(['₩1,234', '₩1,234', '']);
  });
});
