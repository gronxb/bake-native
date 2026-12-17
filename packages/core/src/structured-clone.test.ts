// Conformance tests for BakeNative's structuredClone (packages/core/src/structured-clone.js),
// ported from Bun's structured-clone.test.ts, structuredClone-classes.test.ts,
// structured-clone-fastpath.test.ts, and structured-clone-blob-file.test.ts.
import { describe, expect, test } from 'vitest';
import { DOMExceptionPolyfill } from './dom-exception.js';
import { installStructuredClone, structuredClone as bakeStructuredClone } from './structured-clone.js';

describe('structuredClone: argument validation & installer', () => {
  test('throws TypeError when called with 0 arguments', () => {
    expect(() => (bakeStructuredClone as unknown as () => unknown)()).toThrow(TypeError);
  });

  test('installStructuredClone installs on sandbox global and respects force', () => {
    const g: Record<string, any> = {};
    const installed = installStructuredClone(g);
    expect(typeof g.structuredClone).toBe('function');
    expect(g.structuredClone).toBe(installed);
    expect(g.DOMException).toBe(DOMExceptionPolyfill);
    expect(g.structuredClone({ a: 1 })).toEqual({ a: 1 });
    expect(() => g.structuredClone()).toThrow(TypeError);

    // Existing structuredClone kept unless force: true
    const sentinel = () => 'custom';
    const g2: Record<string, any> = { structuredClone: sentinel };
    expect(installStructuredClone(g2)).toBe(sentinel);
    expect(g2.structuredClone).toBe(sentinel);

    const forced = installStructuredClone(g2, { force: true });
    expect(forced).not.toBe(sentinel);
    expect(g2.structuredClone({ x: 2 })).toEqual({ x: 2 });
  });

  test('sandbox without native DOMException throws DOMExceptionPolyfill DataCloneError (code 25)', () => {
    const g: Record<string, any> = {};
    installStructuredClone(g);
    let err: any;
    try {
      g.structuredClone(() => {});
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DOMExceptionPolyfill);
    expect(err.name).toBe('DataCloneError');
    expect(err.code).toBe(25);
  });
});

describe('structuredClone: primitives (Bun structured-clone.test.ts)', () => {
  const primitiveCases: { description: string; value: unknown }[] = [
    { description: 'primitive undefined', value: undefined },
    { description: 'primitive null', value: null },
    { description: 'primitive true', value: true },
    { description: 'primitive false', value: false },
    { description: 'primitive string, empty string', value: '' },
    { description: 'primitive string, lone high surrogate', value: '\uD800' },
    { description: 'primitive string, lone low surrogate', value: '\uDC00' },
    { description: 'primitive string, NUL', value: '\u0000' },
    { description: 'primitive string, astral character', value: '\uDBFF\uDFFD' },
    { description: 'primitive number, 0.2', value: 0.2 },
    { description: 'primitive number, 0', value: 0 },
    { description: 'primitive number, -0', value: -0 },
    { description: 'primitive number, NaN', value: NaN },
    { description: 'primitive number, Infinity', value: Infinity },
    { description: 'primitive number, -Infinity', value: -Infinity },
    { description: 'primitive number, 9007199254740992', value: 9007199254740992 },
    { description: 'primitive number, -9007199254740992', value: -9007199254740992 },
    { description: 'primitive number, 9007199254740994', value: 9007199254740994 },
    { description: 'primitive number, -9007199254740994', value: -9007199254740994 },
    { description: 'primitive BigInt, 0n', value: 0n },
    { description: 'primitive BigInt, -0n', value: -0n },
    { description: 'primitive BigInt, -9007199254740994000n', value: -9007199254740994000n },
    {
      description: 'primitive BigInt, very large negative',
      value: -9007199254740994000900719925474099400090071992547409940009007199254740994000n,
    },
  ];

  for (const { description, value } of primitiveCases) {
    test(description, () => {
      const cloned = bakeStructuredClone(value);
      expect(Object.is(cloned, value)).toBe(true);
    });
  }
});

describe('structuredClone: containers, boxed primitives, Date, RegExp, Map, Set', () => {
  test('Array with primitives', () => {
    const input = [
      undefined,
      null,
      true,
      false,
      '',
      '\uD800',
      '\uDC00',
      '\u0000',
      '\uDBFF\uDFFD',
      0.2,
      0,
      -0,
      NaN,
      Infinity,
      -Infinity,
      9007199254740992,
      -9007199254740992,
      9007199254740994,
      -9007199254740994,
      -12n,
      -0n,
      0n,
    ];
    const cloned = bakeStructuredClone(input);
    expect(cloned).toBeInstanceOf(Array);
    expect(cloned).not.toBe(input);
    expect(cloned.length).toBe(input.length);
    for (let i = 0; i < input.length; i++) {
      expect(Object.is(cloned[i], input[i])).toBe(true);
    }
  });

  test('Object with primitives', () => {
    const input: Record<string, unknown> = {
      undefined: undefined,
      null: null,
      true: true,
      false: false,
      empty: '',
      'high surrogate': '\uD800',
      'low surrogate': '\uDC00',
      nul: '\u0000',
      astral: '\uDBFF\uDFFD',
      '0.2': 0.2,
      '0': 0,
      '-0': -0,
      NaN: NaN,
      Infinity: Infinity,
      '-Infinity': -Infinity,
      '-12n': -12n,
      '0n': 0n,
    };
    const cloned = bakeStructuredClone(input);
    expect(cloned).toBeInstanceOf(Object);
    expect(cloned).not.toBeInstanceOf(Array);
    expect(cloned).not.toBe(input);
    for (const k of Object.keys(input)) {
      expect(Object.is(cloned[k], input[k])).toBe(true);
    }
  });

  test('boxed primitives (Boolean, Number, String, BigInt)', () => {
    const bTrue = new Boolean(true);
    const bFalse = new Boolean(false);
    const num = new Number(-0);
    const numNaN = new Number(NaN);
    const str = new String('hello 中');
    const bi = Object(-(2n ** 64n));

    const cloned = bakeStructuredClone({ bTrue, bFalse, num, numNaN, str, bi });
    expect(cloned.bTrue).toBeInstanceOf(Boolean);
    expect(cloned.bTrue).not.toBe(bTrue);
    expect(cloned.bTrue.valueOf()).toBe(true);

    expect(cloned.bFalse).toBeInstanceOf(Boolean);
    expect(cloned.bFalse.valueOf()).toBe(false);

    expect(cloned.num).toBeInstanceOf(Number);
    expect(cloned.num).not.toBe(num);
    expect(Object.is(cloned.num.valueOf(), -0)).toBe(true);

    expect(cloned.numNaN).toBeInstanceOf(Number);
    expect(Number.isNaN(cloned.numNaN.valueOf())).toBe(true);

    expect(cloned.str).toBeInstanceOf(String);
    expect(cloned.str).not.toBe(str);
    expect(cloned.str.valueOf()).toBe('hello 中');

    expect(typeof cloned.bi).toBe('object');
    expect(cloned.bi).not.toBe(bi);
    expect(cloned.bi.valueOf()).toBe(-(2n ** 64n));
  });

  test('Date preserves timestamp including Invalid Date and negative timestamps', () => {
    const valid = new Date(1700000000000);
    const neg = new Date(-1);
    const invalid = new Date(NaN);

    const cloned = bakeStructuredClone([valid, neg, invalid]);
    expect(cloned[0]).toBeInstanceOf(Date);
    expect(cloned[0]).not.toBe(valid);
    expect(cloned[0].getTime()).toBe(1700000000000);

    expect(cloned[1].getTime()).toBe(-1);
    expect(Number.isNaN(cloned[2].getTime())).toBe(true);
  });

  test('RegExp preserves source and flags and resets lastIndex to 0', () => {
    const re = /abc\d+/gi;
    re.lastIndex = 7;
    const cloned = bakeStructuredClone(re);
    expect(cloned).toBeInstanceOf(RegExp);
    expect(cloned).not.toBe(re);
    expect(cloned.source).toBe(re.source);
    expect(cloned.flags).toBe(re.flags);
    expect(cloned.lastIndex).toBe(0);
    expect(re.lastIndex).toBe(7);

    const unicodeRe = /中/gu;
    const clonedUnicode = bakeStructuredClone(unicodeRe);
    expect(clonedUnicode.source).toBe(unicodeRe.source);
    expect(clonedUnicode.flags).toBe(unicodeRe.flags);
  });

  test('Map preserves order, cyclic keys/values, and NaN/-0 keys', () => {
    const m = new Map<any, any>([
      ['a', 1],
      ['b', 2],
      [NaN, -0],
    ]);
    m.set(m, m);
    const cloned = bakeStructuredClone(m);
    expect(cloned).toBeInstanceOf(Map);
    expect(cloned).not.toBe(m);
    expect(cloned.size).toBe(4);
    expect(cloned.get('a')).toBe(1);
    expect(cloned.get('b')).toBe(2);
    expect(Object.is(cloned.get(NaN), -0)).toBe(true);
    expect(cloned.get(cloned)).toBe(cloned);
    expect([...cloned.keys()].slice(0, 2)).toEqual(['a', 'b']);
  });

  test('Map re-set during serialization (Bun regression test)', () => {
    const expected = 'Expected result 0';
    const map = new Map<string, any>();
    map.set('free', expected);
    map.set('tmp', {
      get a() {
        map.delete('free');
        map.set('free', 0x1234);
        map.set('expected', expected);
        return 1;
      },
    });
    const result = bakeStructuredClone(map);
    expect(result.get('expected')).toBe(expected);
    expect(result.get('free')).toBe(0x1234);
    expect(result.get('tmp')).toEqual({ a: 1 });
  });

  test('Set preserves order and cyclic self-reference', () => {
    const s = new Set<any>(['a', 'b', 'c']);
    s.add(s);
    const cloned = bakeStructuredClone(s);
    expect(cloned).toBeInstanceOf(Set);
    expect(cloned).not.toBe(s);
    expect(cloned.size).toBe(4);
    expect(cloned.has('a')).toBe(true);
    expect(cloned.has(cloned)).toBe(true);
    expect([...cloned].slice(0, 3)).toEqual(['a', 'b', 'c']);
  });
});

describe('structuredClone: duplicated & cyclic references preserve identity', () => {
  const identityCases: [string, () => object, Function][] = [
    ['Date', () => new Date(5), Date],
    ['RegExp', () => /abc/gi, RegExp],
    ['Error', () => new Error('boom'), Error],
    ['EvalError', () => new EvalError('boom'), EvalError],
    ['RangeError', () => new RangeError('boom'), RangeError],
    ['ReferenceError', () => new ReferenceError('boom'), ReferenceError],
    ['SyntaxError', () => new SyntaxError('boom'), SyntaxError],
    ['TypeError', () => new TypeError('boom'), TypeError],
    ['URIError', () => new URIError('boom'), URIError],
    ['AggregateError', () => new AggregateError([new Error('x')], 'agg'), AggregateError],
    ['DOMException', () => new DOMException('boom', 'NotFoundError'), DOMException],
    ['Blob', () => new Blob(['hi'], { type: 'text/plain' }), Blob],
    ['File', () => new File(['hi'], 'a.txt', { type: 'text/plain' }), File],
  ];

  test.each(identityCases)('%s duplicated references stay identical', (_label, make, ctor) => {
    const value = make();
    const cloned = bakeStructuredClone([value, value]);
    expect(cloned[0]).toBeInstanceOf(ctor);
    expect(cloned[0]).not.toBe(value);
    expect(cloned[0]).toBe(cloned[1]);
  });

  test('same object reachable through object, array, Map, and Set paths', () => {
    const d = new Date(7);
    const e = new TypeError('boom');
    const cloned = bakeStructuredClone({ a: { d, e }, b: [d, e], map: new Map([['d', d]]), set: new Set([e]) });
    expect(cloned.a.d).toBe(cloned.b[0]);
    expect(cloned.a.e).toBe(cloned.b[1]);
    expect(cloned.map.get('d')).toBe(cloned.a.d);
    expect(cloned.set.has(cloned.a.e)).toBe(true);
  });

  test('control: already-pooled types and circular self-references', () => {
    const obj: any = { x: 1 };
    obj.self = obj;
    const arr: any[] = [1];
    arr.push(arr);
    const map = new Map();
    const set = new Set();
    const buffer = new ArrayBuffer(4);
    const view = new Uint8Array(buffer);
    const num = Object(1);
    const str = Object('s');
    const bool = Object(true);
    const bigint = Object(123n);
    const cloned = bakeStructuredClone([
      [obj, obj],
      [arr, arr],
      [map, map],
      [set, set],
      [buffer, buffer],
      [view, view],
      [num, num],
      [str, str],
      [bool, bool],
      [bigint, bigint],
    ]);
    for (const [first, second] of cloned) {
      expect(first).toBe(second);
    }
    expect(cloned[0][0].self).toBe(cloned[0][0]);
    expect(cloned[1][0][1]).toBe(cloned[1][0]);
  });

  test('back-references after interleaved BigInts', () => {
    const o = { marker: 'hello' };
    const input: unknown[] = [o];
    for (let i = 0; i < 300; i++) input.push((1n << 64n) + BigInt(i));
    input.push(o);
    const c = bakeStructuredClone(input);
    expect(c[300]).toBe((1n << 64n) + 299n);
    expect(c[301]).toEqual({ marker: 'hello' });
    expect(c[301]).toBe(c[0]);
  });
});

describe('structuredClone: ArrayBuffer, TypedArrays, DataView & transferables', () => {
  test('all TypedArray subclasses & DataView preserve bytes, offset, length, and shared buffer', () => {
    const ab = new ArrayBuffer(32);
    const u8 = new Uint8Array(ab);
    for (let i = 0; i < 32; i++) u8[i] = i + 1;

    const views = {
      ab,
      i8: new Int8Array(ab, 0, 4),
      u8: new Uint8Array(ab, 4, 4),
      u8c: new Uint8ClampedArray(ab, 8, 4),
      i16: new Int16Array(ab, 0, 4),
      u16: new Uint16Array(ab, 8, 4),
      i32: new Int32Array(ab, 0, 2),
      u32: new Uint32Array(ab, 8, 2),
      f32: new Float32Array(ab, 0, 2),
      f64: new Float64Array(ab, 0, 2),
      bi64: new BigInt64Array(ab, 0, 2),
      bu64: new BigUint64Array(ab, 16, 2),
      dv: new DataView(ab, 4, 12),
    };
    const cloned = bakeStructuredClone(views);
    expect(cloned.ab).toBeInstanceOf(ArrayBuffer);
    expect(cloned.ab).not.toBe(ab);
    expect(cloned.ab.byteLength).toBe(32);

    // Every view must share the exact same cloned ArrayBuffer!
    expect(cloned.i8.buffer).toBe(cloned.ab);
    expect(cloned.u8.buffer).toBe(cloned.ab);
    expect(cloned.u8c.buffer).toBe(cloned.ab);
    expect(cloned.i16.buffer).toBe(cloned.ab);
    expect(cloned.u16.buffer).toBe(cloned.ab);
    expect(cloned.i32.buffer).toBe(cloned.ab);
    expect(cloned.u32.buffer).toBe(cloned.ab);
    expect(cloned.f32.buffer).toBe(cloned.ab);
    expect(cloned.f64.buffer).toBe(cloned.ab);
    expect(cloned.bi64.buffer).toBe(cloned.ab);
    expect(cloned.bu64.buffer).toBe(cloned.ab);
    expect(cloned.dv.buffer).toBe(cloned.ab);

    expect(cloned.u8.byteOffset).toBe(4);
    expect(cloned.u8.byteLength).toBe(4);
    expect([...cloned.u8]).toEqual([5, 6, 7, 8]);
    expect(cloned.dv.byteOffset).toBe(4);
    expect(cloned.dv.byteLength).toBe(12);
    expect(cloned.dv.getUint8(0)).toBe(5);

    // Independent copy: mutating clone does not affect original
    cloned.u8[0] = 255;
    expect(u8[4]).toBe(5);
  });

  test('TypedArray subclass clones as plain built-in TypedArray', () => {
    class SubUint8Array extends Uint8Array {}
    const sub = new SubUint8Array([10, 20, 30]);
    const cloned = bakeStructuredClone(sub);
    expect(cloned).toBeInstanceOf(Uint8Array);
    expect(cloned).not.toBeInstanceOf(SubUint8Array);
    expect([...cloned]).toEqual([10, 20, 30]);
  });

  test('transferring ArrayBuffer detaches original and copies bytes', () => {
    const buffer = Uint8Array.from([21, 11, 96, 126]).buffer;
    const cloned = bakeStructuredClone(buffer, { transfer: [buffer] });
    expect(buffer.byteLength).toBe(0);
    expect(cloned.byteLength).toBe(4);
    expect([...new Uint8Array(cloned)]).toEqual([21, 11, 96, 126]);
  });

  test('detached ArrayBuffer cannot be transferred or cloned (throws DataCloneError)', () => {
    const buffer = new ArrayBuffer(8);
    bakeStructuredClone(buffer, { transfer: [buffer] });
    expect(buffer.byteLength).toBe(0);

    expect(() => bakeStructuredClone(buffer, { transfer: [buffer] })).toThrow(DOMException);

    for (const value of [buffer, { buffer }, [buffer], new Map([['k', buffer]])]) {
      let err: any;
      try {
        bakeStructuredClone(value);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DOMException);
      expect(err.name).toBe('DataCloneError');
      expect(err.code).toBe(25);
    }
  });

  test('duplicate entry in transfer list throws DataCloneError', () => {
    const ab = new ArrayBuffer(8);
    let err: any;
    try {
      bakeStructuredClone(ab, { transfer: [ab, ab] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('DataCloneError');
    expect(ab.byteLength).toBe(8);
  });

  test('listed ArrayBuffer detached during serialization fails without detaching others (Bun test)', () => {
    const first = new ArrayBuffer(8);
    const second = new ArrayBuffer(8);
    const value = {
      first,
      get detachSecond() {
        bakeStructuredClone(second, { transfer: [second] });
        return 1;
      },
    };
    let error: any;
    try {
      bakeStructuredClone(value, { transfer: [first, second] });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DOMException);
    expect({
      name: error.name,
      first: first.byteLength,
      second: second.byteLength,
    }).toEqual({ name: 'DataCloneError', first: 8, second: 0 });
  });

  test('transferring a non-transferable platform object (Blob) throws DataCloneError', () => {
    const blob = new Blob();
    let err: any;
    try {
      bakeStructuredClone(blob, { transfer: [blob as any] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('DataCloneError');
  });

  test('invalid entries or non-sequence transfer throw TypeError without detaching (Bun test)', () => {
    const buffer = new ArrayBuffer(8);
    for (const entry of [null, undefined, 42, 'x', true, Symbol('s'), 123n]) {
      expect(() => bakeStructuredClone({ buffer }, { transfer: [buffer, entry as any] })).toThrow(TypeError);
      expect(buffer.byteLength).toBe(8);
    }
    for (const transfer of [5, 'abc', {}, null, true]) {
      expect(() => bakeStructuredClone({ buffer }, { transfer: transfer as any })).toThrow(TypeError);
      expect(buffer.byteLength).toBe(8);
    }
    for (const options of [42, 'x', true, Symbol('s')]) {
      expect(() => bakeStructuredClone(1, options as any)).toThrow(TypeError);
    }
  });

  test('transfer accepts any iterable (Set, custom iterator) and honors IteratorStepValue order', () => {
    const a = new ArrayBuffer(4);
    const b = new ArrayBuffer(8);
    const cloned = bakeStructuredClone([a, b], { transfer: new Set([a, b]) as any });
    expect(cloned.map((x: ArrayBuffer) => x.byteLength)).toEqual([4, 8]);
    expect([a.byteLength, b.byteLength]).toEqual([0, 0]);

    const buffers = [new ArrayBuffer(4), new ArrayBuffer(8)];
    const reads: string[] = [];
    let i = 0;
    const transfer = {
      [Symbol.iterator]() {
        return {
          next() {
            const n = i++;
            return {
              get done() {
                reads.push(`done${n}`);
                return n >= buffers.length;
              },
              get value() {
                reads.push(`value${n}`);
                if (n >= buffers.length) throw new Error('value read on a done result');
                return buffers[n];
              },
            };
          },
        };
      },
    };
    const cloned2 = bakeStructuredClone(buffers, { transfer: transfer as any });
    expect(cloned2.map((x: ArrayBuffer) => x.byteLength)).toEqual([4, 8]);
    expect(buffers.map((x) => x.byteLength)).toEqual([0, 0]);
    expect(reads).toEqual(['done0', 'value0', 'done1', 'value1', 'done2']);
  });

  test('user-thrown error from transfer Symbol.iterator propagates unchanged', () => {
    class MyDomainError extends Error {}
    const transfer = {
      [Symbol.iterator]() {
        throw new MyDomainError('bad state');
      },
    };
    expect(() => bakeStructuredClone(1, { transfer: transfer as any })).toThrow(MyDomainError);
  });
});

describe('structuredClone: Array & Object fast-path edge cases (Bun structured-clone-fastpath.test.ts)', () => {
  test('empty object, spreadability, frozen/sealed objects & arrays', () => {
    const x: Record<string, number> = bakeStructuredClone({});
    x.a = 1;
    expect({ ...x }).toEqual({ a: 1 });

    const frozenArr = Object.freeze([1, 2, 3]);
    const clonedArr = bakeStructuredClone(frozenArr) as number[];
    expect(clonedArr).toEqual([1, 2, 3]);
    expect(Object.isFrozen(clonedArr)).toBe(false);
    clonedArr[0] = 999;
    expect(clonedArr[0]).toBe(999);

    const sealedObj = Object.seal({ x: 10 });
    const clonedObj = bakeStructuredClone(sealedObj);
    expect(clonedObj).toEqual({ x: 10 });
    expect(Object.isSealed(clonedObj)).toBe(false);
  });

  test('sparse arrays preserve holes and length, and ignore prototype indices', () => {
    const input = [1, 2, 3];
    delete (input as any)[1];
    const cloned = bakeStructuredClone(input);
    expect(cloned.length).toBe(3);
    expect(cloned[0]).toBe(1);
    expect(1 in cloned).toBe(false);
    expect(cloned[2]).toBe(3);

    const sparse = new Array(6);
    sparse[0] = 'a';
    const clonedSparse = bakeStructuredClone(sparse);
    expect(clonedSparse.length).toBe(6);
    expect(0 in clonedSparse).toBe(true);
    expect(3 in clonedSparse).toBe(false);

    // Prototype indexed properties are NOT copied
    const proto = Object.create(Array.prototype);
    proto[1] = 'from proto';
    const withProto = new Array(3);
    Object.setPrototypeOf(withProto, proto);
    withProto[0] = 'a';
    withProto[2] = 'c';
    const clonedProto = bakeStructuredClone(withProto);
    expect(clonedProto[0]).toBe('a');
    expect(1 in clonedProto).toBe(false);
    expect(clonedProto[2]).toBe('c');
  });

  test('array with own enumerable expando properties and Array subclass', () => {
    const input: any = [1, 2, 3];
    input.foo = 'bar';
    const cloned = bakeStructuredClone(input);
    expect(cloned.foo).toBe('bar');
    expect(Array.from(cloned)).toEqual([1, 2, 3]);

    class MyArray extends Array<number> {
      customProp = 'world';
      sum() {
        return this.reduce((a, b) => a + b, 0);
      }
    }
    const sub = new MyArray(1, 2, 3);
    const clonedSub = bakeStructuredClone(sub) as any;
    expect(Array.from(clonedSub)).toEqual([1, 2, 3]);
    expect(clonedSub.customProp).toBe('world');
    expect(clonedSub.sum).toBeUndefined();
    expect(Object.getPrototypeOf(clonedSub)).toBe(Array.prototype);
  });

  test('class instances, Object.create(null), Object.prototype, getters, non-enumerable & Symbol props', () => {
    class Foo {
      x: number;
      constructor(x: number) {
        this.x = x;
      }
      method() {
        return this.x;
      }
    }
    const clonedFoo = bakeStructuredClone(new Foo(42)) as any;
    expect(clonedFoo).toEqual({ x: 42 });
    expect(clonedFoo).not.toBeInstanceOf(Foo);
    expect(Object.getPrototypeOf(clonedFoo)).toBe(Object.prototype);
    expect(clonedFoo.method).toBeUndefined();

    const nullProto = Object.assign(Object.create(null), { a: 1, b: 'hi' });
    const clonedNull = bakeStructuredClone(nullProto);
    expect(clonedNull).toEqual({ a: 1, b: 'hi' });
    expect(Object.getPrototypeOf(clonedNull)).toBe(Object.prototype);

    const clonedObjProto = bakeStructuredClone(Object.prototype);
    expect(clonedObjProto).toEqual({});
    expect(clonedObjProto).not.toBe(Object.prototype);

    let getterCalls = 0;
    const sym = Symbol('ignored');
    const obj: any = {
      get g() {
        getterCalls++;
        return 42;
      },
      [sym]: 'secret',
    };
    Object.defineProperty(obj, 'hidden', { value: 99, enumerable: false });
    const clonedObj = bakeStructuredClone(obj);
    expect(getterCalls).toBe(1);
    expect(clonedObj.g).toBe(42);
    expect(clonedObj.hidden).toBeUndefined();
    expect(clonedObj[sym]).toBeUndefined();

    // __proto__ own property preserved as own data property without prototype pollution
    const protoKeyObj = JSON.parse('{"__proto__":{"polluted":true}}');
    const clonedProtoKey = bakeStructuredClone(protoKeyObj);
    expect(Object.hasOwn(clonedProtoKey, '__proto__')).toBe(true);
    expect(clonedProtoKey.__proto__).toEqual({ polluted: true });
    expect(({} as any).polluted).toBeUndefined();
  });
});

describe('structuredClone: Error & DOMException semantics (Bun structured-clone.test.ts)', () => {
  test('new Error() without message clones without own .message', () => {
    const cloned = bakeStructuredClone(new Error());
    expect(cloned).toBeInstanceOf(Error);
    expect(Object.hasOwn(cloned, 'message')).toBe(false);
  });

  test('accessor and inherited .message are not serialized', () => {
    const e1 = new Error();
    Object.defineProperty(e1, 'message', { get: () => 'from-getter' });
    expect(Object.hasOwn(bakeStructuredClone(e1), 'message')).toBe(false);

    class MyErr extends Error {}
    MyErr.prototype.message = 'inherited';
    expect(Object.hasOwn(bakeStructuredClone(new MyErr()), 'message')).toBe(false);
  });

  test.each([
    [42, '42'],
    [null, 'null'],
    [undefined, 'undefined'],
    [{ toString: () => 'obj' }, 'obj'],
  ])('own data .message %p is coerced to %p', (value, expected) => {
    const e = new Error('original');
    (e as any).message = value;
    expect(bakeStructuredClone(e).message).toBe(expected);
  });

  test('Symbol .message throws TypeError and throwing toString/stack propagates', () => {
    const e1 = new Error('original');
    (e1 as any).message = Symbol('s');
    expect(() => bakeStructuredClone(e1)).toThrow(TypeError);

    class MyDomainError extends Error {}
    const e2 = new Error('original');
    (e2 as any).message = {
      toString() {
        throw new MyDomainError('nope');
      },
    };
    expect(() => bakeStructuredClone(e2)).toThrow(MyDomainError);

    class StackBoom extends Error {}
    const e3 = new Error('payload');
    Object.defineProperty(e3, 'stack', {
      get() {
        throw new StackBoom('boom');
      },
      configurable: true,
    });
    expect(() => bakeStructuredClone(e3)).toThrow(StackBoom);
  });

  test('preserves built-in Error subclasses, stack, recursive cause, and AggregateError.errors', () => {
    const cause = { code: 500, detail: [1, 2] };
    const err = new TypeError('bad type', { cause });
    const cloned = bakeStructuredClone(err);
    expect(cloned).toBeInstanceOf(TypeError);
    expect(cloned).not.toBe(err);
    expect(cloned.message).toBe('bad type');
    expect(cloned.stack).toBe(err.stack);
    expect(cloned.cause).toEqual(cause);
    expect(cloned.cause).not.toBe(cause);

    // Cyclic cause
    const cyc: any = new RangeError('loop');
    cyc.cause = cyc;
    const clonedCyc = bakeStructuredClone(cyc);
    expect(clonedCyc).toBeInstanceOf(RangeError);
    expect(clonedCyc.cause).toBe(clonedCyc);

    // AggregateError
    const agg = new AggregateError([new SyntaxError('a'), new URIError('b')], 'many', { cause: 'root' });
    const clonedAgg = bakeStructuredClone(agg);
    expect(clonedAgg).toBeInstanceOf(AggregateError);
    expect(clonedAgg.message).toBe('many');
    expect(clonedAgg.cause).toBe('root');
    expect(clonedAgg.errors.length).toBe(2);
    expect(clonedAgg.errors[0]).toBeInstanceOf(SyntaxError);
    expect(clonedAgg.errors[1]).toBeInstanceOf(URIError);

    // DOMException
    const domEx = new DOMException('aborted', 'AbortError');
    const clonedDom = bakeStructuredClone(domEx);
    expect(clonedDom).toBeInstanceOf(DOMException);
    expect(clonedDom).not.toBe(domEx);
    expect(clonedDom.name).toBe('AbortError');
    expect(clonedDom.message).toBe('aborted');
    expect(clonedDom.code).toBe(20);
  });
});

describe('structuredClone: Blob & File (Bun structured-clone-blob-file.test.ts)', () => {
  test('empty, text, binary, and sliced Blobs clone with exact bytes & type', async () => {
    const empty = new Blob([]);
    const clonedEmpty = bakeStructuredClone(empty);
    expect(clonedEmpty).toBeInstanceOf(Blob);
    expect(clonedEmpty).not.toBe(empty);
    expect(clonedEmpty.size).toBe(0);
    expect(clonedEmpty.type).toBe('');

    const textBlob = new Blob(['hello world'], { type: 'text/plain' });
    const clonedText = bakeStructuredClone(textBlob);
    expect(clonedText).toBeInstanceOf(Blob);
    expect(clonedText.size).toBe(11);
    expect(clonedText.type).toBe('text/plain');
    expect(await clonedText.text()).toBe('hello world');

    const parent = new Blob(['header-PAYLOAD-trailer'], { type: 'application/octet-stream' });
    const slice = parent.slice(7, 14, 'text/plain');
    const clonedSlice = bakeStructuredClone(slice);
    expect(clonedSlice.size).toBe(7);
    expect(clonedSlice.type).toBe('text/plain');
    expect(await clonedSlice.text()).toBe('PAYLOAD');
  });

  test('File preserves name, type, lastModified, and bytes (nested & empty)', async () => {
    const file = new File(['content'], 'test.txt', { type: 'text/plain', lastModified: 1234567890000 });
    const cloned = bakeStructuredClone(file);
    expect(cloned).toBeInstanceOf(File);
    expect(cloned).not.toBe(file);
    expect(cloned.name).toBe('test.txt');
    expect(cloned.type).toBe('text/plain');
    expect(cloned.lastModified).toBe(1234567890000);
    expect(await cloned.text()).toBe('content');

    const mixed = bakeStructuredClone({
      blob: new Blob(['blob'], { type: 'text/plain' }),
      file: new File([], ''),
    });
    expect(mixed.blob).toBeInstanceOf(Blob);
    expect(mixed.file).toBeInstanceOf(File);
    expect(mixed.file.name).toBe('');
    expect(mixed.file.size).toBe(0);
  });
});

describe('structuredClone: uncloneable values & Proxy behavior', () => {
  test('throws DataCloneError for functions, symbols, WeakMap, WeakSet, Promise, boxed Symbol, Proxy around fn', () => {
    const fnProxy = new Proxy(() => {}, {});
    const { proxy: revokedProxy, revoke } = Proxy.revocable({}, {});
    revoke();

    const uncloneables: unknown[] = [
      () => {},
      function named() {},
      Symbol('s'),
      Object(Symbol('boxed')),
      new WeakMap(),
      new WeakSet(),
      Promise.resolve(1),
      fnProxy,
      revokedProxy,
    ];
    for (const val of uncloneables) {
      let err: any;
      try {
        bakeStructuredClone(val);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DOMException);
      expect(err.name).toBe('DataCloneError');
      expect(err.code).toBe(25);
    }
  });

  test('Proxy around cloneable plain object clones via own enumerable properties', () => {
    const target = { a: 1, b: 'hello' };
    const proxy = new Proxy(target, {});
    const cloned = bakeStructuredClone(proxy);
    expect(cloned).toEqual({ a: 1, b: 'hello' });
    expect(cloned).not.toBe(target);
    expect(cloned).not.toBe(proxy);
  });
});
