import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { alwaysSets, answersWithoutError } from '../src/fail-closed/questions.ts';

const statement = (code: string): any => (parseAst(code) as any).body[0];
const isGlobal = (n: any): boolean => n?.type === 'Identifier' && n.name === 'globalThis';
const sets = (code: string): string[] => [...alwaysSets(statement(code), isGlobal, () => undefined)].sort();

describe('alwaysSets', () => {
  test.each([
    ['globalThis.a = {};', ['a']],
    ['globalThis.a ??= {};', ['a']],
    ['globalThis.a ||= {};', ['a']],
    ["globalThis['a'] = {};", ['a']],
    ['globalThis.a = globalThis.b = {};', ['a', 'b']],
    ['globalThis.a = {}, globalThis.b = {};', ['a', 'b']],
    ['{ globalThis.a = {}; globalThis.b = {}; }', ['a', 'b']],
    ['if (!globalThis.a) globalThis.a = {};', ['a']],
    ["if (typeof globalThis.a === 'undefined') { globalThis.a = {}; }", ['a']],
    ['if (x) globalThis.a = 1; else globalThis.a = 2;', ['a']],
    ['globalThis.a || (globalThis.a = {});', ['a']],
    ['globalThis.a === void 0 && (globalThis.a = {});', ['a']],
  ])('%s', (code, names) => {
    expect(sets(code)).toEqual(names);
  });

  test.each([
    'if (x) globalThis.a = {};',
    'if (globalThis.a) globalThis.a = {};',
    'if (x) globalThis.a = 1; else globalThis.b = 2;',
    'x && (globalThis.a = {});',
    'globalThis.a &&= {};',
    'globalThis.a = undefined;',
    'globalThis.a ??= void 0;',
    'globalThis[a] = {};',
    'other.a = {};',
    'while (x) globalThis.a = {};',
    'for (const x of y) { globalThis.a = {}; }',
    'do { globalThis.a = {}; } while (x);',
    'try { globalThis.a = {}; } catch {}',
    'function f() { globalThis.a = {}; }',
    // A platform name in the support list: what the app puts there is not the platform's.
    'globalThis.document = {};',
  ])('nothing for %s', (code) => {
    expect(sets(code)).toEqual([]);
  });
});

describe('answersWithoutError', () => {
  test.each([
    ['catch {}', true],
    ['catch (e) {}', true],
    ['catch (e) { return no.e; }', true],
    ['catch (e) { return { e: 1 }; }', true],
    ['catch (e) { return { e }; }', false],
    ['catch (e) { log(e); }', false],
    ['catch { throw new Error(); }', false],
    ['catch ({ message }) {}', false],
  ])('%s: %s', (clause, expected) => {
    const fn = statement(`function f() { try {} ${clause} }`);
    expect(answersWithoutError(fn.body.body[0].handler)).toBe(expected);
  });
});
