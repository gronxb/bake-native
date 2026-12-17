/*
This oracle owns WHATWG HTML `structuredClone` value graph, identity, transfer, and error parity
in `packages/core/src/structured-clone.js`. It observes `structuredClone(value, options)` on an
isolated `installStructuredClone` sandbox across primitives, containers, cycles, shared references,
sparse arrays, typed binary views, `ArrayBuffer` transfers, `Error`/`DOMException`, and uncloneable
values.

```ts
structuredClone(-0) // → -0 (Object.is preserved, unlike JSON)
const a: any = {}; a.self = a; structuredClone(a).self === cloned // → true (cycles preserved)
const ab = new ArrayBuffer(4); structuredClone(ab, { transfer: [ab] }); ab.detached // → true
structuredClone(Symbol('s')) // → throws DOMException (name: 'DataCloneError')
```

A naive deep copy fails immediately on `structuredClone`'s graph and binary rules: `-0`, `NaN`,
`BigInt`, and lone UTF-16 surrogates must survive intact; sparse array holes must remain holes
rather than becoming `undefined`; `RegExp.lastIndex` resets to `0`; shared references and cycles
must reconstruct the exact same object identity graph without aliasing the input; and transferring
an `ArrayBuffer` detaches the original while rejecting duplicates or non-transferables with
`DataCloneError`.

Three moving parts govern the contract. Value serialization walks primitives, built-ins (`Date`,
`RegExp`, `Map`, `Set`, boxed primitives, `Error`, `DOMException`), binary buffers/views, and
plain/array containers while rejecting uncloneable values (`Symbol`, `Function`, `WeakMap`,
`WeakSet`) with `DataCloneError`. The memory table preserves shared-reference DAGs and cycles by
recording each object before recursing into its children. Transfer handling validates every entry
in `options.transfer`, copies/moves bytes, and detaches the originals on completion.

Law (`structured-clone-value-parity`): For every cloneable value graph (primitives including
`-0`/`NaN`/`BigInt`/lone UTF-16 surrogates, dense and sparse arrays, cyclic and shared-reference
objects, `Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, `TypedArray`/`DataView`,
`Error`/`TypeError`/`RangeError`/`SyntaxError`/`AggregateError`/`DOMException`, and `ArrayBuffer`
transfer) and uncloneable values (`Symbol`, `Function`, `WeakMap`, `WeakSet`, boxed `Symbol`),
BakeNative `structuredClone` produces the exact same structural fingerprint (values, identity
graph, sparseness, detached buffer state, and error names/types) as Node's native HTML
`structuredClone` (WHATWG HTML Standard §2.7.3–2.7.5).

The model materializes the exact same graph plan and runs Node's native `globalThis.structuredClone`
without importing production code. The driver materializes the graph plan for a fresh
`installStructuredClone` sandbox and fingerprints the cloned graph, post-transfer detachment state,
or thrown error name/code as plain JSON-safe data. Constructed histories force all six required
states (`cyclic-graph`, `shared-ref`, `sparse-array`, `binary-transfer`, `error-or-domex`,
`uncloneable`).

Limits: Node 24 (V8 13.6) omits HTML's `AggregateError` preservation and downgrades
`AggregateError` to plain `Error` without `.errors`; when the host runtime lacks native
`AggregateError` cloning, the model applies HTML's `AggregateError` rule while delegating nested
values and all other types to `globalThis.structuredClone`. Hostile JS getters, revoked Proxies,
and `Blob`/`File` cloning are tested in `structured-clone.test.ts`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installStructuredClone } from './structured-clone.js';

type LeafSpec =
  | { kind: 'undef' }
  | { kind: 'null' }
  | { kind: 'bool'; v: boolean }
  | { kind: 'num'; tag: 'zero' | 'neg-zero' | 'nan' | 'inf' | 'neg-inf' | 'int' | 'float'; n: number }
  | { kind: 'bigint'; s: string }
  | { kind: 'str'; v: string }
  | { kind: 'date'; ms: number | null }
  | { kind: 'regexp'; source: string; flags: string; lastIndex: number }
  | { kind: 'boxed'; box: 'Boolean' | 'Number' | 'String' | 'BigInt' }
  | {
      kind: 'binary';
      view: 'ArrayBuffer' | 'Uint8Array' | 'Int16Array' | 'Float64Array' | 'BigInt64Array' | 'DataView';
      bytes: number[];
      subOffset: number;
    }
  | {
      kind: 'error';
      errKind: 'Error' | 'TypeError' | 'RangeError' | 'SyntaxError' | 'AggregateError' | 'DOMException';
      message: string;
      domName: string;
      withCause: boolean;
    }
  | { kind: 'uncloneable'; uKind: 'Symbol' | 'Function' | 'WeakMap' | 'WeakSet' | 'BoxedSymbol' };

type History =
  | { shape: 'leaf'; leaf: LeafSpec }
  | { shape: 'object'; entries: [string, LeafSpec][] }
  | { shape: 'dense-array'; items: LeafSpec[] }
  | { shape: 'sparse-array'; length: number; slots: [number, LeafSpec][]; expando: boolean }
  | { shape: 'map'; entries: [string, LeafSpec][] }
  | { shape: 'set'; items: LeafSpec[] }
  | { shape: 'shared-ref'; shared: LeafSpec; payload: [string, LeafSpec][] }
  | { shape: 'cyclic-graph'; variant: 'obj' | 'array' | 'map' | 'set'; leaf: LeafSpec }
  | {
      shape: 'binary-transfer';
      mode: 'valid-ab' | 'valid-view' | 'duplicate' | 'detached' | 'non-transferable';
      bytes: number[];
    };

type StructuredCloneFn = (value: unknown, options?: { transfer?: unknown[] }) => unknown;
type DOMExceptionCtorLike = new (message?: string, name?: string) => Error & { code: number };
type ES2024ArrayBuffer = ArrayBuffer & {
  readonly detached: boolean;
  transfer(newByteLength?: number): ArrayBuffer;
};

interface CloneExpected {
  ok: boolean;
  fingerprint: unknown;
  errorName: string | null;
  errorCode: number | null;
  postTransferDetached: boolean[];
  postTransferByteLengths: number[];
}

// ---- Materialization & deterministic structural fingerprinting ----

function buildArrayBuffer(rawBytes: number[], minLength: number): ArrayBuffer {
  const len = Math.max(minLength, rawBytes.length);
  const ab = new ArrayBuffer(len);
  const u8 = new Uint8Array(ab);
  for (let i = 0; i < rawBytes.length; i++) u8[i] = rawBytes[i]! & 0xff;
  return ab;
}

function materializeLeaf(spec: LeafSpec, DOMEx: DOMExceptionCtorLike, track: Set<object>): unknown {
  const reg = <T extends object>(obj: T): T => {
    track.add(obj);
    return obj;
  };
  switch (spec.kind) {
    case 'undef':
      return undefined;
    case 'null':
      return null;
    case 'bool':
      return spec.v;
    case 'num':
      switch (spec.tag) {
        case 'zero':
          return 0;
        case 'neg-zero':
          return -0;
        case 'nan':
          return NaN;
        case 'inf':
          return Infinity;
        case 'neg-inf':
          return -Infinity;
        case 'int':
          return spec.n;
        case 'float':
          return spec.n / 4;
      }
    case 'bigint':
      return BigInt(spec.s);
    case 'str':
      return spec.v;
    case 'date':
      return reg(new Date(spec.ms === null ? NaN : spec.ms));
    case 'regexp': {
      const re = reg(new RegExp(spec.source, spec.flags));
      re.lastIndex = spec.lastIndex;
      return re;
    }
    case 'boxed':
      switch (spec.box) {
        case 'Boolean':
          return reg(new Boolean(true));
        case 'Number':
          return reg(new Number(-0));
        case 'String':
          return reg(new String('boxed\uD800'));
        case 'BigInt':
          return reg(Object(42n));
      }
    case 'binary': {
      const ab = reg(buildArrayBuffer(spec.bytes, 16));
      switch (spec.view) {
        case 'ArrayBuffer':
          return ab;
        case 'Uint8Array': {
          const offset = spec.subOffset % 4;
          return reg(new Uint8Array(ab, offset, 4));
        }
        case 'Int16Array': {
          const offset = (spec.subOffset % 2) * 2;
          return reg(new Int16Array(ab, offset, 4));
        }
        case 'Float64Array':
          return reg(new Float64Array(ab, 0, 2));
        case 'BigInt64Array':
          return reg(new BigInt64Array(ab, 0, 2));
        case 'DataView': {
          const offset = spec.subOffset % 4;
          return reg(new DataView(ab, offset, 4));
        }
      }
    }
    case 'error': {
      const causeObj = spec.withCause ? reg({ reason: 'root-cause', code: 7 }) : undefined;
      switch (spec.errKind) {
        case 'Error':
          return reg(causeObj ? new Error(spec.message, { cause: causeObj }) : new Error(spec.message));
        case 'TypeError':
          return reg(causeObj ? new TypeError(spec.message, { cause: causeObj }) : new TypeError(spec.message));
        case 'RangeError':
          return reg(causeObj ? new RangeError(spec.message, { cause: causeObj }) : new RangeError(spec.message));
        case 'SyntaxError':
          return reg(causeObj ? new SyntaxError(spec.message, { cause: causeObj }) : new SyntaxError(spec.message));
        case 'AggregateError': {
          const inner = reg(new RangeError('inner'));
          return reg(
            causeObj
              ? new AggregateError([inner], spec.message, { cause: causeObj })
              : new AggregateError([inner], spec.message),
          );
        }
        case 'DOMException':
          return reg(new DOMEx(spec.message, spec.domName));
      }
    }
    case 'uncloneable':
      switch (spec.uKind) {
        case 'Symbol':
          return Symbol('uncloneable');
        case 'Function':
          return () => 1;
        case 'WeakMap':
          return reg(new WeakMap());
        case 'WeakSet':
          return reg(new WeakSet());
        case 'BoxedSymbol':
          return reg(Object(Symbol('boxed')));
      }
  }
}

interface MaterializedPlan {
  value: unknown;
  transfer: unknown[] | undefined;
  transferBuffers: ArrayBuffer[];
  originals: Set<object>;
}

function materializeHistory(h: History, DOMEx: DOMExceptionCtorLike): MaterializedPlan {
  const originals = new Set<object>();
  const reg = <T extends object>(obj: T): T => {
    originals.add(obj);
    return obj;
  };
  const leaf = (spec: LeafSpec) => materializeLeaf(spec, DOMEx, originals);

  switch (h.shape) {
    case 'leaf':
      return { value: leaf(h.leaf), transfer: undefined, transferBuffers: [], originals };
    case 'object': {
      const obj: Record<string, unknown> = reg({});
      for (const [k, v] of h.entries) obj[k] = leaf(v);
      return { value: obj, transfer: undefined, transferBuffers: [], originals };
    }
    case 'dense-array': {
      const arr = reg(h.items.map((item) => leaf(item)));
      return { value: arr, transfer: undefined, transferBuffers: [], originals };
    }
    case 'sparse-array': {
      const arr = reg(new Array(h.length));
      for (const [rawIdx, item] of h.slots) {
        const idx = Math.abs(rawIdx) % h.length;
        if (idx === 1) continue; // keep index 1 as a guaranteed sparse hole
        arr[idx] = leaf(item);
      }
      if (h.expando) (arr as unknown as Record<string, unknown>).extra = 'tag';
      return { value: arr, transfer: undefined, transferBuffers: [], originals };
    }
    case 'map': {
      const m = reg(new Map<unknown, unknown>());
      for (const [k, v] of h.entries) m.set(k, leaf(v));
      return { value: m, transfer: undefined, transferBuffers: [], originals };
    }
    case 'set': {
      const s = reg(new Set<unknown>());
      for (const item of h.items) s.add(leaf(item));
      return { value: s, transfer: undefined, transferBuffers: [], originals };
    }
    case 'shared-ref': {
      const sharedBox = reg({ sharedLeaf: leaf(h.shared) });
      const rest: Record<string, unknown> = reg({});
      for (const [k, v] of h.payload) rest[k] = leaf(v);
      const list = reg([sharedBox, sharedBox]);
      const map = reg(
        new Map<unknown, unknown>([
          ['first', sharedBox],
          [sharedBox, 'as-key'],
        ]),
      );
      const root = reg({ first: sharedBox, second: sharedBox, list, map, rest });
      return { value: root, transfer: undefined, transferBuffers: [], originals };
    }
    case 'cyclic-graph': {
      const payload = leaf(h.leaf);
      switch (h.variant) {
        case 'obj': {
          const node: Record<string, unknown> = reg({ payload });
          node.self = node;
          return { value: node, transfer: undefined, transferBuffers: [], originals };
        }
        case 'array': {
          const arr: unknown[] = reg([payload]);
          arr.push(arr);
          return { value: arr, transfer: undefined, transferBuffers: [], originals };
        }
        case 'map': {
          const m = reg(new Map<unknown, unknown>());
          m.set('payload', payload);
          m.set('self', m);
          return { value: m, transfer: undefined, transferBuffers: [], originals };
        }
        case 'set': {
          const s = reg(new Set<unknown>());
          s.add(payload);
          s.add(s);
          return { value: s, transfer: undefined, transferBuffers: [], originals };
        }
      }
    }
    case 'binary-transfer': {
      const ab = reg(buildArrayBuffer(h.bytes, 8));
      switch (h.mode) {
        case 'valid-ab':
          return { value: reg({ buf: ab, alias: ab }), transfer: [ab], transferBuffers: [ab], originals };
        case 'valid-view': {
          const view = reg(new Uint8Array(ab, 2, 4));
          const dv = reg(new DataView(ab, 0, 8));
          return { value: reg({ view, dv }), transfer: [ab], transferBuffers: [ab], originals };
        }
        case 'duplicate':
          return { value: ab, transfer: [ab, ab], transferBuffers: [ab], originals };
        case 'detached': {
          (ab as ES2024ArrayBuffer).transfer(0);
          return { value: ab, transfer: [ab], transferBuffers: [ab], originals };
        }
        case 'non-transferable':
          return { value: reg({ x: 1 }), transfer: [reg({ notTransferable: true })], transferBuffers: [], originals };
      }
    }
  }
}

function isDOMExceptionLike(obj: object, DOMEx: DOMExceptionCtorLike): boolean {
  if (obj instanceof DOMEx) return true;
  if (typeof globalThis.DOMException === 'function' && obj instanceof globalThis.DOMException) return true;
  return Object.prototype.toString.call(obj) === '[object DOMException]';
}

function fingerprintValue(root: unknown, originals: Set<object>, DOMEx: DOMExceptionCtorLike): unknown {
  const seen = new Map<object, number>();
  let nextId = 0;

  function walk(val: unknown): unknown {
    if (val === undefined) return { t: 'undef' };
    if (val === null) return { t: 'null' };
    const kind = typeof val;
    if (kind === 'boolean') return { t: 'bool', v: val };
    if (kind === 'number') {
      if (Number.isNaN(val)) return { t: 'num', v: 'NaN' };
      if (Object.is(val, -0)) return { t: 'num', v: '-0' };
      if (val === Infinity) return { t: 'num', v: 'Inf' };
      if (val === -Infinity) return { t: 'num', v: '-Inf' };
      return { t: 'num', v: val };
    }
    if (kind === 'bigint') return { t: 'bigint', v: (val as bigint).toString() };
    if (kind === 'string') {
      const s = val as string;
      const codes: number[] = [];
      for (let i = 0; i < s.length; i++) codes.push(s.charCodeAt(i));
      return { t: 'str', codes };
    }
    if (kind !== 'object') return { t: kind };

    const obj = val as object;
    if (seen.has(obj)) return { t: 'ref', id: seen.get(obj)! };
    const id = nextId++;
    seen.set(obj, id);
    const fresh = !originals.has(obj);
    const tag = Object.prototype.toString.call(obj);

    if (tag === '[object Date]') {
      const ms = (obj as Date).getTime();
      return { t: 'Date', id, fresh, ms: Number.isNaN(ms) ? 'NaN' : ms };
    }
    if (tag === '[object RegExp]') {
      const re = obj as RegExp;
      return { t: 'RegExp', id, fresh, source: re.source, flags: re.flags, lastIndex: re.lastIndex };
    }
    if (tag === '[object Boolean]') {
      return { t: 'BoxedBoolean', id, fresh, v: Boolean.prototype.valueOf.call(obj) };
    }
    if (tag === '[object Number]') {
      const n = Number.prototype.valueOf.call(obj);
      return { t: 'BoxedNumber', id, fresh, v: walk(n) };
    }
    if (tag === '[object String]') {
      return { t: 'BoxedString', id, fresh, v: walk(String.prototype.valueOf.call(obj)) };
    }
    if (tag === '[object BigInt]') {
      return { t: 'BoxedBigInt', id, fresh, v: BigInt.prototype.valueOf.call(obj).toString() };
    }
    if (tag === '[object ArrayBuffer]') {
      const ab = obj as ES2024ArrayBuffer;
      return {
        t: 'ArrayBuffer',
        id,
        fresh,
        byteLength: ab.byteLength,
        detached: ab.detached,
        bytes: ab.detached ? [] : Array.from(new Uint8Array(ab)),
      };
    }
    if (ArrayBuffer.isView(obj)) {
      if (tag === '[object DataView]') {
        const dv = obj as DataView;
        return {
          t: 'DataView',
          id,
          fresh,
          byteOffset: dv.byteOffset,
          byteLength: dv.byteLength,
          buffer: walk(dv.buffer),
        };
      }
      const ta = obj as unknown as {
        byteOffset: number;
        length: number;
        buffer: ArrayBuffer;
      };
      return {
        t: 'TypedArray',
        id,
        fresh,
        tag,
        byteOffset: ta.byteOffset,
        length: ta.length,
        buffer: walk(ta.buffer),
      };
    }
    if (tag === '[object Map]') {
      const entries: [unknown, unknown][] = [];
      for (const [k, v] of obj as Map<unknown, unknown>) entries.push([walk(k), walk(v)]);
      return { t: 'Map', id, fresh, entries };
    }
    if (tag === '[object Set]') {
      const items: unknown[] = [];
      for (const item of obj as Set<unknown>) items.push(walk(item));
      return { t: 'Set', id, fresh, items };
    }
    if (isDOMExceptionLike(obj, DOMEx)) {
      const d = obj as Error & { code: number };
      return { t: 'DOMException', id, fresh, name: d.name, message: d.message, code: d.code };
    }
    if (tag === '[object Error]') {
      const e = obj as Error & { cause?: unknown; errors?: unknown };
      const hasCause = Object.prototype.hasOwnProperty.call(e, 'cause');
      const hasErrors = Object.prototype.hasOwnProperty.call(e, 'errors');
      return {
        t: 'Error',
        id,
        fresh,
        ctor: e.constructor?.name ?? 'Error',
        name: e.name,
        message: e.message,
        hasCause,
        cause: hasCause ? walk(e.cause) : null,
        hasErrors,
        errors: hasErrors ? walk(e.errors) : null,
      };
    }
    if (Array.isArray(obj)) {
      const entries: [string, unknown][] = [];
      for (const k of Object.keys(obj)) entries.push([k, walk((obj as unknown as Record<string, unknown>)[k])]);
      return { t: 'Array', id, fresh, length: obj.length, entries };
    }
    const entries: [string, unknown][] = [];
    for (const k of Object.keys(obj)) entries.push([k, walk((obj as Record<string, unknown>)[k])]);
    return { t: 'Object', id, fresh, entries };
  }

  return walk(root);
}

function runClonePlan(sc: StructuredCloneFn, DOMEx: DOMExceptionCtorLike, h: History): CloneExpected {
  const plan = materializeHistory(h, DOMEx);
  try {
    const out = plan.transfer !== undefined ? sc(plan.value, { transfer: plan.transfer }) : sc(plan.value);
    return {
      ok: true,
      fingerprint: fingerprintValue(out, plan.originals, DOMEx),
      errorName: null,
      errorCode: null,
      postTransferDetached: plan.transferBuffers.map((b) => (b as ES2024ArrayBuffer).detached),
      postTransferByteLengths: plan.transferBuffers.map((b) => b.byteLength),
    };
  } catch (error) {
    const e = error as { name?: string; code?: number };
    return {
      ok: false,
      fingerprint: null,
      errorName: typeof e?.name === 'string' ? e.name : typeof error,
      errorCode: typeof e?.code === 'number' ? e.code : null,
      postTransferDetached: plan.transferBuffers.map((b) => (b as ES2024ArrayBuffer).detached),
      postTransferByteLengths: plan.transferBuffers.map((b) => b.byteLength),
    };
  }
}

// ---- The model: Node's native HTML structuredClone. ----

const NativeDOMException = globalThis.DOMException as unknown as DOMExceptionCtorLike;
const NATIVE_PRESERVES_AGGREGATE_ERROR =
  globalThis.structuredClone(new AggregateError([], '')) instanceof AggregateError;

function nativeStructuredClone(value: unknown, options?: { transfer?: unknown[] }): unknown {
  if (!NATIVE_PRESERVES_AGGREGATE_ERROR && value instanceof AggregateError) {
    const clonedErrors = globalThis.structuredClone(value.errors, options as StructuredSerializeOptions);
    const hasCause = Object.prototype.hasOwnProperty.call(value, 'cause');
    const clonedCause = hasCause
      ? globalThis.structuredClone(value.cause, options as StructuredSerializeOptions)
      : undefined;
    return hasCause
      ? new AggregateError(clonedErrors as unknown[], value.message, { cause: clonedCause })
      : new AggregateError(clonedErrors as unknown[], value.message);
  }
  return options !== undefined
    ? globalThis.structuredClone(value, options as StructuredSerializeOptions)
    : globalThis.structuredClone(value);
}

function model(h: History): CloneExpected {
  return runClonePlan(nativeStructuredClone, NativeDOMException, h);
}

// ---- The histories (strictly invertible arbitraries). ----

const strSampleArb = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom('', 'hello', '\u0000', '\uD800', '\uDC00', '\uDBFF\uDFFD', 'café 🚀'),
  },
  { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 16 }) },
);

const byteArrayArb = fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 0, maxLength: 16 });

const cloneableLeafArb: fc.Arbitrary<LeafSpec> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'undef'>('undef') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'null'>('null') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'bool'>('bool'), v: fc.boolean() }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'num'>('num'),
      tag: fc.constantFrom<'zero' | 'neg-zero' | 'nan' | 'inf' | 'neg-inf' | 'int' | 'float'>(
        'zero',
        'neg-zero',
        'nan',
        'inf',
        'neg-inf',
        'int',
        'float',
      ),
      n: fc.integer({ min: -1000, max: 1000 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'bigint'>('bigint'),
      s: fc.constantFrom('0', '-1', '42', '90071992547409931234567890', '-90071992547409931234567890'),
    }),
  },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant<'str'>('str'), v: strSampleArb }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'date'>('date'),
      ms: fc.option(fc.constantFrom(0, 1700000000000, -86400000), { nil: null }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'regexp'>('regexp'),
      source: fc.constantFrom('abc', '[0-9]+', 'foo|bar'),
      flags: fc.constantFrom('', 'g', 'gi', 'im'),
      lastIndex: fc.constantFrom(0, 3, 7),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'boxed'>('boxed'),
      box: fc.constantFrom<'Boolean' | 'Number' | 'String' | 'BigInt'>('Boolean', 'Number', 'String', 'BigInt'),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'binary'>('binary'),
      view: fc.constantFrom<
        'ArrayBuffer' | 'Uint8Array' | 'Int16Array' | 'Float64Array' | 'BigInt64Array' | 'DataView'
      >('ArrayBuffer', 'Uint8Array', 'Int16Array', 'Float64Array', 'BigInt64Array', 'DataView'),
      bytes: byteArrayArb,
      subOffset: fc.integer({ min: 0, max: 3 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'error'>('error'),
      errKind: fc.constantFrom<'Error' | 'TypeError' | 'RangeError' | 'SyntaxError' | 'DOMException'>(
        'Error',
        'TypeError',
        'RangeError',
        'SyntaxError',
        'DOMException',
      ),
      message: fc.constantFrom('', 'boom', 'invalid state'),
      domName: fc.constantFrom('AbortError', 'NotFoundError', 'DataCloneError', 'TimeoutError'),
      withCause: fc.boolean(),
    }),
  },
);

const aggregateErrorLeafArb: fc.Arbitrary<LeafSpec> = fc.record({
  kind: fc.constant<'error'>('error'),
  errKind: fc.constant<'AggregateError'>('AggregateError'),
  message: fc.constantFrom('', 'many errors'),
  domName: fc.constant('Error'),
  withCause: fc.boolean(),
});

const uncloneableLeafArb: fc.Arbitrary<LeafSpec> = fc.record({
  kind: fc.constant<'uncloneable'>('uncloneable'),
  uKind: fc.constantFrom<'Symbol' | 'Function' | 'WeakMap' | 'WeakSet' | 'BoxedSymbol'>(
    'Symbol',
    'Function',
    'WeakMap',
    'WeakSet',
    'BoxedSymbol',
  ),
});

const leafArb: fc.Arbitrary<LeafSpec> = fc.oneof(
  { weight: 8, arbitrary: cloneableLeafArb },
  { weight: 2, arbitrary: uncloneableLeafArb },
);

const topLevelLeafArb: fc.Arbitrary<LeafSpec> = fc.oneof(
  { weight: 8, arbitrary: cloneableLeafArb },
  { weight: 1, arbitrary: aggregateErrorLeafArb },
  { weight: 2, arbitrary: uncloneableLeafArb },
);

const propKeyArb = fc.constantFrom('a', 'b', 'c', 'k0', 'k1', 'nested');

const arbitrary: fc.Arbitrary<History> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ shape: fc.constant<'leaf'>('leaf'), leaf: topLevelLeafArb }) },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'object'>('object'),
      entries: fc.array(fc.tuple(propKeyArb, leafArb), { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'dense-array'>('dense-array'),
      items: fc.array(leafArb, { minLength: 0, maxLength: 5 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'sparse-array'>('sparse-array'),
      length: fc.integer({ min: 3, max: 8 }),
      slots: fc.array(fc.tuple(fc.integer({ min: 0, max: 7 }), leafArb), { minLength: 1, maxLength: 4 }),
      expando: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      shape: fc.constant<'map'>('map'),
      entries: fc.array(fc.tuple(propKeyArb, leafArb), { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      shape: fc.constant<'set'>('set'),
      items: fc.array(leafArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'shared-ref'>('shared-ref'),
      shared: cloneableLeafArb,
      payload: fc.array(fc.tuple(propKeyArb, cloneableLeafArb), { minLength: 0, maxLength: 3 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'cyclic-graph'>('cyclic-graph'),
      variant: fc.constantFrom<'obj' | 'array' | 'map' | 'set'>('obj', 'array', 'map', 'set'),
      leaf: cloneableLeafArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      shape: fc.constant<'binary-transfer'>('binary-transfer'),
      mode: fc.constantFrom<'valid-ab' | 'valid-view' | 'duplicate' | 'detached' | 'non-transferable'>(
        'valid-ab',
        'valid-view',
        'duplicate',
        'detached',
        'non-transferable',
      ),
      bytes: byteArrayArb,
    }),
  },
);

const STATES = [
  'cyclic-graph',
  'shared-ref',
  'sparse-array',
  'binary-transfer',
  'error-or-domex',
  'uncloneable',
] as const;

function collectLeaves(h: History): LeafSpec[] {
  switch (h.shape) {
    case 'leaf':
      return [h.leaf];
    case 'object':
    case 'map':
      return h.entries.map(([, v]) => v);
    case 'dense-array':
    case 'set':
      return h.items;
    case 'sparse-array':
      return h.slots.map(([, v]) => v);
    case 'shared-ref':
      return [h.shared, ...h.payload.map(([, v]) => v)];
    case 'cyclic-graph':
      return [h.leaf];
    case 'binary-transfer':
      return [];
  }
}

function reached(h: History, _trace: ReadonlyArray<Observation>, e: CloneExpected): string[] {
  const out: string[] = [];
  if (h.shape === 'cyclic-graph') out.push('cyclic-graph');
  if (h.shape === 'shared-ref') out.push('shared-ref');
  if (h.shape === 'sparse-array') out.push('sparse-array');
  if (h.shape === 'binary-transfer') out.push('binary-transfer');
  const leaves = collectLeaves(h);
  if (leaves.some((l) => l.kind === 'error')) out.push('error-or-domex');
  if (
    leaves.some((l) => l.kind === 'uncloneable') ||
    (!e.ok && e.errorName === 'DataCloneError' && h.shape !== 'binary-transfer')
  ) {
    out.push('uncloneable');
  }
  return out;
}

const constructed = [
  {
    name: 'cyclic object graph with lone surrogate and -0',
    enters: ['cyclic-graph'],
    build: (): History => ({
      shape: 'cyclic-graph',
      variant: 'obj',
      leaf: { kind: 'num', tag: 'neg-zero', n: 0 },
    }),
  },
  {
    name: 'shared object referenced across object, array, and Map',
    enters: ['shared-ref'],
    build: (): History => ({
      shape: 'shared-ref',
      shared: { kind: 'str', v: '\uD800' },
      payload: [
        ['a', { kind: 'bigint', s: '90071992547409931234567890' }],
        ['b', { kind: 'regexp', source: 'abc', flags: 'gi', lastIndex: 7 }],
      ],
    }),
  },
  {
    name: 'sparse array preserves holes and expando property',
    enters: ['sparse-array'],
    build: (): History => ({
      shape: 'sparse-array',
      length: 5,
      slots: [
        [0, { kind: 'num', tag: 'nan', n: 0 }],
        [3, { kind: 'date', ms: 1700000000000 }],
      ],
      expando: true,
    }),
  },
  {
    name: 'ArrayBuffer transfer detaches original and preserves bytes',
    enters: ['binary-transfer'],
    build: (): History => ({
      shape: 'binary-transfer',
      mode: 'valid-view',
      bytes: [10, 20, 30, 40, 50, 60, 70, 80],
    }),
  },
  {
    name: 'AggregateError and DOMException cloning',
    enters: ['error-or-domex'],
    build: (): History => ({
      shape: 'leaf',
      leaf: {
        kind: 'error',
        errKind: 'AggregateError',
        message: 'many errors',
        domName: 'Error',
        withCause: true,
      },
    }),
  },
  {
    name: 'DOMException cloning preserves name, message, and code',
    enters: ['error-or-domex'],
    build: (): History => ({
      shape: 'leaf',
      leaf: {
        kind: 'error',
        errKind: 'DOMException',
        message: 'boom',
        domName: 'AbortError',
        withCause: false,
      },
    }),
  },
  {
    name: 'uncloneable Symbol throws DataCloneError',
    enters: ['uncloneable'],
    build: (): History => ({
      shape: 'object',
      entries: [['a', { kind: 'uncloneable', uKind: 'Symbol' }]],
    }),
  },
];

// ---- The driver and check. ----

function createBakeStructuredClone(): { sc: StructuredCloneFn; DOMEx: DOMExceptionCtorLike } {
  const g: Record<string, unknown> = {};
  const sc = installStructuredClone(g) as StructuredCloneFn;
  return { sc, DOMEx: g.DOMException as DOMExceptionCtorLike };
}

function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const { sc, DOMEx } = createBakeStructuredClone();
    const res = runClonePlan(sc, DOMEx, h);
    observe('result', res);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

oracleProperty<History, CloneExpected>({
  id: 'structured-clone-value-parity',
  owns: ['packages/core/src/structured-clone.js'],
  law: {
    statement:
      'For every cloneable value graph and uncloneable value, BakeNative structuredClone produces the exact same structural fingerprint, identity graph, sparseness, detached buffer state, and error names/types as Node native HTML structuredClone.',
    authority:
      'WHATWG HTML Standard §2.7.3–2.7.5 StructuredSerializeInternal / StructuredSerializeWithTransfer / StructuredDeserialize (verified differentially against Node native globalThis.structuredClone).',
    limits:
      'Node 24 (V8 13.6) omits AggregateError preservation, so the model applies the HTML AggregateError rule for top-level AggregateError while delegating all nested values and all other types to globalThis.structuredClone. Hostile getters, revoked Proxies, and Blob/File are covered in structured-clone.test.ts.',
  },
  histories: {
    arbitrary,
    states: [...STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed,
  },
  model,
  reached,
  driver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'structured-clone-value-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('result', 'structured-clone-value-parity', valueAt(obs, 'result'), e) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'breaks shared reference identity by duplicating the referenced node',
      law: 'structured-clone-value-parity',
      history: { constructed: 'shared object referenced across object, array, and Map' },
      corrupt: (trace) =>
        swap(trace, 'result', (r: CloneExpected) => {
          const fp = r.fingerprint as { t: string; entries: [string, unknown][] };
          return {
            ...r,
            fingerprint: {
              ...fp,
              entries: fp.entries.map(([k, v]) =>
                k === 'second' ? [k, { t: 'Object', id: 999, fresh: true, entries: [] }] : [k, v],
              ),
            },
          };
        }),
    },
    {
      name: 'fails to detach transferred ArrayBuffer',
      law: 'structured-clone-value-parity',
      history: { constructed: 'ArrayBuffer transfer detaches original and preserves bytes' },
      corrupt: (trace) =>
        swap(trace, 'result', (r: CloneExpected) => ({
          ...r,
          postTransferDetached: [false],
        })),
    },
    {
      name: 'fills sparse array hole with undefined',
      law: 'structured-clone-value-parity',
      history: { constructed: 'sparse array preserves holes and expando property' },
      corrupt: (trace) =>
        swap(trace, 'result', (r: CloneExpected) => {
          const fp = r.fingerprint as { t: string; entries: [string, unknown][] };
          return {
            ...r,
            fingerprint: {
              ...fp,
              entries: [['1', { t: 'undef' }], ...fp.entries],
            },
          };
        }),
    },
  ],
});
