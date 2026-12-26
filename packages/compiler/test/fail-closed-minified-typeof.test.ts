// Published packages are often minified. A minifier writes `typeof X !== 'undefined'` in other ways, which must get
// the same answer as the plain form. What an engine without the global does is the reference.
import { runInNewContext } from 'node:vm';
import { minifySync, parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';
import { typeofTest } from '../src/fail-closed/guards.ts';

const refused = (code: string): boolean => globalIssues(parseAst(code)).some((e) => e.id === 'global-self');
/** Whether the code runs in an engine without `self`. */
const runs = (code: string): boolean => {
  try {
    runInNewContext(code, {});
    return true;
  } catch (e) {
    if (!/self is not defined/.test(String(e))) throw e;
    return false;
  }
};

const EXISTS = [
  "typeof self !== 'undefined'",
  "typeof self != 'undefined'",
  "'undefined' != typeof self",
  'typeof self != `undefined`',
  '`undefined` != typeof self',
  'typeof self < "u"',
  '"u" > typeof self',
  'typeof self < `u`',
  '`u` > typeof self',
];
const MISSING = [
  "typeof self === 'undefined'",
  "'undefined' == typeof self",
  'typeof self == `undefined`',
  'typeof self > "u"',
  '"u" < typeof self',
  'typeof self > `u`',
  '`u` < typeof self',
];

describe('a question of typeof, as minifiers write it', () => {
  test.each(EXISTS)('`%s` protects what runs when it is true', (question) => {
    for (const code of [`${question} ? self.a : 0;`, `if (${question}) self.a;`, `${question} && self.a;`]) {
      expect(runs(code), code).toBe(true);
      expect(refused(code), code).toBe(false);
    }
    const other = `${question} ? 0 : self.a;`;
    expect(runs(other)).toBe(false);
    expect(refused(other)).toBe(true);
  });

  test.each(MISSING)('`%s` protects what runs when it is false', (question) => {
    for (const code of [`${question} ? 0 : self.a;`, `if (${question}) 0; else self.a;`, `${question} || self.a;`]) {
      expect(runs(code), code).toBe(true);
      expect(refused(code), code).toBe(false);
    }
    const other = `${question} ? self.a : 0;`;
    expect(runs(other)).toBe(false);
    expect(refused(other)).toBe(true);
  });

  test("Vite's own minifier", () => {
    for (const question of ["typeof self !== 'undefined'", "typeof self === 'undefined'"]) {
      const [then, other] = question.includes('!') ? ['self.a', '0'] : ['0', 'self.a'];
      const { code } = minifySync('a.js', `globalThis.x = ${question} ? ${then} : ${other};`);
      expect(code).not.toContain('undefined'); // SETUP: it writes the short form
      expect(runs(code), code).toBe(true);
      expect(refused(code), code).toBe(false);
    }
  });

  test('what typeof can answer: only "undefined" sorts after "u"', () => {
    const answers = [undefined, null, {}, () => {}, '', 0, 0n, true, Symbol()].map((value) => typeof value);
    expect(new Set(answers).size).toBe(8);
    expect(answers.filter((text) => text > 'u')).toEqual(['undefined']);
  });

  test.each([
    'typeof self < "v"',
    'typeof self < "o"',
    'typeof self > "o"',
    'typeof self <= "u"',
    'typeof self >= "u"',
    'typeof self < "un"',
    'typeof self < `u${1}`',
    'self < "u"',
    'typeof self + "u"',
  ])('`%s` is no such question', (code) => {
    expect(typeofTest((parseAst(`(${code});`).body[0] as any).expression)).toBeUndefined();
    expect(refused(`${code} ? self.a : 0;`)).toBe(true);
  });
});
