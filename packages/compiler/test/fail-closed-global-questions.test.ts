// A question whether a global exists is no use of it: `globalThis.X` gives undefined for a name nobody set (ECMAScript
// OrdinaryGet), so the build refuses the use that no question protects, and not the question.
import { parseSync } from '@tsrx/oxc/parser';
import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalIssues } from '../src/fail-closed/globals.ts';
import { freeReferences } from '../src/fail-closed/scope.ts';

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
    [
      'a function that is created behind the test',
      `var b = globalThis.Buffer; function f(on) { if (b) { on('x', () => b.from(1)); } } console.log(f);`,
    ],
    [
      'a function that is created behind the test of the member',
      `export function f(on) { if (globalThis.Buffer) { on('x', () => globalThis.Buffer.from(1)); } }`,
    ],
    [
      'a test in another function than the read',
      `var b = globalThis.Buffer; function f(x) { return b ? b.from(x) : x; } console.log(f);`,
    ],
    [
      'a test that a variable keeps',
      `var b = globalThis.Buffer; var has = typeof b === 'function'; var f = (x) => has ? b.from(x) : x; console.log(f);`,
    ],
    [
      'a test of a member of the variable',
      `function f() { const p = globalThis.process; if (typeof p?.cwd !== 'function') throw new Error(); return p; } f();`,
    ],
    [
      'a variable that another one takes over',
      `var b = globalThis.Buffer; var c = b; var f = (x) => c ? c.from(x) : x; console.log(f);`,
    ],
    [
      'a variable that the bundle writes when the module runs',
      `var b; var init = () => { b = globalThis.Buffer; }; var f = (x) => b ? b.from(x) : x; init(); console.log(f);`,
    ],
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
      'an object that is set behind an operator',
      `globalThis.__r || (globalThis.__r = {}); console.log(globalThis.__r.a);`,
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
    [
      'a function before the write that asks nothing',
      `function f() { return b.from('a'); } var b = globalThis.Buffer; console.log(f);`,
      'Buffer',
    ],
    [
      'a typeof in another place',
      `var b = globalThis.Buffer; var has = typeof b === 'function'; var f = () => b.from('a'); console.log(has, f);`,
      'Buffer',
    ],
    [
      'a variable that holds globalThis',
      `var g = globalThis; var f = () => g.Buffer.from('a'); console.log(f);`,
      'Buffer',
    ],
    ['a variable that another one takes over', `var b = globalThis.Buffer; var c = b; c.from('a');`, 'Buffer'],
    ['a shadowed variable that is tested', `var b = globalThis.Buffer; var f = (b) => b && 1; b.from(f);`, 'Buffer'],
    ['a write whose value is used at once', `var b; (b = globalThis.Buffer).from('a');`, 'Buffer'],
    [
      'a value a catch lets through',
      `var x; try { x = globalThis.Buffer; } catch {} export const f = () => x.from('a');`,
      'Buffer',
    ],
    ['a pattern without a test', `var { Buffer: b } = globalThis; b.from('a');`, 'Buffer'],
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
      'an object that a function declared earlier reads',
      `function f() { return globalThis.__registry.a; } globalThis.__registry = {}; console.log(f);`,
      '__registry',
    ],
    ['an object that is set to nothing', `globalThis.__registry = undefined; globalThis.__registry.a;`, '__registry'],
    ['an object that is set in a loop', `for (const x of [1]) { globalThis.__r = { x }; } globalThis.__r.a;`, '__r'],
    ['an object that is set in a try', `try { globalThis.__r = {}; } catch {} globalThis.__r.a;`, '__r'],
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

test('an Octane code block with functions in what it renders', () => {
  const { program } = parseSync(
    'App.tsrx',
    `const b = globalThis.Buffer;
     export function App() @{
       const label = 'a';
       <view onPress={() => { const c = label; if (b) b.from(c); }}>
         <text onPress={function named() { return EventSource; }}>{label}</text>
       </view>
     }`,
  );
  expect(JSON.stringify(program)).toContain('"JSXCodeBlock"');
  const unguarded = freeReferences(program).filter((r) => !r.guarded && r.name !== 'globalThis');
  expect(unguarded.map((r) => r.name)).toEqual(['EventSource']);
});

// Known limits: the check does not see these, and they crash when they run.
describe('what the check does not find', () => {
  test.each([
    ['a delete between the set and the use', `globalThis.__r = {}; delete globalThis.__r; globalThis.__r.a;`],
    ['undefined between the set and the use', `globalThis.__r = {}; globalThis.__r = undefined; globalThis.__r.a;`],
    [
      'a call before the set of a function that is declared after it',
      `f(); globalThis.__r = {}; function f() { return globalThis.__r.a; }`,
    ],
  ])('%s', (_, code) => {
    expect(refused(code)).toEqual([]);
  });
});

describe('the message of a refusal names the question that would make it build', () => {
  const message = (code: string): string => globalIssues(parseAst(code))[0].message;
  test('a member', () => {
    expect(message('globalThis.Buffer.from(1)')).toContain("test it first: `typeof globalThis.Buffer !== 'undefined'`");
  });
  test('a bare name that the support list does not know', () => {
    expect(message('new ReadableStream()')).toContain("test it first: `typeof ReadableStream !== 'undefined'`");
  });
  test('a variable', () => {
    const text = message('const b = globalThis.Buffer; b.from(1)');
    expect(text).toContain("test it where the variable is used: `typeof globalThis.Buffer !== 'undefined'`");
  });
});
