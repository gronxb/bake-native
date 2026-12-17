// Ported Bun & Node-in-Bun conformance tests for BakeNative's own runtime APIs:
// - structured-clone.js: test-structuredClone-domexception.js, structured-clone-fastpath.test.ts,
//   structured-clone-blob-file.test.ts
// - web-performance.js: test-performance-global.js, test-performance-many-marks.js,
//   test-performance-measure.js, test-performance-measure-detail.js, test-performance-timeline.mjs
// - web-console.js: test-console-group.js, console-log-utf16.test.ts, console-timeLog.js,
//   console-table.test.ts (+ console-table-json-fixture.json)
// - idle-callback.js: integration with fresh mock globals
// - host-runtime.js: live-Hermes replacement order & Bun timer/microtask tests
//   (setTimeout.test.js, setInterval.test.js, microtask.test.js)
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { DOMExceptionPolyfill } from './dom-exception.js';
import { installHostTimers } from './host-timers.js';
import { installIdleCallback } from './idle-callback.js';
import { installStructuredClone } from './structured-clone.js';
import { createConsole, formatConsoleTable, inspectValue, installWebConsole } from './web-console.js';
import { createPerformance, installWebPerformance } from './web-performance.js';

function createSandbox(extra: Record<string, unknown> = {}): Record<string, any> {
  const g: Record<string, any> = { ...extra };
  installStructuredClone(g);
  return g;
}

// =============================================================================
// 1. test-structuredClone-domexception.js
// =============================================================================
describe('structuredClone: DOMException (Node-in-Bun test-structuredClone-domexception.js)', () => {
  function assertDOMException(actual: any, expected: any, Ctor: Function) {
    expect(actual).toBeInstanceOf(Ctor);
    expect(actual).not.toBe(expected);
    expect(actual.message).toBe(expected.message);
    expect(actual.name).toBe(expected.name);
    expect(actual.code).toBe(expected.code);
    expect(actual.stack).toBe(expected.stack);
  }

  test('clones basic DOMException repeatedly (DOMExceptionPolyfill sandbox & native DOMException)', () => {
    // Sandbox using BakeNative's DOMExceptionPolyfill
    const g = createSandbox();
    expect(g.DOMException).toBe(DOMExceptionPolyfill);
    const e1 = new g.DOMException('test');
    const c1 = g.structuredClone(e1);
    const c1b = g.structuredClone(c1);
    assertDOMException(c1, e1, g.DOMException);
    assertDOMException(c1b, e1, g.DOMException);

    // Sandbox bound to host DOMException
    const gNative = createSandbox({ DOMException });
    const e2 = new gNative.DOMException('test');
    const c2 = gNative.structuredClone(e2);
    const c2b = gNative.structuredClone(c2);
    assertDOMException(c2, e2, gNative.DOMException);
    assertDOMException(c2b, e2, gNative.DOMException);
  });

  test('clones DOMException with a name (DataCloneError)', () => {
    const g = createSandbox();
    const e = new g.DOMException('test', 'DataCloneError');
    const clone = g.structuredClone(e);
    const clone2 = g.structuredClone(clone);
    assertDOMException(clone, e, g.DOMException);
    assertDOMException(clone2, e, g.DOMException);
    expect(clone.code).toBe(25);
  });

  test('clones arbitrary object with DOMException/Error/Blob/File prototype as plain object', () => {
    const g = createSandbox({ Blob, File });

    // Arbitrary object with DOMExceptionPolyfill.prototype
    const fakePoly = {};
    Object.setPrototypeOf(fakePoly, g.DOMException.prototype);
    const clonePoly = g.structuredClone(fakePoly);
    expect(clonePoly instanceof g.DOMException).toBe(false);
    expect(clonePoly instanceof Error).toBe(false);
    expect(Object.getPrototypeOf(clonePoly)).toBe(Object.prototype);

    // Arbitrary object with host DOMException.prototype
    const fakeNative = {};
    Object.setPrototypeOf(fakeNative, DOMException.prototype);
    const cloneNative = g.structuredClone(fakeNative);
    expect(cloneNative instanceof DOMException).toBe(false);
    expect(cloneNative instanceof g.DOMException).toBe(false);
    expect(cloneNative instanceof Error).toBe(false);
    expect(Object.getPrototypeOf(cloneNative)).toBe(Object.prototype);

    // Arbitrary object with Error.prototype, Blob.prototype, File.prototype
    const fakeErr = Object.setPrototypeOf({ a: 1 }, Error.prototype);
    const cloneErr = g.structuredClone(fakeErr);
    expect(cloneErr instanceof Error).toBe(false);
    expect(cloneErr).toEqual({ a: 1 });

    const fakeBlob = Object.setPrototypeOf({ b: 2 }, Blob.prototype);
    const cloneBlob = g.structuredClone(fakeBlob);
    expect(cloneBlob instanceof Blob).toBe(false);
    expect(cloneBlob).toEqual({ b: 2 });

    const fakeFile = Object.setPrototypeOf({ c: 3 }, File.prototype);
    const cloneFile = g.structuredClone(fakeFile);
    expect(cloneFile instanceof File).toBe(false);
    expect(cloneFile).toEqual({ c: 3 });
  });

  test('transferring a DOMException throws DataCloneError', () => {
    const g = createSandbox();
    const e = new g.DOMException('test');
    let caught: any;
    try {
      g.structuredClone(e, { transfer: [e] });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(g.DOMException);
    expect(caught.name).toBe('DataCloneError');
    expect(caught.code).toBe(25);
  });
});

// =============================================================================
// 2. structured-clone-fastpath.test.ts
// =============================================================================
describe('structuredClone: fast-path & edge cases (Bun structured-clone-fastpath.test.ts)', () => {
  const g = createSandbox();
  const clone = <T>(value: T): T => g.structuredClone(value);

  test('empty object and spreadability after adding a property', () => {
    expect(clone({})).toStrictEqual({});

    const x: Record<string, number> = clone({});
    x.a = 1;
    expect({ ...x }).toEqual({ a: 1 });

    const [y]: Record<string, number>[] = clone([{}]);
    y.b = 2;
    expect({ ...y }).toEqual({ b: 2 });
  });

  test('empty string', () => {
    expect(clone('')).toStrictEqual('');
  });

  test('de-optimization descriptor shapes (getters, non-writable, non-configurable, setter-only)', () => {
    const deOptimizations = [
      {
        get accessor() {
          return 1;
        },
      },
      Object.create(Object.prototype, {
        data: { value: 1, writable: false, configurable: false },
      }),
      Object.create(Object.prototype, {
        data: { value: 1, writable: true, configurable: false },
      }),
      Object.create(Object.prototype, {
        data: { get: () => 1, configurable: true },
      }),
      Object.create(Object.prototype, {
        data: { set: () => {}, enumerable: true, configurable: true },
      }),
    ];

    expect(clone(deOptimizations[0])).toEqual({ accessor: 1 });
    expect(clone(deOptimizations[1])).toEqual({});
    expect(clone(deOptimizations[2])).toEqual({});
    expect(clone(deOptimizations[3])).toEqual({});
    const setterClone = clone(deOptimizations[4]);
    expect(Object.hasOwn(setterClone, 'data')).toBe(true);
    expect(setterClone.data).toBeUndefined();
  });

  test('arrays of primitives, special numbers, doubles, single elements, and large arrays', () => {
    expect(clone([])).toEqual([]);
    expect(clone([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5]);
    expect(clone(['hello', 'world', ''])).toEqual(['hello', 'world', '']);
    expect(clone([1, 'hello', true, false, null, undefined, 3.14])).toEqual([
      1,
      'hello',
      true,
      false,
      null,
      undefined,
      3.14,
    ]);

    const special = clone([-0, NaN, Infinity, -Infinity]);
    expect(Object.is(special[0], -0)).toBe(true);
    expect(special[1]).toBeNaN();
    expect(special[2]).toBe(Infinity);
    expect(special[3]).toBe(-Infinity);

    const denseDouble = clone([-0, NaN, -0, NaN]);
    expect(Object.is(denseDouble[0], -0)).toBe(true);
    expect(denseDouble[1]).toBeNaN();
    expect(Object.is(denseDouble[2], -0)).toBe(true);
    expect(denseDouble[3]).toBeNaN();

    expect(clone([1.5, 2.7, 3.14, 0.1 + 0.2])).toEqual([1.5, 2.7, 3.14, 0.1 + 0.2]);
    expect(clone([42])).toEqual([42]);
    expect(clone([3.14])).toEqual([3.14]);
    expect(clone(['hello'])).toEqual(['hello']);
    expect(clone([true])).toEqual([true]);
    expect(clone([null])).toEqual([null]);
    expect(clone([null, null, null])).toEqual([null, null, null]);

    const onlyUndef = clone([undefined, undefined, undefined]);
    expect(onlyUndef).toEqual([undefined, undefined, undefined]);
    expect(onlyUndef.length).toBe(3);
    expect(0 in onlyUndef).toBe(true);
    expect(1 in onlyUndef).toBe(true);
    expect(2 in onlyUndef).toBe(true);

    const large = Array.from({ length: 10000 }, (_, i) => i);
    expect(clone(large)).toEqual(large);
  });

  test('arrays of objects: simple, same-shape, mixed, different shapes, nested, alternating, stress', () => {
    const simple = [
      { a: 1, b: 'hello' },
      { a: 2, b: 'world' },
    ];
    const clonedSimple = clone(simple);
    expect(clonedSimple).toEqual(simple);
    clonedSimple[0].a = 999;
    expect(simple[0].a).toBe(1);

    const sameShape = Array.from({ length: 100 }, (_, i) => ({
      id: i,
      name: `item-${i}`,
      active: i % 2 === 0,
    }));
    expect(clone(sameShape)).toEqual(sameShape);

    const stress = Array.from({ length: 1000 }, (_, i) => ({ id: i, value: `v${i}` }));
    const clonedStress = clone(stress);
    expect(clonedStress).toEqual(stress);
    clonedStress[500].id = -1;
    expect(stress[500].id).toBe(500);

    expect(clone([1, 'hello', { a: 1 }, true, { b: 'world' }])).toEqual([1, 'hello', { a: 1 }, true, { b: 'world' }]);
    expect(clone([{ a: 1 }, { b: 'hello', c: true }, { x: 42 }])).toEqual([
      { a: 1 },
      { b: 'hello', c: true },
      { x: 42 },
    ]);
    expect(clone([{ a: { b: 1 } }])).toEqual([{ a: { b: 1 } }]);
    expect(clone([{}, {}, {}])).toEqual([{}, {}, {}]);
    expect(clone([{ x: 1, y: 2 }, { name: 'hello' }, { x: 3, y: 4 }, { name: 'world' }])).toEqual([
      { x: 1, y: 2 },
      { name: 'hello' },
      { x: 3, y: 4 },
      { name: 'world' },
    ]);
    expect(clone([{ a: 1 }, 42, null, { b: 'two' }, 'str', { c: true }])).toEqual([
      { a: 1 },
      42,
      null,
      { b: 'two' },
      'str',
      { c: true },
    ]);
    expect(clone([1, 2, 'hello', { a: 1, b: 2 }, { a: 3, b: 4 }, { a: 5, b: 6 }])).toEqual([
      1,
      2,
      'hello',
      { a: 1, b: 2 },
      { a: 3, b: 4 },
      { a: 5, b: 6 },
    ]);
    const big = { a: 1, b: 2, c: 3, d: 4, e: 5 };
    const small = { x: 1 };
    expect(clone([big, small, big, small])).toEqual([big, small, big, small]);
    expect(
      clone([
        { a: 1, b: 2 },
        { x: 1, y: 2 },
        { a: 3, b: 4 },
        { x: 3, y: 4 },
      ]),
    ).toEqual([
      { a: 1, b: 2 },
      { x: 1, y: 2 },
      { a: 3, b: 4 },
      { x: 3, y: 4 },
    ]);
  });

  test('sparse arrays, length > elements, named properties, Int32->Double transition, modified proto', () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparseLiteral = [1, , 3];
    const clonedSparse = clone(sparseLiteral);
    expect(clonedSparse[0]).toBe(1);
    expect(clonedSparse[1]).toBeUndefined();
    expect(1 in clonedSparse).toBe(false);
    expect(clonedSparse[2]).toBe(3);

    const extended = [1, 2, 3];
    extended.length = 6;
    const clonedExt = clone(extended);
    expect(clonedExt.length).toBe(6);
    expect(clonedExt[0]).toBe(1);
    expect(clonedExt[2]).toBe(3);
    expect(clonedExt[3]).toBeUndefined();
    expect(3 in clonedExt).toBe(false);

    const intNamed: any = [1, 2, 3];
    intNamed.name = 'test';
    intNamed.count = 42;
    const clonedIntNamed = clone(intNamed);
    expect(clonedIntNamed.name).toBe('test');
    expect(clonedIntNamed.count).toBe(42);
    expect(Array.from(clonedIntNamed)).toEqual([1, 2, 3]);

    const dblNamed: any = [1.1, 2.2, 3.3];
    dblNamed.label = 'doubles';
    const clonedDblNamed = clone(dblNamed);
    expect(clonedDblNamed.label).toBe('doubles');
    expect(Array.from(clonedDblNamed)).toEqual([1.1, 2.2, 3.3]);

    const transitioned = [1, 2, 3];
    transitioned.push(4.5);
    expect(clone(transitioned)).toEqual([1, 2, 3, 4.5]);

    const customProtoArr = [1, 2, 3];
    Object.setPrototypeOf(customProtoArr, {
      customMethod() {
        return 42;
      },
    });
    const clonedCustomProto = clone(customProtoArr);
    expect(Array.from(clonedCustomProto)).toEqual([1, 2, 3]);
    expect(clonedCustomProto).toBeInstanceOf(Array);
    expect((clonedCustomProto as any).customMethod).toBeUndefined();
  });

  test('repeated cloning produces independent copies', () => {
    const input = [1, 2, 3];
    const clones = Array.from({ length: 10 }, () => clone(input));
    clones[0][0] = 999;
    clones[5][1] = 888;
    expect(input).toEqual([1, 2, 3]);
    for (let i = 1; i < 10; i++) {
      expect(clones[i]).toEqual(i === 5 ? [1, 888, 3] : [1, 2, 3]);
    }

    const objArr = [
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
    ];
    const objClones = Array.from({ length: 10 }, () => clone(objArr));
    objClones[0][0].id = 999;
    objClones[3][1].name = 'Charlie';
    expect(objArr[0].id).toBe(1);
    expect(objArr[1].name).toBe('Bob');
    expect(objClones[1][0].id).toBe(1);
    expect(objClones[5][1].name).toBe('Bob');
  });

  test('objects with 100 properties, special numbers, empty keys, unicode keys, long strings, ordering', () => {
    const wide: Record<string, number> = {};
    for (let i = 0; i < 100; i++) wide[`property${i}`] = i;
    expect(clone(wide)).toStrictEqual(wide);
    const clonedWideArr = clone([wide, { ...wide }]);
    expect(clonedWideArr).toEqual([wide, wide]);
    expect(Object.keys(clonedWideArr[0]).length).toBe(100);

    const specialProps = clone([{ a: NaN, b: Infinity, c: -Infinity, d: -0 }]);
    expect(specialProps[0].a).toBeNaN();
    expect(specialProps[0].b).toBe(Infinity);
    expect(specialProps[0].c).toBe(-Infinity);
    expect(Object.is(specialProps[0].d, -0)).toBe(true);

    const nullUndef = clone([
      { a: null, b: undefined },
      { a: null, b: undefined },
    ]);
    expect(nullUndef[0].a).toBeNull();
    expect(nullUndef[0].b).toBeUndefined();
    expect('b' in nullUndef[0]).toBe(true);

    expect(clone([{ '': '' }, { '': 'nonempty' }])).toEqual([{ '': '' }, { '': 'nonempty' }]);
    expect(clone([{ '0': 'a', '1': 'b', '2': 'c' }])).toEqual([{ '0': 'a', '1': 'b', '2': 'c' }]);

    const longStr = 'x'.repeat(10000);
    const clonedLong = clone([
      { data: longStr, id: 1 },
      { data: longStr, id: 2 },
    ]);
    expect(clonedLong[0].data.length).toBe(10000);
    expect(clonedLong[1].data).toBe(longStr);

    const unicode = [
      { '\u{1F600}': 'smile', name: '\u{1F4A9}' },
      { '\u{1F600}': 'grin', name: '\u{2764}' },
    ];
    expect(clone(unicode)).toEqual(unicode);

    const ordered = clone([
      { z: 1, a: 2, m: 3 },
      { z: 4, a: 5, m: 6 },
    ]);
    expect(Object.keys(ordered[0])).toEqual(['z', 'a', 'm']);
    expect(Object.keys(ordered[1])).toEqual(['z', 'a', 'm']);
  });

  test('shared object reference identity and typed/builtin fallbacks inside arrays', () => {
    const shared = { x: 1, y: 'hello' };
    const clonedShared = clone([shared, shared, shared]);
    expect(clonedShared[0]).toBe(clonedShared[1]);
    expect(clonedShared[1]).toBe(clonedShared[2]);
    expect(clonedShared[0]).not.toBe(shared);
    clonedShared[0].x = 999;
    expect(clonedShared[1].x).toBe(999);
    expect(clonedShared[2].x).toBe(999);

    const now = new Date();
    const buf = new ArrayBuffer(8);
    new Uint8Array(buf).set([1, 2, 3, 4, 5, 6, 7, 8]);
    const sym = Symbol('test');
    const symObj: any = { a: 1, [sym]: 'symbol-value' };
    const frozenObjs = [Object.freeze({ a: 1, b: 'hello' }), Object.freeze({ a: 2, b: 'world' })];

    const mixed = clone([
      { foo: [1, 2, 3] },
      { b: { nested: true } },
      now,
      /test/gi,
      new Map([['key', 'value']]),
      new Set([1, 2, 3]),
      buf,
      new Uint8Array([1, 2, 3]),
      symObj,
      { value: 42n },
      frozenObjs,
    ]);

    expect((mixed[0] as any).foo).toEqual([1, 2, 3]);
    expect((mixed[1] as any).b).toEqual({ nested: true });
    expect(mixed[2]).toBeInstanceOf(Date);
    expect((mixed[2] as Date).getTime()).toBe(now.getTime());
    expect(mixed[3]).toEqual(/test/gi);
    expect((mixed[4] as Map<string, string>).get('key')).toBe('value');
    expect(mixed[5]).toEqual(new Set([1, 2, 3]));
    expect([...new Uint8Array(mixed[6] as ArrayBuffer)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...(mixed[7] as Uint8Array)]).toEqual([1, 2, 3]);
    expect((mixed[8] as any).a).toBe(1);
    expect((mixed[8] as any)[sym]).toBeUndefined();
    expect((mixed[9] as any).value).toBe(42n);
    expect(Object.isFrozen((mixed[10] as any)[0])).toBe(false);

    // All-integer, all-string, all-boolean arrays of objects
    expect(clone(Array.from({ length: 20 }, (_, i) => ({ a: i, b: i * 2, c: i * 3 })))).toEqual(
      Array.from({ length: 20 }, (_, i) => ({ a: i, b: i * 2, c: i * 3 })),
    );
    expect(clone(Array.from({ length: 20 }, (_, i) => ({ first: `first-${i}`, last: `last-${i}` })))).toEqual(
      Array.from({ length: 20 }, (_, i) => ({ first: `first-${i}`, last: `last-${i}` })),
    );
    expect(clone(Array.from({ length: 20 }, (_, i) => ({ a: i % 2 === 0, b: i % 3 === 0 })))).toEqual(
      Array.from({ length: 20 }, (_, i) => ({ a: i % 2 === 0, b: i % 3 === 0 })),
    );
  });
});

// =============================================================================
// 3. structured-clone-blob-file.test.ts
// =============================================================================
describe('structuredClone: Blob and File (Bun structured-clone-blob-file.test.ts)', () => {
  const g = createSandbox({ Blob, File });
  const clone = <T>(value: T): T => g.structuredClone(value);

  test('Blob slices and re-slices preserve only their own byte windows without mutating originals', async () => {
    const before = 'BEFORE-WINDOW-0123456789';
    const middle = 'public-window-payload';
    const after = 'AFTER-WINDOW-9876543210';
    const parent = new Blob([before + middle + after], { type: 'application/octet-stream' });
    const slice = parent.slice(before.length, before.length + middle.length);

    const cloned = clone(slice);
    expect(cloned).toBeInstanceOf(Blob);
    expect(cloned.size).toBe(middle.length);
    expect(await cloned.text()).toBe(middle);

    const inner = slice.slice(7); // "window-payload"
    const innerClone = clone(inner);
    expect(innerClone.size).toBe('window-payload'.length);
    expect(await innerClone.text()).toBe('window-payload');

    // Live source slices and parent remain completely intact
    expect(slice.size).toBe(middle.length);
    expect(await slice.text()).toBe(middle);
    expect(inner.size).toBe('window-payload'.length);
    expect(await inner.text()).toBe('window-payload');

    const parentClone = clone(parent);
    expect(parentClone.size).toBe(parent.size);
    expect(await parentClone.text()).toBe(before + middle + after);
  });

  test('Blob: empty, text, binary, nested in object/array, multiple, deeply nested, sliced', async () => {
    const empty = new Blob([]);
    const clonedEmpty = clone(empty);
    expect(clonedEmpty).toBeInstanceOf(Blob);
    expect(clonedEmpty.size).toBe(0);
    expect(clonedEmpty.type).toBe('');

    const textBlob = new Blob(['hello world'], { type: 'text/plain' });
    const clonedText = clone(textBlob);
    expect(clonedText.size).toBe(11);
    expect(clonedText.type).toBe('text/plain');
    expect(await clonedText.text()).toBe('hello world');

    const bin = new Blob([new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f])], { type: 'application/octet-stream' });
    const clonedBin = clone(bin);
    expect(clonedBin.size).toBe(5);
    expect(clonedBin.type).toBe('application/octet-stream');
    expect(new Uint8Array(await clonedBin.arrayBuffer())).toEqual(new Uint8Array(await bin.arrayBuffer()));

    const nestedObj = clone({ blob: new Blob(['test'], { type: 'text/plain' }) });
    expect(nestedObj.blob).toBeInstanceOf(Blob);
    expect(nestedObj.blob.size).toBe(4);
    expect(nestedObj.blob.type).toBe('text/plain');

    const nestedArr = clone([new Blob(['test'], { type: 'text/plain' })]);
    expect(nestedArr[0]).toBeInstanceOf(Blob);
    expect(nestedArr[0].size).toBe(4);

    const multi = clone({
      first: new Blob(['hello'], { type: 'text/plain' }),
      second: new Blob(['world'], { type: 'text/html' }),
    });
    expect(multi.first.type).toBe('text/plain');
    expect(multi.second.type).toBe('text/html');

    const deep = clone({ level1: { level2: { level3: { blob: new Blob(['deep'], { type: 'text/plain' }) } } } });
    expect(deep.level1.level2.level3.blob).toBeInstanceOf(Blob);
    expect(deep.level1.level2.level3.blob.size).toBe(4);

    const sliced = new Blob(['header-PAYLOAD-trailer']).slice(7, 14);
    const clonedSliced = clone(sliced);
    expect(clonedSliced.size).toBe(7);
    expect(await clonedSliced.text()).toBe('PAYLOAD');
    expect(await sliced.text()).toBe('PAYLOAD');
  });

  test('File: basic, default lastModified, empty, empty name, nested, multiple, mixed with Blob (issue 20596)', async () => {
    const file = new File(['content'], 'test.txt', { type: 'text/plain', lastModified: 1234567890000 });
    const cloned = clone(file);
    expect(cloned).toBeInstanceOf(File);
    expect(cloned.name).toBe('test.txt');
    expect(cloned.size).toBe(7);
    expect(cloned.type).toBe('text/plain');
    expect(cloned.lastModified).toBe(1234567890000);
    expect(await cloned.text()).toBe('content');

    const noLm = clone(new File(['content'], 'test.txt', { type: 'text/plain' }));
    expect(noLm).toBeInstanceOf(File);
    expect(noLm.lastModified).toBeGreaterThan(0);

    const emptyFile = clone(new File([], 'empty.txt'));
    expect(emptyFile.name).toBe('empty.txt');
    expect(emptyFile.size).toBe(0);
    expect(emptyFile.type).toBe('');

    const emptyName = clone(new File([], ''));
    expect(emptyName.name).toBe('');
    expect(emptyName.size).toBe(0);

    const nestedEmptyName = clone({ emptyFile: new File([], ''), emptyBlob: new Blob([]) });
    expect(nestedEmptyName.emptyFile).toBeInstanceOf(File);
    expect(nestedEmptyName.emptyFile.name).toBe('');
    expect(nestedEmptyName.emptyBlob).toBeInstanceOf(Blob);
    expect(nestedEmptyName.emptyBlob.size).toBe(0);

    const multiFiles = clone({
      txt: new File(['hello'], 'hello.txt', { type: 'text/plain' }),
      html: new File(['world'], 'world.html', { type: 'text/html' }),
    });
    expect(multiFiles.txt.name).toBe('hello.txt');
    expect(multiFiles.html.name).toBe('world.html');

    const mixedArr = clone([
      new Blob(['blob'], { type: 'text/plain' }),
      new File(['file'], 'test.txt', { type: 'text/plain' }),
    ]);
    expect(mixedArr[0]).toBeInstanceOf(Blob);
    expect(mixedArr[1]).toBeInstanceOf(File);
    expect((mixedArr[1] as File).name).toBe('test.txt');

    const complex = {
      metadata: { timestamp: 1700000000000 },
      content: {
        blob: new Blob(['blob data'], { type: 'text/plain' }),
        files: [new File(['file data'], 'data.txt', { type: 'text/plain' }), new File(['another'], 'other.txt')],
      },
    };
    const clonedComplex = clone(complex);
    expect(clonedComplex.metadata.timestamp).toBe(1700000000000);
    expect(clonedComplex.content.blob.size).toBe(9);
    expect(clonedComplex.content.files[0].name).toBe('data.txt');
    expect(clonedComplex.content.files[1].name).toBe('other.txt');

    // Regression issue 20596
    const issue20596 = clone({
      file: new File([], 'example.txt'),
      blob: new Blob([]),
    });
    expect(issue20596).toHaveProperty('file');
    expect(issue20596).toHaveProperty('blob');
    expect(issue20596.file).toBeInstanceOf(File);
    expect(issue20596.blob).toBeInstanceOf(Blob);
    expect(issue20596.file.name).toBe('example.txt');
  });
});

// =============================================================================
// 4–8. Performance & PerformanceObserver (Node-in-Bun test-performance-*.js/mjs)
// =============================================================================
describe('Performance & PerformanceObserver (Node-in-Bun test-performance-*.js/mjs)', () => {
  test('global performance is writable/configurable and retained ref stays functional (test-performance-global.js)', () => {
    const g: Record<string, any> = {};
    const perf = installWebPerformance(g);
    expect(g.performance).toBe(perf);

    g.performance = undefined;
    expect(g.performance).toBeUndefined();
    expect(typeof perf.now).toBe('function');
    expect(typeof perf.now()).toBe('number');

    g.performance = perf;
    expect(g.performance).toBe(perf);
  });

  test('many marks: mark, getEntriesByName, and clearMarks scale cleanly (test-performance-many-marks.js)', () => {
    let tick = 0;
    const { performance } = createPerformance({ now: () => tick++, timeOrigin: 1000 });
    const COUNT = 50_000;
    for (let i = 0; i < COUNT; i++) {
      performance.mark(`mark-${i}`);
    }
    const found = performance.getEntriesByName('mark-0');
    expect(found.length).toBe(1);
    expect(found[0].name).toBe('mark-0');
    expect(found[0].startTime).toBe(0);

    const last = performance.getEntriesByName(`mark-${COUNT - 1}`);
    expect(last.length).toBe(1);
    expect(last[0].startTime).toBe(COUNT - 1);

    performance.clearMarks();
    expect(performance.getEntries().length).toBe(0);
  });

  test('measure Start to Now, A to Now, A to B delivered to PerformanceObserver (test-performance-measure.js)', async () => {
    let clock = 5;
    const { performance, PerformanceObserver } = createPerformance({ now: () => clock });
    const DELAY = 1000;
    const ALLOWED_MARGIN = 10;

    const expected = ['Start to Now', 'A to Now', 'A to B'];
    const observed: { name: string; duration: number }[] = [];

    const done = new Promise<void>((resolve) => {
      const obs = new PerformanceObserver((items: any) => {
        items.getEntries().forEach(({ name, duration }: { name: string; duration: number }) => {
          observed.push({ name, duration });
        });
        obs.disconnect();
        resolve();
      });
      obs.observe({ entryTypes: ['measure'] });
    });

    performance.mark('A');
    clock += DELAY;
    performance.measure('Start to Now');
    performance.measure('A to Now', 'A');
    performance.mark('B');
    performance.measure('A to B', 'A', 'B');

    await done;
    expect(observed.map((e) => e.name)).toEqual(expected);
    for (const entry of observed) {
      expect(entry.duration).toBeGreaterThan(DELAY - ALLOWED_MARGIN);
    }
  });

  test('measure with detail is observed and inspectable (test-performance-measure-detail.js)', async () => {
    let clock = 10;
    const { performance, PerformanceObserver } = createPerformance({ now: () => clock });

    const observed = new Promise<any[]>((resolve) => {
      const perfObserver = new PerformanceObserver((items: any) => {
        const entries = items.getEntries();
        perfObserver.disconnect();
        resolve(entries);
      });
      perfObserver.observe({ entryTypes: ['measure'] });
    });

    clock = 25;
    // W3C User Timing L3 requires at least start or end when passing PerformanceMeasureOptions
    performance.measure('sample', { start: 0, detail: 'this is detail' });

    const entries = await observed;
    expect(entries.length).toBe(1);
    expect(entries[0].name).toBe('sample');
    expect(entries[0].detail).toBe('this is detail');
    expect(inspectValue(entries[0])).toContain('this is detail');

    // Strict W3C User Timing L3 check: detail alone without start or end throws TypeError
    expect(() => performance.measure('bad', { detail: 'this is detail' })).toThrow(TypeError);
  });

  test('timeline ordering, filtering, null/undefined args, and missing-arg TypeErrors (test-performance-timeline.mjs)', async () => {
    let clock = 10;
    const { performance, PerformanceObserver } = createPerformance({ now: () => clock });

    // Order by startTime
    performance.mark('one');
    clock += 50;
    performance.mark('two');
    clock += 50;
    performance.mark('three');
    clock += 50;
    performance.measure('three', 'three');
    clock += 50;
    performance.measure('two', 'two');
    clock += 50;
    performance.measure('one', 'one');

    const entries = performance.getEntriesByType('measure');
    expect(entries.map((x: any) => x.name)).toEqual(['one', 'two', 'three']);
    const allEntries = performance.getEntries();
    expect(allEntries.map((x: any) => x.name)).toEqual(['one', 'one', 'two', 'two', 'three', 'three']);

    // Interleaved marks and measures with the same name ('a')
    clock += 50;
    performance.mark('a');
    clock += 50;
    performance.measure('a', 'a');
    clock += 50;
    performance.mark('a');
    clock += 50;
    performance.measure('a', 'one');

    const entriesByName = performance.getEntriesByName('a');
    expect(entriesByName.map((x: any) => x.entryType)).toEqual(['measure', 'mark', 'measure', 'mark']);
    const marksByName = performance.getEntriesByName('a', 'mark');
    expect(marksByName.map((x: any) => x.entryType)).toEqual(['mark', 'mark']);
    const measuresByName = performance.getEntriesByName('a', 'measure');
    expect(measuresByName.map((x: any) => x.entryType)).toEqual(['measure', 'measure']);
    const invalidTypeEntriesByName = performance.getEntriesByName('a', null as any);
    expect(invalidTypeEntriesByName.length).toBe(0);

    // getEntriesBy[Name|Type](undefined) vs 0-arg TypeError
    performance.mark(undefined as any);
    expect(performance.getEntriesByName(undefined as any).length).toBe(1);
    expect(performance.getEntriesByType(undefined as any).length).toBe(0);
    expect(() => (performance.getEntriesByName as any)()).toThrow(TypeError);
    expect(() => (performance.getEntriesByType as any)()).toThrow(TypeError);

    // Same 0-arg validation on PerformanceObserverEntryList
    const listPromise = new Promise<any>((resolve) => {
      const obs = new PerformanceObserver((list: any) => {
        obs.disconnect();
        resolve(list);
      });
      obs.observe({ type: 'mark', buffered: true });
    });
    const list = await listPromise;
    expect(() => list.getEntriesByName()).toThrow(TypeError);
    expect(() => list.getEntriesByType()).toThrow(TypeError);
    expect(list.getEntriesByName(undefined).length).toBe(1);
    expect(list.getEntriesByType(undefined).length).toBe(0);
  });
});

// =============================================================================
// 9. test-console-group.js
// =============================================================================
describe('console.group / groupCollapsed / groupEnd (Node-in-Bun test-console-group.js)', () => {
  function setup(groupIndentation?: number) {
    let stdout = '';
    let stderr = '';
    const c = createConsole(
      {
        log: (s: string) => {
          stdout += s + '\n';
        },
        warn: (s: string) => {
          stderr += s + '\n';
        },
        error: (s: string) => {
          stderr += s + '\n';
        },
      },
      groupIndentation === undefined ? {} : { groupIndentation },
    );
    return {
      c,
      getStdout: () => stdout,
      getStderr: () => stderr,
    };
  }

  test('basic group() functionality across stdout and stderr', () => {
    const { c, getStdout, getStderr } = setup();
    const expectedOut =
      'This is the outer level\n' +
      '  Level 2\n' +
      '    Level 3\n' +
      '  Back to level 2\n' +
      'Back to the outer level\n' +
      'Still at the outer level\n';
    const expectedErr = '    More of level 3\n';

    c.log('This is the outer level');
    c.group();
    c.log('Level 2');
    c.group();
    c.log('Level 3');
    c.warn('More of level 3');
    c.groupEnd();
    c.log('Back to level 2');
    c.groupEnd();
    c.log('Back to the outer level');
    c.groupEnd();
    c.log('Still at the outer level');

    expect(getStdout()).toBe(expectedOut);
    expect(getStderr()).toBe(expectedErr);
  });

  test('group indentation is tracked independently per console instance', () => {
    let stdout = '';
    const sink = {
      log: (s: string) => {
        stdout += s + '\n';
      },
    };
    const c1 = createConsole(sink);
    const c2 = createConsole(sink);

    c1.log('No indentation');
    c2.log('None here either');
    c1.group();
    c1.log('Now the first console is indenting');
    c2.log('But the second one does not');

    expect(stdout).toBe(
      'No indentation\n' +
        'None here either\n' +
        '  Now the first console is indenting\n' +
        'But the second one does not\n',
    );
  });

  test('labels and groupCollapsed() work identically', () => {
    const labeled = setup();
    labeled.c.group('This is a label');
    labeled.c.log('And this is the data for that label');
    expect(labeled.getStdout()).toBe('This is a label\n  And this is the data for that label\n');
    expect(labeled.getStderr()).toBe('');

    const collapsed = setup();
    collapsed.c.groupCollapsed('Label');
    collapsed.c.log('Level 2');
    collapsed.c.groupCollapsed();
    collapsed.c.log('Level 3');
    expect(collapsed.getStdout()).toBe('Label\n  Level 2\n    Level 3\n');
    expect(collapsed.getStderr()).toBe('');
  });

  test('multiline strings are indented on every line and internal symbols are non-enumerable', () => {
    const { c, getStdout } = setup();
    c.log('not indented');
    c.group();
    c.log('indented\nalso indented');
    expect(getStdout()).toBe('not indented\n  indented\n  also indented\n');

    const g: Record<string, any> = {};
    installWebConsole(g);
    const enumSymbols = Object.getOwnPropertySymbols(g.console).filter((sym) =>
      Object.prototype.propertyIsEnumerable.call(g.console, sym),
    );
    expect(enumSymbols).toEqual([]);
  });

  test('custom groupIndentation and parameter validation', () => {
    const { c, getStdout, getStderr } = setup(3);
    c.log('Set the groupIndentation parameter to 3');
    c.log('This is the outer level');
    c.group();
    c.log('Level 2');
    c.group();
    c.log('Level 3');
    c.warn('More of level 3');
    c.groupEnd();
    c.log('Back to level 2');
    c.groupEnd();
    c.log('Back to the outer level');
    c.groupEnd();
    c.log('Still at the outer level');

    expect(getStdout()).toBe(
      'Set the groupIndentation parameter to 3\n' +
        'This is the outer level\n' +
        '   Level 2\n' +
        '      Level 3\n' +
        '   Back to level 2\n' +
        'Back to the outer level\n' +
        'Still at the outer level\n',
    );
    expect(getStderr()).toBe('      More of level 3\n');

    // groupIndentation: 0 disables indentation cleanly
    const zero = setup(0);
    zero.c.group('top');
    zero.c.log('no indent');
    expect(zero.getStdout()).toBe('top\nno indent\n');

    // TypeError for non-numbers
    for (const invalid of [null, 'str', [], false, true, {}]) {
      let err: any;
      try {
        createConsole({}, { groupIndentation: invalid as any });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(TypeError);
      expect(err.code).toBe('ERR_INVALID_ARG_TYPE');
    }

    // RangeError for non-integers
    for (const invalid of [NaN, 1.01, Infinity, -Infinity]) {
      let err: any;
      try {
        createConsole({}, { groupIndentation: invalid });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(RangeError);
      expect(err.code).toBe('ERR_OUT_OF_RANGE');
      expect(err.message).toMatch(/an integer/);
    }

    // RangeError for out-of-range integers
    for (const invalid of [-1, 1001]) {
      let err: any;
      try {
        createConsole({}, { groupIndentation: invalid });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(RangeError);
      expect(err.code).toBe('ERR_OUT_OF_RANGE');
      expect(err.message).toMatch(/>= 0 && <= 1000/);
    }
  });
});

// =============================================================================
// 10. console-log-utf16.fixture.js & console-log-utf16.test.ts
// =============================================================================
describe('console.log: large UTF-16 strings (Bun console-log-utf16.test.ts)', () => {
  test('logs 10,000 lines of CJK UTF-16 text verbatim without truncation', () => {
    const out: string[] = [];
    const g: Record<string, any> = {
      console: {
        log: (s: string) => out.push(s),
      },
    };
    installWebConsole(g);

    const expected = Array(10000).fill('肉醬意大利粉').join('\n');
    g.console.log(expected);
    expect(out.length).toBe(1);
    expect(out[0]).toBe(expected);
  });
});

// =============================================================================
// 11. console-timeLog.js & console-timeLog.expected.txt
// =============================================================================
describe('console.timeLog (Bun console-timeLog.js)', () => {
  test('formats all data types without substituting format specifiers', () => {
    let clock = 10;
    const lines: string[] = [];
    const con = createConsole(
      {
        log: (s: string) => lines.push(s),
      },
      { now: () => clock },
    );

    con.time('label');
    clock = 10.0;
    con.timeLog('label');
    clock = 10.06;
    con.timeLog('label', 'Hello World!');
    clock = 10.09;
    con.timeLog('label', 'a %s b', 'c', 'd');
    clock = 10.11;
    con.timeLog('label', 0, -0, 123, -123, 123.567, -123.567, Infinity, -Infinity);
    clock = 10.14;
    con.timeLog('label', true, false);
    clock = 10.15;
    con.timeLog('label', null, undefined);
    clock = 10.17;
    con.timeLog('label', Symbol('Symbol Description'));
    clock = 10.22;
    con.timeLog('label', new Date(Math.pow(2, 34) * 56));
    clock = 10.29;
    con.timeLog('label', [123, 456, 789]);
    clock = 10.34;
    con.timeLog('label', { name: 'foo' });
    clock = 10.37;
    con.timeLog('label', { a: 123, b: 456, c: 789 });
    clock = 10.39;
    con.timeEnd('label');

    expect(lines).toEqual([
      'label: 0ms',
      'label: 0.06ms Hello World!',
      'label: 0.09ms a %s b c d',
      'label: 0.11ms 0 -0 123 -123 123.567 -123.567 Infinity -Infinity',
      'label: 0.14ms true false',
      'label: 0.15ms null undefined',
      'label: 0.17ms Symbol(Symbol Description)',
      'label: 0.22ms 2000-06-27T02:24:34.304Z',
      'label: 0.29ms [ 123, 456, 789 ]',
      "label: 0.34ms { name: 'foo' }",
      'label: 0.37ms { a: 123, b: 456, c: 789 }',
      'label: 0.39ms',
    ]);
  });
});

// =============================================================================
// 12. console-table.test.ts & console-table-json-fixture.json
// =============================================================================
const TABLE_JSON_FIXTURE = [
  {
    title: 'Respond handling issue for Most of Google Cloud API (vision, document, etc.)',
    state: 'open',
    created_at: '2023-12-30T04:43:36Z',
    id: 2060630898,
  },
  {
    title: '@elastic/elasticsearch@8.11.0 not working due to missing undici.Pool.request',
    state: 'open',
    created_at: '2023-12-29T20:26:07Z',
    id: 2060382675,
  },
  { title: 'fs.watch skips save events', state: 'open', created_at: '2023-12-29T14:00:48Z', id: 2060059045 },
  {
    title: 'Remix running with node, not bun',
    state: 'open',
    created_at: '2023-12-29T13:52:26Z',
    id: 2060043035,
  },
  {
    title: '`fetch` upload with formdata is different than node',
    state: 'open',
    created_at: '2023-12-29T13:04:03Z',
    id: 2059869225,
  },
  {
    title: 'Error throw with an object causes an empty error log line',
    state: 'open',
    created_at: '2023-12-29T12:35:33Z',
    id: 2059655921,
  },
  {
    title: 'setTimeout is 4x slower than node',
    state: 'open',
    created_at: '2023-12-29T12:28:59Z',
    id: 2059611949,
  },
  {
    title: 'Failing when adding new "workspace:*" dependencies',
    state: 'open',
    created_at: '2023-12-29T12:04:12Z',
    id: 2059483332,
  },
  {
    title: 'feat(build): adjust arch linux auto detect to include manjaro',
    state: 'open',
    created_at: '2023-12-29T11:18:32Z',
    id: 2059335554,
  },
  {
    title: 'Make next-build test less flaky',
    state: 'open',
    created_at: '2023-12-29T10:06:08Z',
    id: 2059272416,
  },
  {
    title: 'Try to make fs.watch tests less flaky',
    state: 'open',
    created_at: '2023-12-29T08:14:46Z',
    id: 2059184911,
  },
  {
    title: 'Compile code that relies on Workers',
    state: 'open',
    created_at: '2023-12-29T00:33:49Z',
    id: 2058961498,
  },
  {
    title: 'Add --ignore-scripts option on bun install command shown in the benchmark',
    state: 'open',
    created_at: '2023-12-28T23:09:55Z',
    id: 2058931278,
  },
  {
    title: 'fix: add ws properties to BunWebSocketMocked prototype',
    state: 'open',
    created_at: '2023-12-28T21:24:26Z',
    id: 2058831269,
  },
  {
    title: 'WebSocket "close" event not firing',
    state: 'open',
    created_at: '2023-12-28T19:25:01Z',
    id: 2058755917,
  },
  {
    title: "Bun's `ws` mock is missing readonly instance members",
    state: 'open',
    created_at: '2023-12-28T17:48:58Z',
    id: 2058684399,
  },
  {
    title: 'Bun.Glob onlyDirectories Support',
    state: 'open',
    created_at: '2023-12-28T15:13:38Z',
    id: 2058550162,
  },
  {
    title:
      "React@canary ssr with suspense got 'Welcome to Bun! To get started, return a Response object.' in middle of response",
    state: 'open',
    created_at: '2023-12-28T12:19:38Z',
    id: 2058371954,
  },
  {
    title: "Bun.build with sourcemap: 'inline' changes assets imports URLs",
    state: 'open',
    created_at: '2023-12-28T11:10:37Z',
    id: 2058308543,
  },
  { title: "Can't build with knex module", state: 'open', created_at: '2023-12-28T10:24:59Z', id: 2058264026 },
  {
    title: 'OutgoingResponse.writeHead should work',
    state: 'open',
    created_at: '2023-12-28T08:00:59Z',
    id: 2058121229,
  },
  {
    title: 'Add Scoop installation reference for Windows',
    state: 'open',
    created_at: '2023-12-28T07:21:55Z',
    id: 2058087851,
  },
  {
    title: 'Multer-s3 breaks on bun but works fine with node when contentType: multerS3.AUTO_CONTENT_TYPE',
    state: 'open',
    created_at: '2023-12-28T03:32:57Z',
    id: 2057948132,
  },
  { title: 'HuggingFace failure', state: 'open', created_at: '2023-12-28T02:08:48Z', id: 2057908659 },
  {
    title: 'Unable to handle test generation helper correctly',
    state: 'open',
    created_at: '2023-12-28T01:06:19Z',
    id: 2057880878,
  },
  {
    title: 'peerDependencies not honored over dependencies when both are specified',
    state: 'open',
    created_at: '2023-12-27T20:09:48Z',
    id: 2057739037,
  },
  {
    title: "Cannot find module 'backend/node_modules/prisma/build/index.js'",
    state: 'open',
    created_at: '2023-12-27T14:31:15Z',
    id: 2057441216,
  },
  {
    title: 'Segmentation Fault Crash when using Prisma',
    state: 'open',
    created_at: '2023-12-27T10:28:07Z',
    id: 2057197057,
  },
  {
    title: 'Ensure duplicated `devDependencies` are chosen before `dependencies`',
    state: 'open',
    created_at: '2023-12-27T09:32:40Z',
    id: 2057137439,
  },
  {
    title: 'Enhancing trusted dependency list with checksums and blacklists',
    state: 'open',
    created_at: '2023-12-27T09:17:21Z',
    id: 2057121878,
  },
];

describe('console.table (Bun console-table.test.ts)', () => {
  function runTable(data: unknown, properties?: string[]): string {
    const out: string[] = [];
    const con = createConsole({ log: (s: string) => out.push(s) });
    con.table(data, properties as any);
    return out.join('\n');
  }

  function assertUniformBox(rendered: string) {
    const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');
    const lines = rendered.split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines[0].startsWith('┌')).toBe(true);
    expect(lines[lines.length - 1].startsWith('└')).toBe(true);
    const widths = lines.map((l) => stripAnsi(l).length);
    expect(new Set(widths).size).toBe(1);
  }

  test('throws when second arg is invalid', () => {
    const con = createConsole({ log: () => {} });
    expect(() => con.table({})).not.toThrow();
    expect(() => con.table({}, [])).not.toThrow();
    expect(() => con.table({}, 'invalid' as any)).toThrow(TypeError);
  });

  test('all standard input shapes: primitives, objects, arrays, mixed, Set, Map, properties, unicode, nested values, Headers, numeric keys', () => {
    // Primitives fall back to log
    expect(runTable(42)).toBe('42');
    expect(runTable('bun')).toBe('bun');

    // Empty object & empty array
    const emptyObj = runTable({});
    assertUniformBox(emptyObj);
    expect(emptyObj).toContain('(index)');

    const emptyArr = runTable([]);
    assertUniformBox(emptyArr);

    // Plain object & plain array
    const objTable = runTable({ a: 42, b: 'bun' });
    assertUniformBox(objTable);
    expect(objTable).toContain('Values');
    expect(objTable).toContain('42');
    expect(objTable).toContain("'bun'");

    const plainArr = runTable([42, 'bun']);
    assertUniformBox(plainArr);
    expect(plainArr).toContain('Values');

    // Array of objects, differing props, mixed primitive + object
    const diffProps = runTable([{ b: 'bun' }, { a: 42 }]);
    assertUniformBox(diffProps);
    expect(diffProps.indexOf('│ b')).toBeLessThan(diffProps.indexOf('│ a'));

    const mixed = runTable([{ a: 42, b: 'bun' }, 42]);
    assertUniformBox(mixed);
    expect(mixed).toContain('│ a');
    expect(mixed).toContain('│ b');
    expect(mixed).toContain('│ Values');

    // Set & Map
    const setTable = runTable(new Set([42, 'bun']));
    assertUniformBox(setTable);
    expect(setTable).toContain('42');
    expect(setTable).toContain("'bun'");

    const mapTable = runTable(
      new Map<any, any>([
        ['a', 42],
        ['b', 'bun'],
        [42, 'c'],
      ]),
    );
    assertUniformBox(mapTable);
    expect(mapTable).toContain('Key');
    expect(mapTable).toContain('Values');
    expect(mapTable).toContain("'c'");

    // Properties filter (ordering & missing column 'c') and empty properties list
    const filtered = runTable([{ a: 42, b: 'bun' }], ['b', 'c', 'a']);
    assertUniformBox(filtered);
    expect(filtered.indexOf('│ b')).toBeLessThan(filtered.indexOf('│ c'));
    expect(filtered.indexOf('│ c')).toBeLessThan(filtered.indexOf('│ a'));

    const emptyProps = runTable([{ a: 42, b: 'bun' }], []);
    assertUniformBox(emptyProps);
    expect(emptyProps).not.toContain("'bun'");

    // Interesting character (CJK)
    const cjk = runTable({ a: '_字' });
    assertUniformBox(cjk);
    expect(cjk).toContain("'_字'");

    // Nested values array (object, array, Set, Map)
    const nested = runTable([
      { value: { a: 42, b: 'bun' } },
      { value: [42, 'bun'] },
      { value: new Set([42, 'bun']) },
      {
        value: new Map<any, any>([
          [42, 'bun'],
          ['bun', 42],
        ]),
      },
    ]);
    assertUniformBox(nested);
    expect(nested).toContain("{ a: 42, b: 'bun' }");
    expect(nested).toContain("[ 42, 'bun' ]");
    expect(nested).toContain("Set(2) { 42, 'bun' }");
    expect(nested).toContain("Map(2) { 42 => 'bun', 'bun' => 42 }");

    // Headers
    const headersTable = runTable(
      new Headers([
        ['abc', 'bun'],
        ['potato', 'tomato'],
      ]),
    );
    assertUniformBox(headersTable);
    expect(headersTable).toContain('abc');
    expect(headersTable).toContain("'bun'");
    expect(headersTable).toContain('potato');
    expect(headersTable).toContain("'tomato'");

    // Numeric keys
    const numKeys = runTable({ test: { '10': 123, '100': 154 } });
    assertUniformBox(numKeys);
    expect(numKeys).toContain('10');
    expect(numKeys).toContain('100');
    expect(numKeys).toContain('123');
    expect(numKeys).toContain('154');
  });

  test('30-row JSON fixture, ANSI colors, and repeat-50 determinism', () => {
    const jsonTable = runTable(TABLE_JSON_FIXTURE);
    assertUniformBox(jsonTable);
    expect(jsonTable.split('\n').length).toBe(30 + 4);
    expect(jsonTable).toContain('2060630898');
    expect(jsonTable).toContain('2057121878');
    expect(jsonTable).toContain('HuggingFace failure');

    const ansify = (str: string) => `\u001b[31m${str}\u001b[39m`;
    const ansiObj = {
      [ansify('hello')]: ansify('this is a long string with ansi color codes'),
      [ansify('world')]: ansify('this is another long string with ansi color'),
      [ansify('foo')]: ansify('bar'),
    };
    assertUniformBox(runTable(ansiObj));

    const baseline = formatConsoleTable([{ n: 8 }])!;
    for (let i = 0; i < 50; i++) {
      expect(formatConsoleTable([{ n: 8 }])).toBe(baseline);
    }
  });

  test('reads every getter, generator, Proxy [[Get]], and reordered row key EXACTLY ONCE', () => {
    // 1. Enumerable getter on array row
    let calls1 = 0;
    const row1 = {};
    Object.defineProperty(row1, 'x', { get: () => ++calls1, enumerable: true });
    const out1 = formatConsoleTable([row1])!;
    expect(calls1).toBe(1);
    expect(out1).toContain('│ 0       │ 1 │');

    // 2. Enumerable getter with explicit properties list
    let calls2 = 0;
    const row2 = {};
    Object.defineProperty(row2, 'x', { get: () => ++calls2, enumerable: true });
    const out2 = formatConsoleTable([row2], ['x'])!;
    expect(calls2).toBe(1);
    expect(out2).toContain('│ 0       │ 1 │');

    // 3. Getter on plain-object row key
    let calls3 = 0;
    const data3 = {};
    Object.defineProperty(data3, 'r', {
      get() {
        calls3++;
        return { a: calls3 };
      },
      enumerable: true,
    });
    const out3 = formatConsoleTable(data3)!;
    expect(calls3).toBe(1);
    expect(out3).toContain('│ r       │ 1 │');

    // 4. Generator consumed once
    function* rows() {
      yield { a: 1 };
      yield { a: 2 };
    }
    const outGen = formatConsoleTable(rows())!;
    expect(outGen).toContain('│ 0       │ 1 │');
    expect(outGen).toContain('│ 1       │ 2 │');

    // 5. Getter on primitive routed to Values column
    let calls5 = 0;
    const data5 = {};
    Object.defineProperty(data5, 'a', { get: () => ++calls5, enumerable: true });
    const out5 = formatConsoleTable(data5)!;
    expect(calls5).toBe(1);
    expect(out5).toContain('Values');
    expect(out5).toContain('│ a       │ 1      │');

    // 6. 64-row getter table retains every single read value
    const N = 64;
    const getterRows = Array.from({ length: N }, (_, i) => ({
      get x() {
        return { id: i };
      },
    }));
    const out64 = formatConsoleTable(getterRows)!;
    const missing: number[] = [];
    for (let i = 0; i < N; i++) {
      if (!out64.includes(`{ id: ${i} }`)) missing.push(i);
    }
    expect(missing).toEqual([]);

    // 7. Row whose key order differs from column order
    const outReordered = formatConsoleTable([{ a: 1 }, { b: 2, a: 3 }])!;
    assertUniformBox(outReordered);
    const reorderedLines = outReordered.split('\n');
    expect(reorderedLines[1]).toContain('│ a │ b │');
    expect(reorderedLines[3]).toContain('│ 0       │ 1 │   │');
    expect(reorderedLines[4]).toContain('│ 1       │ 3 │ 2 │');

    // 8. Proxy row renders [[Get]] value
    const proxyRow = new Proxy({ x: 'FROM_TARGET' }, { get: () => 'FROM_GET' });
    const outProxy = formatConsoleTable([proxyRow])!;
    assertUniformBox(outProxy);
    expect(outProxy).toContain("'FROM_GET'");
    expect(outProxy).not.toContain('FROM_TARGET');
  });
});

// =============================================================================
// 13. Full sandbox integration (structuredClone + performance + console + idle)
// =============================================================================
describe('Full mock-global integration (structuredClone + performance + console + idle)', () => {
  test('all four runtime APIs install cleanly together onto a bare global object', async () => {
    const logs: string[] = [];
    const g: Record<string, any> = {
      setTimeout,
      clearTimeout,
      console: { log: (s: string) => logs.push(s) },
    };
    installStructuredClone(g);
    installWebPerformance(g);
    installWebConsole(g);
    installIdleCallback(g);

    g.performance.mark('start', { detail: { step: 1 } });
    const deadline = await new Promise<any>((resolve) => g.requestIdleCallback(resolve));
    expect(deadline.didTimeout).toBe(false);
    expect(deadline.timeRemaining()).toBeGreaterThanOrEqual(0);
    expect(deadline.timeRemaining()).toBeLessThanOrEqual(50);

    const clonedDetail = g.structuredClone(g.performance.getEntriesByName('start')[0].detail);
    expect(clonedDetail).toEqual({ step: 1 });

    g.console.group('boot');
    g.console.log('step=%d', clonedDetail.step);
    g.console.groupEnd();
    expect(logs).toEqual(['boot', '  step=1']);
  });
});

// =============================================================================
// 14. host-runtime.js: live-Hermes global replacement order & Bun timer/microtask tests
//     (ported from Bun setTimeout.test.js, setInterval.test.js, microtask.test.js)
// =============================================================================
describe('host-runtime.js: live-Hermes wiring & timer/microtask semantics', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const hostRuntimeUrl = pathToFileURL(resolve(here, 'host-runtime.js')).href;

  function runIsolatedModule(body: string): any {
    const script = `
      globalThis.__BAKE_WEB_FETCH__ = true;
      globalThis.__BAKE_WEB_SOCKET__ = false;
      globalThis.__BAKE_WEB_CRYPTO__ = false;
      globalThis.__BAKE_DIALOGS__ = false;
      globalThis.__BAKE_VISIBILITY__ = false;
      globalThis.__BAKE_VISUAL_VIEWPORT__ = false;
      globalThis.__BAKE_VIEW_REF__ = false;
      globalThis.__BAKE_PAGE_ELEMENTS__ = false;
      globalThis.__BAKE_ELEMENT_API__ = false;
      globalThis.__BAKE_CANVAS__ = false;
      globalThis.__BAKE_MEDIA__ = false;
      globalThis.__BAKE_POPOVER__ = false;
      globalThis.__BAKE_PHASE_TIMINGS__ = false;
      globalThis.__BAKE_DEV__ = false;
      globalThis.__BAKE_FRAME_EXCLUDED__ = false;
      const HOST_RUNTIME_URL = ${JSON.stringify(hostRuntimeUrl)};
      const result = await (async () => {
        ${body}
      })();
      process.stdout.write(JSON.stringify(result));
    `;
    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
    });
    return JSON.parse(stdout);
  }

  test('replaces bare C++ bake_jsi stubs in dependency order while preserving native performance clock', () => {
    const out = runIsolatedModule(`
      // Simulate bare C++ bootstrap stubs installed by bake_jsi.cpp on live Hermes:
      class StubDOMException extends Error {
        constructor(m, n) { super(m); this.name = n || 'Error'; }
      }
      StubDOMException.INDEX_SIZE_ERR = 1; // Previously fooled host-runtime's force check!
      class StubAbortSignal { constructor() { this.aborted = false; } }
      class StubAbortController { constructor() { this.signal = new StubAbortSignal(); } abort() {} }
      class StubURL { constructor(s) { this.href = s; } }
      const stubStructuredClone = () => { throw new Error('stub'); };
      let nativeTicks = 123.5;
      const stubPerf = { timeOrigin: 1700000000000, now() { return nativeTicks; } };

      globalThis.DOMException = StubDOMException;
      globalThis.AbortSignal = StubAbortSignal;
      globalThis.AbortController = StubAbortController;
      globalThis.URL = StubURL;
      globalThis.structuredClone = stubStructuredClone;
      globalThis.performance = stubPerf;
      globalThis.EventTarget = undefined;
      globalThis.Event = undefined;
      globalThis.CustomEvent = undefined;
      globalThis.Blob = undefined;
      globalThis.File = undefined;

      await import(HOST_RUNTIME_URL);

      const de = new globalThis.DOMException('oops', { name: 'AbortError', cause: 'root' });
      const ac = new globalThis.AbortController();
      const anySig = globalThis.AbortSignal.any([ac.signal]);
      const blob = new globalThis.Blob(['hi'], { type: 'text/plain' });
      const clonedBlob = globalThis.structuredClone(blob);
      const clonedDe = globalThis.structuredClone(de);

      const now1 = globalThis.performance.now();
      nativeTicks = 250.25;
      const now2 = globalThis.performance.now();

      return {
        domExReplaced: globalThis.DOMException !== StubDOMException,
        domExCause: de.cause,
        domExLength: globalThis.DOMException.length,
        abortReplaced: globalThis.AbortController !== StubAbortController,
        abortIsEventTarget: ac.signal instanceof globalThis.EventTarget,
        abortAnyWorks: anySig instanceof globalThis.AbortSignal,
        urlReplaced: globalThis.URL !== StubURL,
        urlCanParse: globalThis.URL.canParse('https://example.com'),
        cloneReplaced: globalThis.structuredClone !== stubStructuredClone,
        clonedBlobText: await clonedBlob.text(),
        clonedDeCause: clonedDe.cause,
        clonedDeIsDomEx: clonedDe instanceof globalThis.DOMException,
        perfIsEventTarget: globalThis.performance instanceof globalThis.EventTarget,
        perfOwnKeys: Object.keys(globalThis.performance),
        perfTimeOrigin: globalThis.performance.timeOrigin,
        now1,
        now2,
      };
    `);

    expect(out).toEqual({
      domExReplaced: true,
      domExCause: 'root',
      domExLength: 0,
      abortReplaced: true,
      abortIsEventTarget: true,
      abortAnyWorks: true,
      urlReplaced: true,
      urlCanParse: true,
      cloneReplaced: true,
      clonedBlobText: 'hi',
      clonedDeCause: 'root',
      clonedDeIsDomEx: true,
      perfIsEventTarget: true,
      perfOwnKeys: [],
      perfTimeOrigin: 1700000000000,
      now1: 123.5,
      now2: 250.25,
    });
  });

  test('setTimeout, setInterval, clearTimeout, clearInterval, cancelAnimationFrame & queueMicrotask (Bun timers tests)', async () => {
    // --- Mode A: Native-wrapped timers (simulating live Hermes bake_jsi timers) ---
    let nextNativeId = 1;
    const nativeScheduled: Array<{ kind: string; id: number; delay: number; args: unknown[] }> = [];
    const nativeCleared: number[] = [];
    const nativeRafCleared: number[] = [];
    const gNative: Record<string, any> = {
      setTimeout(_fn: unknown, delay: number, ...args: unknown[]) {
        const id = nextNativeId++;
        nativeScheduled.push({ kind: 'timeout', id, delay, args });
        return id;
      },
      setInterval(_fn: unknown, delay: number, ...args: unknown[]) {
        const id = nextNativeId++;
        nativeScheduled.push({ kind: 'interval', id, delay, args });
        return id;
      },
      clearTimeout(id: number) {
        nativeCleared.push(id);
      },
      clearInterval(id: number) {
        nativeCleared.push(id);
      },
      cancelAnimationFrame(id: number) {
        nativeRafCleared.push(id);
      },
      queueMicrotask(fn: () => void) {
        Promise.resolve().then(fn);
      },
    };
    installHostTimers(gNative, { useNative: true });

    const nativeLengths = {
      setTimeout: gNative.setTimeout.length,
      setInterval: gNative.setInterval.length,
      clearTimeout: gNative.clearTimeout.length,
      clearInterval: gNative.clearInterval.length,
      queueMicrotask: gNative.queueMicrotask.length,
    };

    const throwsTypeError = (fn: () => unknown) => {
      try {
        fn();
        return false;
      } catch (e) {
        return e instanceof TypeError;
      }
    };

    const validation = {
      timeoutNoArgs: throwsTypeError(() => gNative.setTimeout()),
      timeoutNonFn: throwsTypeError(() => gNative.setTimeout('code', 10)),
      intervalNoArgs: throwsTypeError(() => gNative.setInterval()),
      intervalNonFn: throwsTypeError(() => gNative.setInterval(123, 10)),
      timeoutBigInt: throwsTypeError(() => gNative.setTimeout(() => {}, 10n)),
      intervalBigInt: throwsTypeError(() => gNative.setInterval(() => {}, 10n)),
      microtaskNoArgs: throwsTypeError(() => gNative.queueMicrotask()),
      microtaskNonFn: throwsTypeError(() => gNative.queueMicrotask(1234)),
    };

    // Overflow & delay clamping (> 0x7fffffff -> 0, 0x7fffffff preserved, negative/NaN/Infinity -> 0)
    gNative.setTimeout(() => {}, 2 ** 31);
    gNative.setTimeout(() => {}, 1e20);
    gNative.setTimeout(() => {}, Infinity);
    gNative.setTimeout(() => {}, -50);
    gNative.setTimeout(() => {}, NaN);
    gNative.setTimeout(() => {}, 0x7fffffff, 'a', 'b');
    gNative.setInterval(() => {}, 2 ** 31 + 5);

    // Non-integer / out-of-range clearTimeout / clearInterval / cancelAnimationFrame are no-ops
    const asDouble = (n: number) => new Float64Array([n])[0];
    gNative.clearTimeout(1 + 0.5);
    gNative.clearTimeout(-0);
    gNative.clearTimeout(NaN);
    gNative.clearTimeout(Infinity);
    gNative.clearTimeout(-(2 ** 31) - 1);
    gNative.clearTimeout(1 + 2 ** 32);
    gNative.clearTimeout(1n);
    gNative.clearTimeout(Symbol('x'));
    gNative.clearTimeout(asDouble(2));
    gNative.clearInterval('3');
    gNative.cancelAnimationFrame(4 + 0.5);
    gNative.cancelAnimationFrame(4);

    // --- Mode B: Fallback post('timer') timers (without __bn) ---
    const posted: Array<{ kind: string; data: unknown }> = [];
    const gFallback: Record<string, any> = {};
    installHostTimers(gFallback, {
      postFn: (kind: string, json: string) => posted.push({ kind, data: JSON.parse(json) }),
      useNative: false,
    });

    const fired: unknown[][] = [];
    const t1 = gFallback.setTimeout((...a: unknown[]) => fired.push(['t1', ...a]), 15, 'foo', 'bar');
    const t2 = gFallback.setTimeout(() => fired.push(['t2']), 10);
    const t3 = gFallback.setInterval(() => fired.push(['t3']), 25);

    // Float & overflow clears must NOT cancel t2
    gFallback.clearTimeout(t2 + 0.5);
    gFallback.clearTimeout(t2 + 2 ** 32);
    gFallback.clearTimeout(NaN);
    gFallback.clearTimeout(asDouble(t1)); // DOES cancel t1

    gFallback.__bakeTimer(t1); // cancelled -> does not fire
    gFallback.__bakeTimer(t2); // kept -> fires once
    gFallback.__bakeTimer(t2); // already removed -> does not fire again
    gFallback.__bakeTimer(t3); // interval fires and reschedules
    gFallback.clearInterval(t3 + 0.5); // no-op -> t3 stays alive
    gFallback.__bakeTimer(t3); // fires second time
    gFallback.clearTimeout(t3); // clearTimeout cancels interval too
    gFallback.__bakeTimer(t3); // stopped

    // --- Mode C: queueMicrotask FIFO + nested order (Bun microtask.test.js) ---
    const order: number[] = [];
    await new Promise<void>((resolveDone) => {
      gFallback.queueMicrotask(() => {
        order.push(0);
        gFallback.queueMicrotask(() => order.push(3));
      });
      gFallback.queueMicrotask(() => {
        order.push(1);
        gFallback.queueMicrotask(() => {
          order.push(4);
          gFallback.queueMicrotask(() => order.push(6));
        });
      });
      gFallback.queueMicrotask(() => {
        order.push(2);
        gFallback.queueMicrotask(() => {
          order.push(5);
          gFallback.queueMicrotask(() => {
            order.push(7);
            resolveDone();
          });
        });
      });
    });

    expect(nativeLengths).toEqual({
      setTimeout: 1,
      setInterval: 1,
      clearTimeout: 0,
      clearInterval: 0,
      queueMicrotask: 1,
    });
    expect({
      setTimeout: gFallback.setTimeout.length,
      setInterval: gFallback.setInterval.length,
      clearTimeout: gFallback.clearTimeout.length,
      clearInterval: gFallback.clearInterval.length,
      queueMicrotask: gFallback.queueMicrotask.length,
    }).toEqual(nativeLengths);
    expect(validation).toEqual({
      timeoutNoArgs: true,
      timeoutNonFn: true,
      intervalNoArgs: true,
      intervalNonFn: true,
      timeoutBigInt: true,
      intervalBigInt: true,
      microtaskNoArgs: true,
      microtaskNonFn: true,
    });
    expect(nativeScheduled.map((s) => s.delay)).toEqual([0, 0, 0, 0, 0, 0x7fffffff, 0]);
    expect(nativeCleared).toEqual([2, 3]);
    expect(nativeRafCleared).toEqual([4]);
    expect(fired).toEqual([['t2'], ['t3'], ['t3']]);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
