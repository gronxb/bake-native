// For every global that native does not have, a read that a function returns is accepted if and only if the check can
// follow every use of the function, and every use of each result is one that is accepted for a variable. The same
// holds for a value that is handed to a parameter of such a function.
import { parseSync } from '@tsrx/oxc/parser';
import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';

const refused = (code: string): string[] => globalIssues(parseAst(code)).map((i) => i.subject);

describe('a value that a function hands on builds when every use asks for it', () => {
  test.each([
    // pele 1.8.0, dist/pele.js.
    [
      'the text of a library, as the bundle writes it',
      `function fontSet() { let e = globalThis; return e.document?.fonts ?? e.fonts; }
       function ready(e, n, r) { try { return e?.check(n, r) ?? true; } catch { return true; } }
       function measurer(t) {
         let i = fontSet()?.size;
         return { width(a) { let h = fontSet(); h?.size !== i && (i = h?.size, t.clear()); return ready(h, a, 'x'); } };
       }
       console.log(measurer(new Map()));`,
    ],
    [
      'the same text minified',
      `function z(){let e=globalThis;return e.document?.fonts??e.fonts}function B(e,n,r){try{return e?.check(n,r)??!0}catch{return!0}}function N(t){let o=z()?.size;return{width(a){let h=z();h?.size!==o&&(o=h?.size,t.clear());return B(h,a,"x")}}}console.log(N(new Map));`,
    ],
    ['an arrow function', `const f = () => globalThis.fonts; console.log(f()?.size);`],
    ['a call before the function', `console.log(f()?.size); function f() { return globalThis.fonts; }`],
    ['a result in a variable', `const f = () => globalThis.fonts; const g = f(); if (g) g.add(1);`],
    [
      'a result behind an early return',
      `const f = () => globalThis.fonts; console.log(() => { const g = f(); if (!g) return 0; return g.size; });`,
    ],
    [
      'a result behind typeof',
      `const f = () => globalThis.fonts; const g = f(); if (typeof g !== 'undefined') g.add(1);`,
    ],
    ['a result behind a comparison', `const f = () => globalThis.fonts; const g = f(); if (g != null) g.add(1);`],
    [
      'a result that a second variable takes over',
      `const f = () => globalThis.fonts; const g = f(), h = g; h?.add(1);`,
    ],
    ['a variable that is returned', `function f() { const v = globalThis.fonts; return v; } f()?.add(1);`],
    ['one of two returns', `function f(a) { if (a) return globalThis.fonts; return null; } f(1)?.add(1);`],
    ['a branch of the returned value', `const f = (a) => (a ? globalThis.fonts : null); f(1)?.add(1);`],
    ['a function that returns the result of another', `const f = () => globalThis.fonts, g = () => f(); g()?.add(1);`],
    [
      'a test of the global around the call',
      `const f = () => globalThis.fonts; if (typeof globalThis.fonts !== 'undefined') f().add(1);`,
    ],
    ['a result that nobody uses', `const f = () => globalThis.fonts; f();`],
    ['a parameter', `function k(e) { return e?.size; } console.log(k(globalThis.fonts));`],
    ['a parameter behind a test', `const k = (e) => { if (e) e.add(1); }; k(globalThis.fonts);`],
    ['a parameter that a function inside reads', `const k = (e) => () => e?.size; console.log(k(globalThis.fonts));`],
    [
      'a parameter that comes back as the result',
      `const k = (e) => e; const g = k(globalThis.fonts); console.log(g?.size);`,
    ],
    ['a name of the support list', `const f = () => globalThis.localStorage; f()?.getItem('a');`],
  ])('%s', (_, code) => {
    expect(refused(code)).toEqual([]);
  });
});

describe('a use without a question stays refused', () => {
  test.each([
    ['one unsafe caller among safe ones', `const f = () => globalThis.fonts; f()?.size; f().add(1); f()?.has(1);`],
    ['a result in a variable', `const f = () => globalThis.fonts; const g = f(); g.add(1);`],
    ['the branch without it', `const f = () => globalThis.fonts; const g = f(); if (!g) g.add(1);`],
    ['a question about another result', `const f = () => globalThis.fonts; const g = f(), h = f(); if (g) h.add(1);`],
    ['a question about the call itself', `const f = () => globalThis.fonts; if (f()) f().add(1);`],
    ['through a second function', `const f = () => globalThis.fonts, g = () => f(); g().add(1);`],
    ['a parameter', `function k(e) { return e.size; } console.log(k(globalThis.fonts));`],
    ['a parameter that is written again', `function k(e) { e = e; return e?.size; } console.log(k(globalThis.fonts));`],
    ['another parameter that is tested', `const k = (a, b) => a && b.size; console.log(k(1, globalThis.fonts));`],
    ['a parameter that a second function uses', `const u = (x) => x.size, k = (e) => u(e); k(globalThis.fonts);`],
    ['a result that is destructured', `const f = () => globalThis.fonts; const { size } = f(); console.log(size);`],
  ])('%s', (_, code) => {
    expect(refused(code)).toEqual(['fonts']);
  });
});

describe('a function that the check cannot follow stays refused', () => {
  const f = `const f = () => globalThis.fonts;`;
  test.each([
    ['an export', `export function f() { return globalThis.fonts; } f()?.size;`],
    ['an export of a variable', `export const f = () => globalThis.fonts; f()?.size;`],
    ['an export by name', `${f} f()?.size; export { f };`],
    ['the default export', `export default function f() { return globalThis.fonts; }`],
    ['a value on an object', `${f} f()?.size; console.log({ f });`],
    ['a value that is passed on', `${f} f()?.size; console.log(f);`],
    ['a value in another variable', `${f} const g = f; g()?.size;`],
    ['a second write', `var f = () => globalThis.fonts; f()?.size; f = () => null;`],
    ['a constructor', `function f() { return globalThis.fonts; } f()?.size; new f();`],
    ['call, apply and bind', `${f} f.call(null)?.size; f.apply(null)?.size; f.bind(null)()?.size;`],
    ['a template tag', `${f} f\`a\`?.size;`],
    ['an async function', `async function f() { return globalThis.fonts; } f()?.size;`],
    ['a generator', `function* f() { return globalThis.fonts; } f()?.size;`],
    ['a getter', `const o = { get f() { return globalThis.fonts; } }; o.f?.size;`],
    ['a method', `const o = { f() { return globalThis.fonts; } }; o.f()?.size;`],
    ['a function that calls itself', `function f(n) { return n ? f(n - 1) : globalThis.fonts; } f(1)?.size;`],
    [
      'two functions that call each other',
      `function f(n) { return n ? g(n) : globalThis.fonts; } function g(n) { return f(n - 1); } f(1)?.size;`,
    ],
    ['arguments', `function k(e) { arguments[0].size; return e?.size; } k(globalThis.fonts);`],
    ['arguments in an arrow function', `function k(e) { return () => arguments[0].size; } k(globalThis.fonts);`],
    ['new.target', `function f() { return new.target ? {} : globalThis.fonts; } f()?.size;`],
    ['a default', `const k = (e = 1) => e?.size; k(globalThis.fonts);`],
    ['a rest parameter', `const k = (...e) => e?.size; k(globalThis.fonts);`],
    ['a pattern', `const k = ({ size }) => size; k(globalThis.fonts);`],
    ['a spread before the value', `const k = (a, b) => b?.size; k(...[1], globalThis.fonts);`],
    ['more values than parameters', `const k = (a) => a?.size; k(1, globalThis.fonts);`],
    ['a function that is called at once', `(() => globalThis.fonts)()?.size;`],
    ['a callback', `[1].map(() => globalThis.fonts)[0]?.size;`],
    ['eval', `${f} f()?.size; eval('f().size');`],
  ])('%s', (_, code) => {
    expect(refused(code)).toContain('fonts');
  });

  test('a component of Octane or React source', () => {
    const code = `const F = () => globalThis.fonts; F()?.size; const view = <F />;`;
    expect(globalIssues(parseSync('a.jsx', code).program).map((i) => i.subject)).toContain('fonts');
  });
  test('with', () => {
    const code = `var f = function () { return globalThis.fonts; }; with (o) { f()?.size; }`;
    expect(globalIssues(parseSync('a.cjs', code, { sourceType: 'script' }).program).map((i) => i.subject)).toContain(
      'fonts',
    );
  });
});

describe('the message stands where the author can repair it', () => {
  const finding = (code: string) => {
    const [i] = globalIssues(parseAst(code));
    return { at: code.slice(i.start), message: i.message };
  };
  test('the caller that asks nothing', () => {
    const { at, message } = finding(`const f = () => globalThis.fonts; f()?.size; f().add(1);`);
    expect(at).toBe('f().add(1);');
    expect(message).toBe(
      '`f()` returns `globalThis.fonts`, which is undefined on native targets, and it is used here without a check. ' +
        'Instead: `f()?.add`, or test the result first (global-unknown).',
    );
  });
  test('the variable that holds the result', () => {
    const { at, message } = finding(`const f = () => globalThis.fonts; const g = f(); g.add(1);`);
    expect(at).toBe('g.add(1);');
    expect(message).toContain('Instead: `g?.add`, or test the result first');
  });
  test('the parameter', () => {
    const { at, message } = finding(`const k = (e) => e.size; k(globalThis.fonts);`);
    expect(at).toBe('e.size; k(globalThis.fonts);');
    expect(message).toBe(
      '`k()` is called with `globalThis.fonts`, which is undefined on native targets, and it is used here without a ' +
        'check. Instead: `e?.size`, or test the value first (global-unknown).',
    );
  });
  test('the read, when the callers cannot be followed', () => {
    const { at, message } = finding(`export const f = () => globalThis.fonts;`);
    expect(at).toBe('fonts;');
    expect(message).toBe(
      'This function returns `globalThis.fonts`, which is undefined on native targets, and its callers cannot all be ' +
        'checked here. Instead: return `globalThis.fonts ?? null` and test the result where you use it, or branch on ' +
        'import.meta.env.BAKE_TARGET (global-unknown).',
    );
  });
  test('a caller in code that never runs', () => {
    const code = (shown: boolean): string =>
      `function universalIf(c, t) { if (c) t(); }
       const f = () => globalThis.fonts; f()?.size; universalIf(${shown}, () => f().add(1));`;
    expect(refused(code(false))).toEqual([]);
    expect(refused(code(true))).toEqual(['fonts']);
  });
});

// The check follows functions only in a program that hands on a property of the global object.
describe('every way to write the global object counts', () => {
  test.each([
    ['a cast', 'const f = () => (globalThis as any).fonts; f()?.add(1);'],
    ['a non-null mark', 'const f = () => globalThis!.fonts; f()?.add(1);'],
    ['parentheses', 'const f = () => (globalThis).fonts; f()?.add(1);'],
    ['a question mark', 'const v = globalThis?.fonts; const f = () => v; f()?.add(1);'],
  ])('%s', (_, code) => {
    const issues = (text: string) => globalIssues(parseSync('a.ts', text).program).map((i) => i.subject);
    expect(issues(code)).toEqual([]);
    expect(issues(code.replace('f()?.add', 'f().add'))).toEqual(['fonts']);
  });
});
