// node --test packages/core/src/web-crypto.test.ts
// crypto.getRandomValues / randomUUID on the native targets (web-crypto.js), checked against
// node's own Web Crypto (the same errors Chromium throws) with a fake core random source,
// plus ported Bun & Deno conformance tests.
import assert from 'node:assert/strict';
import { randomBytes, webcrypto } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MAX_RANDOM_BYTES, installWebCrypto } from './web-crypto.js';

/** A Hermes-like global and a fake `__bakeRandomWords` that records each count. */
function sandbox(words = (n: number) => [...new Uint32Array(randomBytes(n * 4).buffer)]) {
  const calls: number[] = [];
  const g: any = {
    __bakeRandomWords: (n: number) => {
      calls.push(n);
      return words(n);
    },
  };
  installWebCrypto(g);
  return { g, calls };
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('randomUUID: RFC 4122 version 4, lowercase, unique', () => {
  const { g } = sandbox();
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const id = g.crypto.randomUUID();
    assert.match(id, UUID_V4);
    seen.add(id);
  }
  assert.equal(seen.size, 2000);
});

test('randomUUID: version and variant bits are forced over all-ones and all-zeros bytes', () => {
  assert.equal(sandbox((n) => Array(n).fill(0xffffffff)).g.crypto.randomUUID(), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.equal(sandbox((n) => Array(n).fill(0)).g.crypto.randomUUID(), '00000000-0000-4000-8000-000000000000');
});

test('randomUUID: bytes in order from the words, little-endian', () => {
  const { g, calls } = sandbox(() => [0x03020100, 0x07060504, 0x0b0a0908, 0x0f0e0d0c]);
  assert.equal(g.crypto.randomUUID(), '00010203-0405-4607-8809-0a0b0c0d0e0f');
  assert.deepEqual(calls, [4]);
});

test('getRandomValues: fills every integer array type and returns it', () => {
  const { g } = sandbox((n) => Array(n).fill(0xa5a5a5a5));
  for (const T of [
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    BigInt64Array,
    BigUint64Array,
  ]) {
    const a = new T(5);
    assert.equal(g.crypto.getRandomValues(a), a, T.name);
    assert.deepEqual([...new Uint8Array(a.buffer)], Array(a.byteLength).fill(0xa5), T.name);
  }
});

test('getRandomValues: asks for whole words and fills only the view', () => {
  const { g, calls } = sandbox((n) => Array(n).fill(0xffffffff));
  const buffer = new Uint8Array(16);
  g.crypto.getRandomValues(buffer.subarray(3, 8));
  assert.deepEqual([...buffer], [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(calls, [2]);
  g.crypto.getRandomValues(new Uint8Array(0));
  assert.deepEqual(calls, [2], 'an empty view asks the core for nothing');
});

test('getRandomValues: 65536 bytes fill, 65537 is a QuotaExceededError (as Chromium)', () => {
  const { g, calls } = sandbox();
  g.crypto.getRandomValues(new Uint8Array(MAX_RANDOM_BYTES));
  g.crypto.getRandomValues(new Uint32Array(MAX_RANDOM_BYTES / 4));
  assert.deepEqual(calls, [16384, 16384]);
  for (const c of [g.crypto, webcrypto]) {
    assert.throws(
      () => c.getRandomValues(new Uint8Array(MAX_RANDOM_BYTES + 1)),
      (e: any) => e.name === 'QuotaExceededError' && e.code === 22,
    );
  }
  assert.deepEqual(calls, [16384, 16384]);
});

test('getRandomValues: float arrays and DataView are a TypeMismatchError; non-views a TypeError', () => {
  const { g } = sandbox();
  for (const c of [g.crypto, webcrypto]) {
    for (const a of [new Float32Array(4), new Float64Array(4), new DataView(new ArrayBuffer(4))]) {
      assert.throws(
        () => c.getRandomValues(a),
        (e: any) => e.name === 'TypeMismatchError' && e.code === 17,
        `${a}`,
      );
    }
  }
  // Chromium's WebIDL check (node throws TypeMismatchError here instead).
  for (const a of [[1, 2, 3], new ArrayBuffer(4), null, undefined, {}, 'abc', 4]) {
    assert.throws(
      () => g.crypto.getRandomValues(a),
      {
        name: 'TypeError',
        message: "Failed to execute 'getRandomValues' on 'Crypto': parameter 1 is not of type 'ArrayBufferView'.",
      },
      String(a),
    );
  }
  assert.throws(() => g.crypto.getRandomValues(), TypeError);
  assert.ok(new g.DOMException('x', 'TypeMismatchError') instanceof Error);
});

test('methods called on anything but crypto: Illegal invocation (as Chromium)', () => {
  const { g } = sandbox();
  const { getRandomValues, randomUUID } = g.crypto;
  assert.throws(() => getRandomValues(new Uint8Array(1)), { name: 'TypeError', message: 'Illegal invocation' });
  assert.throws(() => randomUUID(), { name: 'TypeError', message: 'Illegal invocation' });
  assert.match(randomUUID.call(g.crypto), UUID_V4);
  assert.equal(g.crypto.getRandomValues.bind(g.crypto)(new Uint8Array(2)).length, 2);
});

test('crypto.subtle is undefined, the methods live on the prototype (the bake traps shadow them)', () => {
  const { g } = sandbox();
  assert.equal(g.crypto.subtle, undefined);
  assert.equal(Object.keys(g.crypto).length, 0);
  assert.equal(typeof Object.getPrototypeOf(g.crypto).randomUUID, 'function');
  assert.equal(Object.prototype.toString.call(g.crypto), '[object Crypto]');
});

test('an existing crypto is kept; a runtime without the random source fails with NotSupportedError', () => {
  const own = {};
  const g: any = { crypto: own };
  assert.equal(installWebCrypto(g), own);
  const old: any = {};
  installWebCrypto(old);
  assert.throws(
    () => old.crypto.randomUUID(),
    (e: any) => e.name === 'NotSupportedError' && /update the app binary/.test(e.message),
  );
});

test("bake build's layout preview (no core) gets zero bytes instead of an error", () => {
  const g: any = { __bakeBakePreview: true };
  installWebCrypto(g);
  assert.equal(g.crypto.randomUUID(), '00000000-0000-4000-8000-000000000000');
});

// ------------------------------------------------------------------ Ported from Bun / Deno Web Crypto conformance tests

describe('Deno random.test.ts conformance', () => {
  const { g } = sandbox();

  test('getRandomValues fills Int8Array', () => {
    const arr = new Int8Array(32);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Int8Array(32));
  });

  test('getRandomValues fills Uint8Array', () => {
    const arr = new Uint8Array(32);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Uint8Array(32));
  });

  test('getRandomValues fills Uint8ClampedArray', () => {
    const arr = new Uint8ClampedArray(32);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Uint8ClampedArray(32));
  });

  test('getRandomValues fills Int16Array', () => {
    const arr = new Int16Array(16);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Int16Array(16));
  });

  test('getRandomValues fills Uint16Array', () => {
    const arr = new Uint16Array(16);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Uint16Array(16));
  });

  test('getRandomValues fills Int32Array', () => {
    const arr = new Int32Array(8);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Int32Array(8));
  });

  test('getRandomValues fills Uint32Array', () => {
    const arr = new Uint32Array(8);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Uint32Array(8));
  });

  test('getRandomValues fills BigInt64Array', () => {
    const arr = new BigInt64Array(8);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new BigInt64Array(8));
  });

  test('getRandomValues fills BigUint64Array', () => {
    const arr = new BigUint64Array(8);
    g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new BigUint64Array(8));
  });

  test('getRandomValues returns exact same reference', () => {
    const arr = new Uint32Array(8);
    const rtn = g.crypto.getRandomValues(arr);
    expect(arr).not.toEqual(new Uint32Array(8));
    expect(rtn).toBe(arr);
  });
});

describe('Bun web-crypto.test.ts conformance (getRandomValues & randomUUID)', () => {
  test('getRandomValues and randomUUID have WebIDL lengths', () => {
    const { g } = sandbox();
    expect(g.crypto.getRandomValues.length).toBe(1);
    expect(g.crypto.randomUUID.length).toBe(0);
  });

  test('accepts SharedArrayBuffer and resizable ArrayBuffer views', () => {
    const { g } = sandbox((n) => Array(n).fill(0x5a5a5a5a));
    if (typeof SharedArrayBuffer !== 'undefined') {
      const sabView = new Uint8Array(new SharedArrayBuffer(4));
      expect(g.crypto.getRandomValues(sabView)).toBe(sabView);
      expect([...sabView]).toEqual([0x5a, 0x5a, 0x5a, 0x5a]);
    }
    const rab = new ArrayBuffer(4, { maxByteLength: 8 });
    const rabView = new Uint8Array(rab);
    expect(g.crypto.getRandomValues(rabView)).toBe(rabView);
    expect([...rabView]).toEqual([0x5a, 0x5a, 0x5a, 0x5a]);
  });

  test('rejects Float16Array, Float32Array, Float64Array, DataView (including zero-length and >65536) with TypeMismatchError', () => {
    const { g } = sandbox();
    const rejected: [string, () => ArrayBufferView][] = [
      ['Float32Array', () => new Float32Array(4)],
      ['Float32Array(0)', () => new Float32Array(0)],
      ['Float32Array(>65536 bytes)', () => new Float32Array(20000)],
      ['Float64Array', () => new Float64Array(4)],
      ['DataView', () => new DataView(new ArrayBuffer(4))],
      ['DataView(0)', () => new DataView(new ArrayBuffer(0))],
    ];
    if (typeof (globalThis as any).Float16Array === 'function') {
      rejected.push(['Float16Array', () => new (globalThis as any).Float16Array(4)]);
    }
    for (const [name, make] of rejected) {
      assert.throws(
        () => g.crypto.getRandomValues(make()),
        (e: any) => e instanceof g.DOMException && e.name === 'TypeMismatchError' && e.code === 17,
        name,
      );
    }
  });

  test('spoofed Symbol.toStringTag cannot bypass integer TypedArray check', () => {
    const { g } = sandbox();
    const spoofedFloat = new Float32Array(4);
    Object.defineProperty(spoofedFloat, Symbol.toStringTag, { value: 'Uint8Array' });
    assert.throws(
      () => g.crypto.getRandomValues(spoofedFloat),
      (e: any) => e.name === 'TypeMismatchError' && e.code === 17,
    );

    const spoofedView = new DataView(new ArrayBuffer(4));
    Object.defineProperty(spoofedView, Symbol.toStringTag, { value: 'Uint8Array' });
    assert.throws(
      () => g.crypto.getRandomValues(spoofedView),
      (e: any) => e.name === 'TypeMismatchError' && e.code === 17,
    );

    // Conversely, an integer TypedArray with an overridden Symbol.toStringTag is still accepted.
    const valid = new Uint8Array(4);
    Object.defineProperty(valid, Symbol.toStringTag, { value: 'Custom' });
    expect(g.crypto.getRandomValues(valid)).toBe(valid);
  });

  test('byteOffset slicing on multi-byte integer views preserves adjacent bytes', () => {
    const { g } = sandbox((n) => Array(n).fill(0x11223344));
    const raw = new Uint8Array(24);
    raw.fill(0xee);
    const slice32 = new Uint32Array(raw.buffer, 8, 2); // bytes [8..16)
    expect(g.crypto.getRandomValues(slice32)).toBe(slice32);
    expect([...raw.slice(0, 8)]).toEqual(Array(8).fill(0xee));
    expect([...raw.slice(8, 16)]).toEqual([0x44, 0x33, 0x22, 0x11, 0x44, 0x33, 0x22, 0x11]);
    expect([...raw.slice(16, 24)]).toEqual(Array(8).fill(0xee));
  });

  test('rejects SharedArrayBuffer directly (not a view) with TypeError', () => {
    const { g } = sandbox();
    if (typeof SharedArrayBuffer !== 'undefined') {
      assert.throws(() => g.crypto.getRandomValues(new SharedArrayBuffer(4)), TypeError);
    }
  });

  test('spoofed byteLength / byteOffset / buffer properties cannot bypass quota or redirect writes', () => {
    const { g, calls } = sandbox((n) => Array(n).fill(0x42424242));

    // Spoofing byteLength downward on an oversized view must still throw QuotaExceededError.
    const oversized = new Uint8Array(MAX_RANDOM_BYTES + 1);
    Object.defineProperty(oversized, 'byteLength', { value: 4 });
    assert.throws(
      () => g.crypto.getRandomValues(oversized),
      (e: any) => e instanceof g.DOMException && e.name === 'QuotaExceededError' && e.code === 22,
    );
    expect(calls).toEqual([]);

    // Spoofing buffer and byteOffset on a valid view must still fill the real underlying buffer at the real offset.
    const realBacking = new Uint8Array(12);
    const decoyBacking = new Uint8Array(12);
    const view = realBacking.subarray(4, 8);
    Object.defineProperty(view, 'buffer', { value: decoyBacking.buffer });
    Object.defineProperty(view, 'byteOffset', { value: 0 });
    Object.defineProperty(view, 'byteLength', { value: 12 });
    expect(g.crypto.getRandomValues(view)).toBe(view);
    expect([...realBacking]).toEqual([0, 0, 0, 0, 0x42, 0x42, 0x42, 0x42, 0, 0, 0, 0]);
    expect([...decoyBacking]).toEqual(Array(12).fill(0));
  });

  test('getRandomValues and randomUUID are non-constructible methods', () => {
    const { g } = sandbox();
    assert.throws(() => new (g.crypto.randomUUID as any)(), TypeError);
    assert.throws(() => new (g.crypto.getRandomValues as any)(new Uint8Array(1)), TypeError);
    expect(g.crypto.getRandomValues.name).toBe('getRandomValues');
    expect(g.crypto.randomUUID.name).toBe('randomUUID');
  });

  test('detached ArrayBuffer and shrunk resizable ArrayBuffer views return cleanly without requesting entropy', () => {
    const { g, calls } = sandbox();

    // Detached ArrayBuffer via transfer() matches Node v24 (no-op returning the view).
    const ab = new ArrayBuffer(16);
    const detached = new Uint8Array(ab, 4, 8);
    ab.transfer();
    expect(detached.byteLength).toBe(0);
    expect(g.crypto.getRandomValues(detached)).toBe(detached);
    expect(calls).toEqual([]);

    // Out-of-bounds view on a shrunk resizable ArrayBuffer also yields byteLength 0.
    const rab = new ArrayBuffer(16, { maxByteLength: 32 });
    const oob = new Uint8Array(rab, 8, 4);
    rab.resize(4);
    expect(oob.byteLength).toBe(0);
    expect(g.crypto.getRandomValues(oob)).toBe(oob);
    expect(calls).toEqual([]);
  });
});
