// Bare JSI (`bake_clone.cpp`) structuredClone parity suite for live Hermes.
// Runs WITHOUT `packages/core/src/host-runtime.js` so `globalThis.structuredClone` is the
// C++ JSI host function backed by `native/jsi/bake_clone.cpp`.

function assert(cond, msg) {
  if (!cond) {
    throw new Error(msg || 'Assertion failed');
  }
}

function assertEq(actual, expected, label) {
  if (!Object.is(actual, expected)) {
    throw new Error(
      (label ? label + ': ' : '') + 'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual),
    );
  }
}

function assertDeepEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error((label ? label + ': ' : '') + 'expected ' + b + ', got ' + a);
  }
}

function assertThrows(fn, ErrorCtor, label) {
  let threw = false;
  let caught;
  try {
    fn();
  } catch (e) {
    threw = true;
    caught = e;
  }
  if (!threw) {
    throw new Error((label ? label + ': ' : '') + 'expected function to throw');
  }
  if (ErrorCtor && !(caught instanceof ErrorCtor)) {
    throw new Error(
      (label ? label + ': ' : '') +
        'expected ' +
        (ErrorCtor.name || 'Error') +
        ', got ' +
        (caught && caught.constructor ? caught.constructor.name : typeof caught) +
        ': ' +
        String(caught),
    );
  }
  return caught;
}

export function runBareStructuredCloneSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('structuredClone', 'bare-jsi-clone', 'primitives: -0, NaN, Infinity, BigInt, NUL, and lone surrogates', () => {
    const sc = g.structuredClone;
    assert(typeof sc === 'function', 'globalThis.structuredClone must be a function');
    assertThrows(() => sc(), TypeError, '0 arguments throws TypeError');

    const cases = [
      undefined,
      null,
      true,
      false,
      '',
      '\uD800',
      '\uDC00',
      '\u0000',
      '\uDBFF\uDFFD',
      'a\uD800b\uDC00c',
      0.2,
      0,
      -0,
      NaN,
      Infinity,
      -Infinity,
      9007199254740992,
      -9007199254740992,
      0n,
      -0n,
      -9007199254740994000n,
      -900719925474099400090071992547409940009007199254740994000n,
    ];
    for (let i = 0; i < cases.length; i++) {
      assert(Object.is(sc(cases[i]), cases[i]), 'primitive case #' + i);
    }
  });

  test(
    'structuredClone',
    'bare-jsi-clone',
    'boxed primitives (Boolean, Number, String, BigInt) and Date/RegExp',
    () => {
      const sc = g.structuredClone;
      const bFalse = new Boolean(false);
      const numNegZero = new Number(-0);
      const numNaN = new Number(NaN);
      const str = new String('hello 中\uD800');
      const bi = Object(-12345678901234567890n);
      const dValid = new Date(1700000000000);
      const dNeg = new Date(-1);
      const dInvalid = new Date(NaN);
      const re = /abc\d+/gi;
      re.lastIndex = 7;

      const cloned = sc({ bFalse, numNegZero, numNaN, str, bi, dValid, dNeg, dInvalid, re });
      assert(cloned.bFalse instanceof Boolean && cloned.bFalse !== bFalse && cloned.bFalse.valueOf() === false);
      assert(cloned.numNegZero instanceof Number && Object.is(cloned.numNegZero.valueOf(), -0));
      assert(cloned.numNaN instanceof Number && Number.isNaN(cloned.numNaN.valueOf()));
      assert(cloned.str instanceof String && cloned.str.valueOf() === 'hello 中\uD800');
      assert(typeof cloned.bi === 'object' && cloned.bi !== bi && cloned.bi.valueOf() === -12345678901234567890n);
      assert(cloned.dValid instanceof Date && cloned.dValid !== dValid && cloned.dValid.getTime() === 1700000000000);
      assertEq(cloned.dNeg.getTime(), -1);
      assert(Number.isNaN(cloned.dInvalid.getTime()), 'Invalid Date preserved');
      assert(cloned.re instanceof RegExp && cloned.re !== re);
      assertEq(cloned.re.source, re.source);
      assertEq(cloned.re.flags, re.flags);
      assertEq(cloned.re.lastIndex, 0, 'lastIndex reset to 0');
      assertEq(re.lastIndex, 7, 'original lastIndex untouched');
      assertDeepEq(sc(RegExp.prototype), {}, 'RegExp.prototype clones as plain object');
    },
  );

  test('structuredClone', 'bare-jsi-clone', 'cycles, shared refs, sparse arrays, expando props, and Proxy', () => {
    const sc = g.structuredClone;
    const shared = { tag: 'x' };
    const sparse = new Array(5);
    sparse[0] = shared;
    sparse[3] = shared;
    sparse.extra = 'meta';

    const root = { a: shared, b: shared, sparse };
    root.self = root;

    let protoSetterCalls = 0;
    Object.defineProperty(Array.prototype, 3, {
      set() {
        protoSetterCalls++;
      },
      configurable: true,
    });
    let cloned;
    try {
      cloned = sc(root);
    } finally {
      delete Array.prototype[3];
    }

    assertEq(protoSetterCalls, 0, 'Array.prototype setter never invoked');
    assert(cloned !== root);
    assertEq(cloned.self, cloned, 'self cycle preserved');
    assertEq(cloned.a, cloned.b, 'shared ref preserved');
    assertEq(cloned.sparse[0], cloned.a, 'shared ref across array and object');
    assertEq(cloned.sparse[3], cloned.a, 'shared ref inside sparse array');
    assertEq(cloned.sparse.length, 5, 'sparse array length');
    assertEq(1 in cloned.sparse, false, 'sparse hole 1 preserved');
    assertEq(2 in cloned.sparse, false, 'sparse hole 2 preserved');
    assertEq(4 in cloned.sparse, false, 'sparse hole 4 preserved');
    assertEq(cloned.sparse.extra, 'meta', 'expando property preserved');

    // Getter deleting a subsequent property must not resurrect it
    const mutObj = {
      get a() {
        delete this.b;
        return 1;
      },
      b: 2,
      c: 3,
    };
    const mutClone = sc(mutObj);
    assertDeepEq(mutClone, { a: 1, c: 3 });
    assertEq(Object.prototype.hasOwnProperty.call(mutClone, 'b'), false);

    // Proxy around plain object and Array
    assertDeepEq(sc(new Proxy({ k: 1 }, {})), { k: 1 });
    const proxyArr = sc(new Proxy([10, 20], {}));
    assert(Array.isArray(proxyArr), 'Proxy around Array clones as Array');
    assertDeepEq(proxyArr, [10, 20]);
  });

  test('structuredClone', 'bare-jsi-clone', 'TypedArrays, DataView, and shared ArrayBuffer identity', () => {
    const sc = g.structuredClone;
    const ab = new ArrayBuffer(16);
    const u8 = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) u8[i] = i + 1;

    const views = {
      ab,
      i8: new Int8Array(ab, 0, 4),
      u8: new Uint8Array(ab, 2, 6),
      u8c: new Uint8ClampedArray(ab, 1, 3),
      i16: new Int16Array(ab, 2, 2),
      u16: new Uint16Array(ab, 4, 2),
      i32: new Int32Array(ab, 4, 2),
      u32: new Uint32Array(ab, 8, 2),
      f32: new Float32Array(ab, 0, 2),
      f64: new Float64Array(ab, 8, 1),
      bi64: new BigInt64Array(ab, 0, 1),
      bu64: new BigUint64Array(ab, 8, 1),
      dv: new DataView(ab, 4, 8),
    };
    if (typeof g.Float16Array === 'function') {
      views.f16 = new g.Float16Array(ab, 0, 4);
    }

    const cloned = sc(views);
    assert(cloned.ab instanceof ArrayBuffer && cloned.ab !== ab, 'fresh ArrayBuffer');
    assertEq(cloned.ab.byteLength, 16);
    assertEq(cloned.u8.buffer, cloned.ab, 'Uint8Array shares cloned buffer');
    assertEq(cloned.u8.byteOffset, 2);
    assertEq(cloned.u8.byteLength, 6);
    assertEq(cloned.u8[0], 3);
    assertEq(cloned.dv.buffer, cloned.ab, 'DataView shares cloned buffer');
    assertEq(cloned.dv.byteOffset, 4);
    assertEq(cloned.dv.byteLength, 8);
    assertEq(cloned.dv.getUint8(0), 5);
    assertEq(cloned.i32.buffer, cloned.ab);
    assertEq(cloned.bi64.buffer, cloned.ab);
    assertEq(cloned.bu64.buffer, cloned.ab);
    if (views.f16) {
      assert(cloned.f16 instanceof g.Float16Array && cloned.f16.buffer === cloned.ab);
    }

    // Mutating original does not affect clone
    u8[2] = 255;
    assertEq(cloned.u8[0], 3, 'cloned buffer is isolated');
  });

  test(
    'structuredClone',
    'bare-jsi-clone',
    'Map and Set preserve order, cycles, NaN/-0, and reject spoofed prototypes',
    () => {
      const sc = g.structuredClone;
      const m = new Map([
        ['a', 1],
        ['b', 2],
        [NaN, -0],
      ]);
      m.set(m, m);
      const cm = sc(m);
      assert(cm instanceof Map && cm !== m);
      assertEq(cm.size, 4);
      assertEq(cm.get('a'), 1);
      assertEq(cm.get('b'), 2);
      assert(Object.is(cm.get(NaN), -0), 'Map preserves NaN key and -0 value');
      assertEq(cm.get(cm), cm, 'Map self-cycle');

      const s = new Set(['x', 'y', NaN]);
      s.add(s);
      const cs = sc(s);
      assert(cs instanceof Set && cs !== s);
      assertEq(cs.size, 4);
      assertEq(cs.has('x'), true);
      assertEq(cs.has(NaN), true);
      assertEq(cs.has(cs), true, 'Set self-cycle');

      // Spoofed prototypes without internal slots clone as plain objects
      assertDeepEq(sc(Object.create(Map.prototype)), {});
      assertDeepEq(sc(Object.create(Set.prototype)), {});
      assertDeepEq(sc(Object.create(Date.prototype)), {});
    },
  );

  test(
    'structuredClone',
    'bare-jsi-clone',
    'Error subclasses, AggregateError, custom name, cause, and DOMException',
    () => {
      const sc = g.structuredClone;
      const DOMException = g.DOMException;

      // Built-in Error subclasses + recursive cyclic cause
      const cause = { code: 500 };
      const te = new TypeError('bad', { cause });
      const cte = sc(te);
      assert(cte instanceof TypeError && cte !== te);
      assertEq(cte.message, 'bad');
      assertDeepEq(cte.cause, { code: 500 });
      assert(cte.cause !== cause);
      const stackDesc = Object.getOwnPropertyDescriptor(cte, 'stack');
      assert(!stackDesc || stackDesc.enumerable === false, 'Error.stack must be non-enumerable');

      const cyc = new RangeError('loop');
      cyc.cause = cyc;
      const ccyc = sc(cyc);
      assert(ccyc instanceof RangeError && ccyc.cause === ccyc, 'cyclic Error.cause');

      // Custom .name deserializes as plain Error with NO own .name
      const customErr = new TypeError('custom');
      customErr.name = 'MyCustomError';
      const cCustom = sc(customErr);
      assertEq(cCustom.constructor, Error, 'custom name maps to Error');
      assertEq(cCustom.name, 'Error');
      assertEq(Object.prototype.hasOwnProperty.call(cCustom, 'name'), false, 'no own .name property');
      assertEq(cCustom.message, 'custom');

      // Inherited Error.prototype.message not copied as own message
      const bareErr = new Error();
      const cBare = sc(bareErr);
      assertEq(Object.prototype.hasOwnProperty.call(cBare, 'message'), false, 'no own .message when absent');

      // AggregateError preserves shared errors & sparse holes
      const shared = { id: 1 };
      const errs = new Array(3);
      errs[0] = shared;
      errs[2] = shared;
      const agg = new AggregateError([], 'many', { cause: 'root' });
      agg.errors = errs;
      const cAggWrap = sc({ agg, errs });
      assert(cAggWrap.agg instanceof AggregateError);
      assertEq(cAggWrap.agg.message, 'many');
      assertEq(cAggWrap.agg.cause, 'root');
      assertEq(cAggWrap.agg.errors, cAggWrap.errs, 'AggregateError.errors preserves shared array identity');
      assertEq(cAggWrap.agg.errors[0], cAggWrap.agg.errors[2]);
      assertEq(1 in cAggWrap.agg.errors, false, 'AggregateError.errors preserves sparse hole');

      // DOMException with cause & shadowed own properties
      const domEx = new DOMException('aborted', { name: 'AbortError', cause: 'net' });
      Object.defineProperty(domEx, 'name', { value: 'SpoofError', configurable: true });
      Object.defineProperty(domEx, 'message', { value: 'spoof', configurable: true });
      const cDom = sc(domEx);
      assert(cDom instanceof DOMException && cDom !== domEx);
      assertEq(cDom.name, 'AbortError', 'DOMException brand getter used');
      assertEq(cDom.message, 'aborted');
      assertEq(cDom.code, 20);
      assertEq(cDom.cause, 'net');

      // Object.create(Error.prototype) is NOT a real Error
      const fakeErr = Object.create(Error.prototype);
      fakeErr.a = 1;
      const cFakeErr = sc(fakeErr);
      assert(!(cFakeErr instanceof Error), 'fake Error clones as plain object');
      assertDeepEq(cFakeErr, { a: 1 });
    },
  );

  test(
    'structuredClone',
    'bare-jsi-clone',
    'uncloneables throw DataCloneError, intrinsic brand checks, and transfer validation',
    () => {
      const sc = g.structuredClone;
      const DOMException = g.DOMException;
      const { proxy: revokedProxy, revoke } = Proxy.revocable({}, {});
      revoke();

      const uncloneables = [
        () => {},
        Symbol('s'),
        Object(Symbol('boxed')),
        new WeakMap(),
        new WeakSet(),
        Promise.resolve(1),
        new Proxy(() => {}, {}),
        revokedProxy,
      ];
      for (let i = 0; i < uncloneables.length; i++) {
        const err = assertThrows(() => sc(uncloneables[i]), DOMException, 'uncloneable #' + i);
        assertEq(err.name, 'DataCloneError', 'DataCloneError #' + i);
        assertEq(err.code, 25, 'code 25 #' + i);
      }

      // Prototypes & spoofed toStringTag clone as plain objects
      assertDeepEq(sc(Promise.prototype), {});
      assertDeepEq(sc(Object.create(Promise.prototype)), {});
      assertDeepEq(sc({ [Symbol.toStringTag]: 'Promise', a: 1 }), { a: 1 });

      // Transfer list validation
      const ab = new ArrayBuffer(8);
      assertEq(sc(1, []), 1, 'Array options dictionary has undefined transfer');
      assertThrows(() => sc(ab, { transfer: null }), TypeError, 'transfer: null');
      assertThrows(() => sc(ab, { transfer: [42] }), TypeError, 'non-object transfer entry');
      assertThrows(() => sc(ab, { transfer: [{}, 42] }), TypeError, 'sequence<object> validates all objects first');
      const dupErr = assertThrows(() => sc(ab, { transfer: [ab, ab] }), DOMException, 'duplicate transfer');
      assertEq(dupErr.name, 'DataCloneError');
      const nonXferErr = assertThrows(() => sc(ab, { transfer: [{}] }), DOMException, 'non-transferable object');
      assertEq(nonXferErr.name, 'DataCloneError');
    },
  );
}
