// Conformance tests for BakeNative's WHATWG Console (packages/core/src/web-console.js),
// ported from Bun's console-log.js, console-timeLog.js, console-recursive.js,
// console-table.test.ts, plus full WHATWG Console Standard checks.
import { describe, expect, test } from 'vitest';
import { createConsole, formatConsoleArgs, formatConsoleTable, installWebConsole } from './web-console.js';

function makeRecordingConsole(clockFn?: () => number) {
  const entries: { level: string; text: string }[] = [];
  let cleared = 0;
  const sink = {
    log: (text: string) => entries.push({ level: 'log', text }),
    debug: (text: string) => entries.push({ level: 'debug', text }),
    info: (text: string) => entries.push({ level: 'info', text }),
    warn: (text: string) => entries.push({ level: 'warn', text }),
    error: (text: string) => entries.push({ level: 'error', text }),
    clear: () => {
      cleared++;
    },
  };
  const con = createConsole(sink, clockFn ? { now: clockFn } : undefined);
  return { con, entries, getCleared: () => cleared };
}

describe('formatConsoleArgs: primitives, containers, cycles & specifiers (Bun console-log.js)', () => {
  test('formats primitives, special numbers, symbols, dates, regexes, boxed primitives', () => {
    expect(formatConsoleArgs(['Hello World!'])).toBe('Hello World!');
    expect(formatConsoleArgs([0])).toBe('0');
    expect(formatConsoleArgs([-0])).toBe('-0');
    expect(formatConsoleArgs([123])).toBe('123');
    expect(formatConsoleArgs([-123.567])).toBe('-123.567');
    expect(formatConsoleArgs([true, false, null, undefined])).toBe('true false null undefined');
    expect(formatConsoleArgs([Infinity, -Infinity, NaN])).toBe('Infinity -Infinity NaN');
    expect(formatConsoleArgs([42n])).toBe('42n');
    expect(formatConsoleArgs([Symbol('Symbol Description')])).toBe('Symbol(Symbol Description)');
    expect(formatConsoleArgs([new Date(Math.pow(2, 34) * 56)])).toBe('2000-06-27T02:24:34.304Z');
    expect(formatConsoleArgs([new Date(NaN)])).toBe('Invalid Date');
    expect(formatConsoleArgs([/FooRegex/gi])).toBe('/FooRegex/gi');
    expect(formatConsoleArgs([new String('Hello')])).toBe("[String: 'Hello']");
    expect(formatConsoleArgs([new Number(5)])).toBe('[Number: 5]');
    expect(formatConsoleArgs([new Boolean(true)])).toBe('[Boolean: true]');
    expect(formatConsoleArgs([Object(7n)])).toBe('[BigInt: 7n]');
  });

  test('formats objects, arrays, holes, classes, functions, Promise, TypedArrays, Map, Set, cycles', () => {
    class Foo {}
    class FooWithProp {
      a = 1;
    }
    expect(formatConsoleArgs([{}])).toBe('{}');
    expect(formatConsoleArgs([{ a: '' }])).toBe("{ a: '' }");
    expect(formatConsoleArgs([{ a: 123, b: 456 }])).toBe('{ a: 123, b: 456 }');
    expect(formatConsoleArgs([new Foo()])).toBe('Foo {}');
    expect(formatConsoleArgs([new FooWithProp()])).toBe('FooWithProp { a: 1 }');
    expect(formatConsoleArgs([Foo])).toBe('[class Foo]');
    expect(formatConsoleArgs([function foooo() {}])).toBe('[Function: foooo]');
    expect(formatConsoleArgs([() => {}])).toBe('[Function (anonymous)]');
    expect(formatConsoleArgs([new Promise(() => {})])).toBe('Promise { <pending> }');
    expect(formatConsoleArgs([new Uint8Array([1, 2, 3])])).toBe('Uint8Array(3) [ 1, 2, 3 ]');
    expect(formatConsoleArgs([new Map([['k', 1]])])).toBe("Map(1) { 'k' => 1 }");
    expect(formatConsoleArgs([new Set([1, 'a'])])).toBe("Set(2) { 1, 'a' }");

    // Sparse arrays collapse holes
    const holey = new Array(5);
    holey[1] = 2;
    expect(formatConsoleArgs([holey])).toBe('[ <1 empty item>, 2, <3 empty items> ]');

    // Circular object
    const cyc: any = { foo: { name: 'baz' } };
    cyc.bar = cyc;
    expect(formatConsoleArgs([cyc, 'am'])).toBe("{ foo: { name: 'baz' }, bar: [Circular] } am");

    // Revoked Proxy does not throw
    const rev = Proxy.revocable({ hello: 2 }, {});
    rev.revoke();
    expect(formatConsoleArgs([rev.proxy])).toBe('<Revoked Proxy>');

    // Accessors are not invoked
    let called = 0;
    const withGetter = Object.defineProperty({}, 'secret', {
      get() {
        called++;
        return 1;
      },
      enumerable: true,
    });
    expect(formatConsoleArgs([withGetter])).toBe('{ secret: [Getter] }');
    expect(called).toBe(0);
  });

  test('WHATWG %s, %d, %i, %f, %o, %O, %c, %% format specifiers (Bun console-log.js)', () => {
    expect(
      formatConsoleArgs([
        'String %s should be 2nd word, 456 == %s and percent s %s == %s',
        '123',
        '456',
        '%s',
        'What',
        'okay',
      ]),
    ).toBe('String 123 should be 2nd word, 456 == 456 and percent s %s == What okay');

    expect(formatConsoleArgs(['%s%s without space should work', '123', '456'])).toBe(
      '123456 without space should work',
    );

    // %i and %d integer formatting (WHATWG parseInt semantics)
    expect(
      formatConsoleArgs([
        '| %i | %i | %i | %i | %i | %i |',
        0,
        0.2,
        132.51,
        -42.52,
        4.127888538432189e22,
        -0.0000000000085,
      ]),
    ).toBe('| 0 | 0 | 132 | -42 | 4 | -8 |');

    expect(
      formatConsoleArgs(['| %i | %i | %i | %i | %i | %i |', NaN, Infinity, -Infinity, -0, {}, Symbol.for('magic')]),
    ).toBe('| NaN | NaN | NaN | 0 | NaN | NaN |');

    expect(
      formatConsoleArgs(['| %d | %d | %d | %d | %d | %d |', NaN, Infinity, -Infinity, -0, {}, Symbol.for('magic')]),
    ).toBe('| NaN | NaN | NaN | 0 | NaN | NaN |');

    // %f float formatting (WHATWG parseFloat semantics)
    expect(
      formatConsoleArgs([
        '| %f | %f | %f | %f | %f | %f |',
        0,
        0.2,
        132.51,
        -42.52,
        4.127888538432189e22,
        -0.0000000000085,
      ]),
    ).toBe('| 0 | 0.2 | 132.51 | -42.52 | 4.127888538432189e+22 | -8.5e-12 |');

    expect(
      formatConsoleArgs(['| %f | %f | %f | %f | %f | %f |', NaN, Infinity, -Infinity, -0, {}, Symbol.for('magic')]),
    ).toBe('| NaN | Infinity | -Infinity | 0 | NaN | NaN |');

    // %o / %O object formatting
    expect(formatConsoleArgs(['obj=%o O=%O', { a: 1 }, [2, 3]])).toBe('obj={ a: 1 } O=[ 2, 3 ]');

    // %c strips CSS style argument
    expect(formatConsoleArgs(['Hello %cWorld', 'color: red', 123])).toBe('Hello World 123');

    // Unknown specifier stays literal, %% escapes percent without consuming args
    expect(formatConsoleArgs(['Hello %vWorld', 123])).toBe('Hello %vWorld 123');
    expect(formatConsoleArgs(['Hello %%i %i', 5, 6])).toBe('Hello %i 5 6');
    expect(formatConsoleArgs(['%%d', 1])).toBe('%d 1');
    expect(formatConsoleArgs(['Hello %i %i', 5])).toBe('Hello 5 %i');
    expect(formatConsoleArgs(['trailing %', 1])).toBe('trailing % 1');
  });

  test('Map subclass with recursive logging in .size getter does not recurse (Bun console-recursive.js)', () => {
    const { con, entries } = makeRecordingConsole();
    class MyMap extends Map {
      get size() {
        con.log('inside size');
        return 0;
      }
    }
    const map = new MyMap();
    con.log('map:', map);
    expect(entries).toEqual([{ level: 'log', text: 'map: MyMap(0) {}' }]);
  });

  test('sparse arrays format in O(present elements) with exact empty counts and no double-counting', () => {
    expect(formatConsoleArgs([new Array(1024)])).toBe('[ <1024 empty items> ]');
    const t0 = Date.now();
    expect(formatConsoleArgs([new Array(1e9)])).toBe('[ <1000000000 empty items> ]');
    expect(Date.now() - t0).toBeLessThan(200);

    const mid = new Array(1e9);
    mid[500_000_000] = 'mid';
    expect(formatConsoleArgs([mid])).toBe("[ <500000000 empty items>, 'mid', <499999999 empty items> ]");
  });

  test('%s, %d, %i, %f safely handle Object.create(null) and throwing toString()', () => {
    const nullProto = Object.create(null);
    expect(formatConsoleArgs(['%s', nullProto])).toBe('[Object: null prototype] {}');
    expect(formatConsoleArgs(['%d %i %f', nullProto, nullProto, nullProto])).toBe('NaN NaN NaN');

    const badToString = {
      a: 1,
      toString() {
        throw new Error('boom');
      },
    };
    expect(formatConsoleArgs(['%s', badToString])).toBe('{ a: 1, toString: [Function: toString] }');
    expect(formatConsoleArgs(['%d %f', badToString, badToString])).toBe('NaN NaN');
  });
});

describe('WHATWG Console methods: assert, count, time, group, trace, dir, clear', () => {
  test('log, debug, info, warn, error route to matching sinks', () => {
    const { con, entries } = makeRecordingConsole();
    con.log('a');
    con.debug('b');
    con.info('c');
    con.warn('d');
    con.error('e');
    expect(entries).toEqual([
      { level: 'log', text: 'a' },
      { level: 'debug', text: 'b' },
      { level: 'info', text: 'c' },
      { level: 'warn', text: 'd' },
      { level: 'error', text: 'e' },
    ]);
  });

  test('assert logs only when condition is falsy and supports format specifiers', () => {
    const { con, entries } = makeRecordingConsole();
    con.assert(true, 'should not log');
    con.assert(1, 'still truthy');
    con.assert(false);
    con.assert(false, 'expected %d got %s', 42, 'none');
    con.assert(0, { x: 1 });
    expect(entries).toEqual([
      { level: 'error', text: 'Assertion failed' },
      { level: 'error', text: 'Assertion failed: expected 42 got none' },
      { level: 'error', text: 'Assertion failed { x: 1 }' },
    ]);
  });

  test('count & countReset track per-label counters and warn when missing', () => {
    const { con, entries } = makeRecordingConsole();
    con.count();
    con.count();
    con.count('hits');
    con.countReset('hits');
    con.count('hits');
    con.countReset('missing');
    expect(entries).toEqual([
      { level: 'log', text: 'default: 1' },
      { level: 'log', text: 'default: 2' },
      { level: 'log', text: 'hits: 1' },
      { level: 'log', text: 'hits: 1' },
      { level: 'warn', text: "Count for 'missing' does not exist" },
    ]);
  });

  test('time, timeLog, timeEnd (Bun console-timeLog.js + WHATWG warnings)', () => {
    let clock = 100;
    const { con, entries } = makeRecordingConsole(() => clock);

    con.time('label');
    con.time('label'); // duplicate warns
    clock = 100.25;
    con.timeLog('label');
    clock = 101.5;
    con.timeLog('label', 'Hello World!');
    con.timeLog('label', 'a %s b', 'c', 'd'); // %s is NOT substituted in timeLog per WHATWG
    clock = 112.75;
    con.timeEnd('label');
    con.timeLog('label'); // removed after timeEnd -> warns
    con.timeEnd('missing'); // missing -> warns

    expect(entries).toEqual([
      { level: 'warn', text: "Timer 'label' already exists" },
      { level: 'log', text: 'label: 0.25ms' },
      { level: 'log', text: 'label: 1.5ms Hello World!' },
      { level: 'log', text: 'label: 1.5ms a %s b c d' },
      { level: 'log', text: 'label: 12.75ms' },
      { level: 'warn', text: "Timer 'label' does not exist" },
      { level: 'warn', text: "Timer 'missing' does not exist" },
    ]);
  });

  test('group, groupCollapsed, groupEnd indent nested logs and clamp at depth 0', () => {
    const { con, entries } = makeRecordingConsole();
    con.groupEnd(); // clamped at 0
    con.log('root');
    con.group('outer %d', 1);
    con.log('level 1');
    con.groupCollapsed('inner');
    con.warn('level 2');
    con.groupEnd();
    con.log('back to 1');
    con.groupEnd();
    con.log('back to root');
    expect(entries).toEqual([
      { level: 'log', text: 'root' },
      { level: 'log', text: 'outer 1' },
      { level: 'log', text: '  level 1' },
      { level: 'log', text: '  inner' },
      { level: 'warn', text: '    level 2' },
      { level: 'log', text: '  back to 1' },
      { level: 'log', text: 'back to root' },
    ]);
  });

  test('group handles falsy labels and Unicode/special characters (Bun console-group.fixture.js)', () => {
    const { con, entries } = makeRecordingConsole();
    con.group(null);
    con.group(undefined);
    con.group(0);
    con.group(false);
    con.group('');
    con.log('Inside falsy groups');
    con.groupEnd();
    con.groupEnd();
    con.groupEnd();
    con.groupEnd();
    con.groupEnd();

    con.group('🎉 Unicode!');
    con.log('Inside unicode group');
    con.group('Tab\tNewline\nQuote"Backslash');
    con.log('Special chars');
    con.groupEnd();
    con.groupEnd();

    expect(entries.map((e) => e.text)).toEqual([
      'null',
      '  undefined',
      '    0',
      '      false',
      '        ',
      '          Inside falsy groups',
      '🎉 Unicode!',
      '  Inside unicode group',
      '  Tab\tNewline\n  Quote"Backslash',
      '    Special chars',
    ]);
  });

  test('trace emits Trace header + stack frames', () => {
    const { con, entries } = makeRecordingConsole();
    con.trace();
    con.trace('checkpoint %d', 3);
    expect(entries.length).toBe(2);
    expect(entries[0].text.startsWith('Trace')).toBe(true);
    expect(entries[1].text.startsWith('Trace: checkpoint 3')).toBe(true);
    expect(entries[1].text).toContain('web-console.test.ts');
  });

  test('dir respects depth options (0, -1, 1.2, Infinity, -Infinity, NaN - Bun console-log.js)', () => {
    const { con, entries } = makeRecordingConsole();
    const nested = { 1: { 2: { 3: 3 } } };
    con.dir(nested, { depth: 0 });
    con.dir(nested, { depth: -1 });
    con.dir(nested, { depth: 1.2 });
    con.dir(nested, { depth: Infinity });
    con.dir(nested, { depth: -Infinity });
    con.dir(nested, { depth: NaN });

    expect(entries[0].text).toBe("{ '1': [Object] }");
    expect(entries[1].text).toBe("{ '1': [Object] }");
    expect(entries[2].text).toBe("{ '1': { '2': [Object] } }");
    expect(entries[3].text).toBe("{ '1': { '2': { '3': 3 } } }");
    expect(entries[4].text).toBe("{ '1': [Object] }");
    expect(entries[5].text).toBe("{ '1': [Object] }");
  });

  test('clear resets group depth and invokes sink.clear', () => {
    const { con, entries, getCleared } = makeRecordingConsole();
    con.group('g');
    con.clear();
    con.log('after clear');
    expect(getCleared()).toBe(1);
    expect(entries).toEqual([
      { level: 'log', text: 'g' },
      { level: 'log', text: 'after clear' },
    ]);
  });
});

describe('console.table (Bun console-table.test.ts)', () => {
  test('throws when second arg is invalid and falls back to log for primitives', () => {
    const { con, entries } = makeRecordingConsole();
    expect(() => con.table({})).not.toThrow();
    expect(() => con.table({}, [])).not.toThrow();
    expect(() => con.table({}, 'invalid' as any)).toThrow(TypeError);

    con.table(42);
    con.table('bun');
    expect(entries[entries.length - 2].text).toBe('42');
    expect(entries[entries.length - 1].text).toBe('bun');
  });

  test('formats array of objects, mixed columns, properties filter, Set, Map, and Headers', () => {
    const t1 = formatConsoleTable([
      { a: 1, b: 'x' },
      { b: 'y', c: true },
    ])!;
    expect(t1).toContain('(index)');
    expect(t1).toContain('│ a');
    expect(t1).toContain('│ b');
    expect(t1).toContain('│ c');
    expect(t1).toContain("'x'");
    expect(t1).toContain('true');

    // Properties filter orders and restricts columns
    const t2 = formatConsoleTable([{ a: 42, b: 'bun' }], ['b', 'a'])!;
    expect(t2.indexOf('b')).toBeLessThan(t2.indexOf('a'));

    // Set & Map
    const tSet = formatConsoleTable(new Set([42, 'bun']))!;
    expect(tSet).toContain('Values');
    expect(tSet).toContain('42');
    expect(tSet).toContain("'bun'");

    const tMap = formatConsoleTable(
      new Map<any, any>([
        ['a', 42],
        ['b', 'bun'],
      ]),
    )!;
    expect(tMap).toContain('Key');
    expect(tMap).toContain('Values');
    expect(tMap).toContain("'a'");
    expect(tMap).toContain('42');

    // Headers
    const tHeaders = formatConsoleTable(
      new Headers([
        ['abc', 'bun'],
        ['potato', 'tomato'],
      ]),
    )!;
    expect(tHeaders).toContain('abc');
    expect(tHeaders).toContain("'bun'");
  });

  test('reads each cell, getter, Proxy [[Get]], and generator EXACTLY ONCE (Bun console-table.test.ts)', () => {
    let calls1 = 0;
    const row = {};
    Object.defineProperty(row, 'x', { get: () => ++calls1, enumerable: true });
    const out1 = formatConsoleTable([row])!;
    expect(calls1).toBe(1);
    expect(out1).toContain('│ 0       │ 1 │');

    let calls2 = 0;
    const row2 = {};
    Object.defineProperty(row2, 'x', { get: () => ++calls2, enumerable: true });
    const out2 = formatConsoleTable([row2], ['x'])!;
    expect(calls2).toBe(1);
    expect(out2).toContain('│ 0       │ 1 │');

    // Generator consumed once
    function* rows() {
      yield { a: 1 };
      yield { a: 2 };
    }
    const outGen = formatConsoleTable(rows())!;
    expect(outGen).toContain('│ 0       │ 1 │');
    expect(outGen).toContain('│ 1       │ 2 │');

    // Proxy row renders the [[Get]] value
    const proxyRow = new Proxy({ x: 'FROM_TARGET' }, { get: () => 'FROM_GET' });
    const outProxy = formatConsoleTable([proxyRow])!;
    expect(outProxy).toContain("'FROM_GET'");
    expect(outProxy).not.toContain('FROM_TARGET');
  });

  test('strips ANSI escape codes when aligning columns', () => {
    const red = (s: string) => `\u001b[31m${s}\u001b[39m`;
    const table = formatConsoleTable({ [red('hi')]: red('val') })!;
    const lines = table.split('\n');
    const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');
    const widths = lines.map((l) => stripAnsi(l).length);
    expect(new Set(widths).size).toBe(1);
  });

  test('table edge cases: single-line Error cells, non-tabular built-ins fallback, Values filter, revoked Proxy, own props only', () => {
    // 1. Error cells stay single-line (no multiline stack trace breaking box borders)
    const errTable = formatConsoleTable([{ err: new Error('cell boom') }])!;
    const errLines = errTable.split('\n');
    expect(errLines.length).toBe(5);
    expect(errTable).toContain('[Error: cell boom]');
    expect(new Set(errLines.map((l) => l.length)).size).toBe(1);

    // 2. Non-tabular built-ins return null and fall back to console.log
    for (const val of [new Date(0), /abc/g, new Error('top'), new Promise(() => {}), new WeakMap(), new WeakSet()]) {
      expect(formatConsoleTable(val)).toBeNull();
    }
    const { con, entries } = makeRecordingConsole();
    con.table(new Date(0));
    con.table(/abc/g);
    expect(entries.map((e) => e.text)).toEqual(['1970-01-01T00:00:00.000Z', '/abc/g']);

    // 3. properties: ['Values'] populates Values column for arrays/maps of primitives
    const valTable = formatConsoleTable([10, 20, 30], ['Values'])!;
    expect(valTable).toContain('Values');
    expect(valTable).toContain('10');
    expect(valTable).toContain('20');
    expect(valTable).toContain('30');

    // 4. Revoked Proxy never crashes (top-level, row, or cell)
    const rev = Proxy.revocable({ a: 1 }, {});
    rev.revoke();
    expect(formatConsoleTable(rev.proxy)).toBeNull();
    const rowRevTable = formatConsoleTable([rev.proxy])!;
    expect(rowRevTable).toContain('<Revoked Proxy>');
    const cellRevTable = formatConsoleTable([{ p: rev.proxy }])!;
    expect(cellRevTable).toContain('<Revoked Proxy>');

    // 5. properties filter uses own properties only (no inherited prototype properties like toString)
    const proto = { inherited: 'NO' };
    const row = Object.assign(Object.create(proto), { own: 'YES' });
    const ownTable = formatConsoleTable([row], ['own', 'inherited', 'toString'])!;
    expect(ownTable).toContain("'YES'");
    expect(ownTable).not.toContain('NO');
    expect(ownTable).not.toContain('[Function: toString]');
  });
});

describe('installWebConsole', () => {
  test('preserves native sink methods, installs all WHATWG methods, and is idempotent', () => {
    const logOut: string[] = [];
    const errOut: string[] = [];
    const warnOut: string[] = [];
    const g: Record<string, any> = {
      performance: { now: () => 50 },
      console: {
        log(msg: string) {
          logOut.push(msg);
        },
        error(msg: string) {
          errOut.push(msg);
        },
        warn(msg: string) {
          warnOut.push(msg);
        },
      },
    };
    const origObj = g.console;
    const installed = installWebConsole(g);
    expect(installed).toBe(origObj);
    // Calling a second time does not double-wrap
    expect(installWebConsole(g)).toBe(origObj);

    g.console.log('hi %s %d', 'bake', 42);
    g.console.assert(false, 'boom');
    g.console.count('x');
    g.console.countReset('missing');

    expect(logOut).toEqual(['hi bake 42', 'x: 1']);
    expect(errOut).toEqual(['Assertion failed: boom']);
    expect(warnOut).toEqual(["Count for 'missing' does not exist"]);
  });
});
