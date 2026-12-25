// A question whether a global exists is no use of it: `globalThis.X` gives undefined for a name nobody set (ECMAScript
// OrdinaryGet), so the build refuses the use that no question protects, and not the question.
import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';

const refused = (code: string): string[] => globalIssues(parseAst(code)).map((i) => i.subject);

describe('a question about a global builds', () => {
  test.each([
    // effect 4.2.0, Scheduler.js: who has setImmediate has clearImmediate.
    [
      'the partner of a tested global',
      `export const set = typeof globalThis.setImmediate === 'function'
        ? (f) => { const t = globalThis.setImmediate(f); return () => globalThis.clearImmediate(t); }
        : (f) => { const t = setTimeout(f, 0); return () => clearTimeout(t); };`,
    ],
    // effect 4.2.0, HttpBody.js.
    [
      'a const that is compared with undefined',
      `const b = globalThis.Buffer;
       export const encode = b !== undefined ? (x) => b.from(x) : (x) => x;
       export function size(x) { if (b !== undefined) { return b.byteLength(x); } return x.length; }`,
    ],
    // The check reads the finished bundle, where a const of a module is a `var` and undefined is `void 0`.
    [
      'the same const as the bundle writes it',
      `var b = globalThis.Buffer; var f = (x) => b !== void 0 ? b.from(x) : x; console.log(f('a'));`,
    ],
    [
      'a const that is compared with null',
      `const b = globalThis.Buffer; export const f = (x) => b != null ? b.from(x) : x;`,
    ],
    ['a const that is tested as it is', `const b = globalThis.Buffer; export const f = (x) => b ? b.from(x) : x;`],
    ['an early return', `const b = globalThis.Buffer; export function f(x) { if (!b) return x; return b.from(x); }`],
    ['an optional call', `const b = globalThis.Buffer; export const f = (x) => b?.from(x);`],
    // @exodus/bytes 1.15.1, base64.js.
    ['a const from a pattern', `const { Buffer: b } = globalThis; export const f = (x) => b ? b.from(x) : x;`],
    // gt-i18n 12.0.0, createGlobalSingleton.mjs.
    [
      'an object of the library itself',
      `export function own(name) {
         const g = globalThis;
         g.__registry ??= {};
         g.__registry[name] ??= {};
         return g.__registry[name];
       }`,
    ],
    [
      'an object that is set when it is missing',
      `if (!globalThis.__registry) globalThis.__registry = {}; export const r = globalThis.__registry.a;`,
    ],
  ])('%s', (_, code) => {
    expect(refused(code)).toEqual([]);
  });
});

describe('a use that no question protects stays refused', () => {
  test.each([
    ['a bare name', `export const f = () => Buffer.from('a');`, 'Buffer'],
    // `Buffer !== undefined` throws a ReferenceError: only typeof may ask for a bare name.
    ['a bare name in a comparison', `export const f = () => Buffer !== undefined ? 1 : 0;`, 'Buffer'],
    ['a member that is called', `export const f = () => globalThis.Buffer.from('a');`, 'Buffer'],
    ['a const that is called', `const b = globalThis.Buffer; export const f = () => b.from('a');`, 'Buffer'],
    [
      'the same const as the bundle writes it',
      `var b = globalThis.Buffer; var f = () => b.from('a'); console.log(f());`,
      'Buffer',
    ],
    [
      'a variable that is written twice',
      `var b = globalThis.Buffer; if (b) { b = globalThis.Buffer; b.from('a'); }`,
      'Buffer',
    ],
    [
      'a const that is constructed',
      `const E = globalThis.EventSource; export const f = () => new E('/x');`,
      'EventSource',
    ],
    ['a const that is passed on', `const b = globalThis.Buffer; export const f = (run) => run(b);`, 'Buffer'],
    ['a const that is exported', `export const b = globalThis.Buffer;`, 'Buffer'],
    ['a value that is passed on', `export const f = (run) => run(globalThis.Buffer);`, 'Buffer'],
    [
      'the branch without it',
      `const b = globalThis.Buffer; export const f = () => b === undefined ? b.from('a') : 0;`,
      'Buffer',
    ],
    [
      'a question asked in another place',
      `const b = globalThis.Buffer; export const has = b !== undefined; export const f = () => b.from('a');`,
      'Buffer',
    ],
    [
      'a question about another global',
      `export const f = () => typeof globalThis.setImmediate === 'function' ? globalThis.Buffer.from('a') : 0;`,
      'Buffer',
    ],
    ['the partner without a question', `export const f = (t) => globalThis.clearImmediate(t);`, 'clearImmediate'],
    [
      'the partner the other way round',
      `export const f = (g) => typeof globalThis.clearImmediate === 'function' ? globalThis.setImmediate(g) : 0;`,
      'setImmediate',
    ],
    ['an object that nobody sets', `export const r = globalThis.__registry.a;`, '__registry'],
    [
      'an object that is set later',
      `export const r = globalThis.__registry.a; globalThis.__registry = {};`,
      '__registry',
    ],
    [
      'an object that is set in one case',
      `if (Math.random() > 0.5) globalThis.__registry = {}; export const r = globalThis.__registry.a;`,
      '__registry',
    ],
    [
      'a platform name that the app fills in',
      `globalThis.document ??= {}; export const f = () => globalThis.document.createElement('a');`,
      'document',
    ],
  ])('%s', (_, code, name) => {
    expect(refused(code)).toContain(name);
  });
});
