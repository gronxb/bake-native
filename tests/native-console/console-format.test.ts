// The terminal formatter every native Hermes console uses (native/jsi/bake_console_format.h),
// evaluated here from the header's own source. The bake-jsi tests check the native wiring.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const header = readFileSync(fileURLToPath(new URL('../../native/jsi/bake_console_format.h', import.meta.url)), 'utf8');
const source = header.slice(header.indexOf('R"JS(') + 5, header.indexOf(')JS"'));

function load(): (value: unknown) => string {
  const scope: Record<string, unknown> = {};
  new Function('globalThis', source)(scope);
  return scope.__bakeConsoleInspect as (value: unknown) => string;
}
const inspect = load();

describe('native console formatter', () => {
  test('stays under the MSVC string literal limit', () => {
    expect(Buffer.byteLength(source)).toBeLessThan(16_000);
  });

  test('top-level strings pass through unchanged and uncapped', () => {
    const protocol = '\u0001bake:dev ' + JSON.stringify({ type: 'cdpConsole', blob: 'x'.repeat(380_000) });
    expect(inspect(protocol)).toBe(protocol);
    expect(inspect("it's\n")).toBe("it's\n");
  });

  test('primitives print like node', () => {
    expect([1234567, 0.1, -0, NaN, 10n, null, undefined, true, Symbol('s')].map(inspect)).toEqual([
      '1234567',
      '0.1',
      '-0',
      'NaN',
      '10n',
      'null',
      'undefined',
      'true',
      'Symbol(s)',
    ]);
  });

  test('plain objects and arrays print their contents', () => {
    expect(inspect({ digest: 'ab12', rounds: 3 })).toBe("{ digest: 'ab12', rounds: 3 }");
    expect(inspect({})).toBe('{}');
    expect(inspect([])).toBe('[]');
    expect(inspect({ 'a-b': 1, [Symbol('k')]: 2 })).toBe("{ 'a-b': 1, [Symbol(k)]: 2 }");
    expect(inspect({ s: "it's\n\u0001" })).toBe("{ s: 'it\\'s\\n\\x01' }");
    expect(inspect([1, , , 4])).toBe('[ 1, <2 empty items>, 4 ]');
    expect(inspect(Object.assign([1], { extra: true }))).toBe('[ 1, extra: true ]');
  });

  test('nesting is capped at depth 2', () => {
    expect(inspect([1, 'x', [2, [3, [4]]]])).toBe("[ 1, 'x', [ 2, [ 3, [Array] ] ] ]");
    expect(inspect({ a: { b: { c: { d: 1 } } } })).toBe('{ a: { b: { c: [Object] } } }');
  });

  test('cycles print as [Circular], shared references do not', () => {
    const c: Record<string, unknown> = { name: 'c' };
    c.self = c;
    expect(inspect(c)).toBe("{ name: 'c', self: [Circular] }");
    const shared = { n: 1 };
    expect(inspect([shared, shared])).toBe('[ { n: 1 }, { n: 1 } ]');
  });

  test('accessors are shown, never run', () => {
    let ran = false;
    const o = {
      get g() {
        ran = true;
        return 1;
      },
      set s(_v: number) {},
      get gs() {
        return 1;
      },
      set gs(_v: number) {},
    };
    expect(inspect(o)).toBe('{ g: [Getter], s: [Setter], gs: [Getter/Setter] }');
    expect(ran).toBe(false);
  });

  test('errors print their stack at the top and a short form when nested', () => {
    const e = new Error('boom');
    expect(inspect(e)).toBe(e.stack);
    expect(inspect({ e })).toBe('{ e: [Error: boom] }');
    expect(inspect(Object.assign(new TypeError('bad'), { code: 'E_BAD' }))).toMatch(
      /^TypeError: bad\n[\s\S]* \{ code: 'E_BAD' \}$/,
    );
    const noStack = new RangeError('r');
    Object.defineProperty(noStack, 'stack', { value: undefined });
    expect(inspect(noStack)).toBe('[RangeError: r]');
  });

  test('built-in types', () => {
    expect(inspect(new Map([['k', { v: 1 }]]))).toBe("Map(1) { 'k' => { v: 1 } }");
    expect(inspect(new Set([true]))).toBe('Set(1) { true }');
    expect(inspect(new Map())).toBe('Map(0) {}');
    expect(inspect(new Date(0))).toBe('1970-01-01T00:00:00.000Z');
    expect(inspect(new Date(NaN))).toBe('Invalid Date');
    expect(inspect(/a+b/gi)).toBe('/a+b/gi');
    expect(inspect(new Uint8Array([1, 2, 3]))).toBe('Uint8Array(3) [ 1, 2, 3 ]');
    expect(inspect(new ArrayBuffer(8))).toBe('ArrayBuffer { byteLength: 8 }');
    expect(inspect(Promise.resolve(1))).toBe('Promise { <unknown> }');
    expect(inspect(new WeakMap())).toBe('WeakMap { <items unknown> }');
    expect(inspect(Object(3))).toBe('[Number: 3]');
    expect(inspect(Object('s'))).toBe("[String: 's']");
  });

  test('URL and URLSearchParams show what they hold', () => {
    expect(inspect(new URL('https://bake.dev/a?b=1'))).toBe("URL { href: 'https://bake.dev/a?b=1' }");
    expect(inspect(new URLSearchParams('a=1&a=2'))).toBe("URLSearchParams { 'a' => '1', 'a' => '2' }");
    expect(inspect(new URLSearchParams())).toBe('URLSearchParams {}');
  });

  test('functions, classes and null prototypes', () => {
    function named() {}
    expect(inspect(named)).toBe('[Function: named]');
    expect(inspect(Object.assign(() => {}, { a: 1 }))).toBe('[Function (anonymous)] { a: 1 }');
    class Point {
      x = 1;
    }
    expect(inspect(new Point())).toBe('Point { x: 1 }');
    expect(inspect(Object.assign(Object.create(null), { a: 1 }))).toBe('[Object: null prototype] { a: 1 }');
  });

  test('output is bounded', () => {
    expect(inspect(Array.from({ length: 150 }, (_, i) => i))).toMatch(/, 99, \.\.\. 50 more items \]$/);
    const wide = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, i]));
    expect(inspect(wide)).toMatch(/k99: 99, \.\.\. 1 more property \}$/);
    expect(inspect({ s: 'y'.repeat(10_005) })).toBe(`{ s: '${'y'.repeat(10_000)}'... 5 more characters }`);
    const huge = Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => 'z'.repeat(100)));
    const out = inspect(huge);
    expect(out.length).toBeLessThanOrEqual(16_384 + 30);
    expect(out).toMatch(/\.\.\.( \d+ more characters)?$|\.\.\. \]$/);
  });

  test('values that throw while inspected do not break the log', () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('trap');
        },
      },
    );
    expect(inspect(hostile)).toBe('[object Object]');
    expect(inspect({ inner: hostile })).toBe('{ inner: [Uninspectable] }');
  });

  test('installing twice keeps the first formatter', () => {
    const scope: Record<string, unknown> = {};
    new Function('globalThis', source)(scope);
    const first = scope.__bakeConsoleInspect;
    new Function('globalThis', source)(scope);
    expect(scope.__bakeConsoleInspect).toBe(first);
    expect(Object.keys(scope)).toEqual([]);
  });
});
