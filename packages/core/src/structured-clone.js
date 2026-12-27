// WHATWG HTML structuredClone() for native targets (Hermes lacks a global structuredClone).
// Implements StructuredSerializeInternal + StructuredSerializeWithTransfer + StructuredDeserialize
// with cyclic/shared reference preservation, transfer validation/detachment, typed arrays,
// boxed primitives, Date, RegExp, Map, Set, Error/AggregateError/DOMException, and Blob/File.
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';

const hasOwn = Object.prototype.hasOwnProperty;
const objToString = Object.prototype.toString;
const getOwnPropDesc = Object.getOwnPropertyDescriptor;

const boolValueOf = Boolean.prototype.valueOf;
const numValueOf = Number.prototype.valueOf;
const strValueOf = String.prototype.valueOf;
const symValueOf = Symbol.prototype.valueOf;
const bigIntValueOf = typeof BigInt === 'function' ? BigInt.prototype.valueOf : null;

const dateGetTime = Date.prototype.getTime;
const regExpSourceGetter = getOwnPropDesc(RegExp.prototype, 'source')?.get ?? null;
const regExpFlagsGetter = getOwnPropDesc(RegExp.prototype, 'flags')?.get ?? null;

const mapSizeGetter = getOwnPropDesc(Map.prototype, 'size')?.get ?? null;
const mapForEach = Map.prototype.forEach;
const setSizeGetter = getOwnPropDesc(Set.prototype, 'size')?.get ?? null;
const setForEach = Set.prototype.forEach;

const weakMapHas = WeakMap.prototype.has;
const weakSetHas = WeakSet.prototype.has;
const promiseThen = Promise.prototype.then;
const weakRefDeref = typeof WeakRef === 'function' ? WeakRef.prototype.deref : null;
const frUnregister = typeof FinalizationRegistry === 'function' ? FinalizationRegistry.prototype.unregister : null;
const NOOP = () => {};

const abByteLengthGetter = getOwnPropDesc(ArrayBuffer.prototype, 'byteLength')?.get ?? null;
const abMaxByteLengthGetter = getOwnPropDesc(ArrayBuffer.prototype, 'maxByteLength')?.get ?? null;
const abResizableGetter = getOwnPropDesc(ArrayBuffer.prototype, 'resizable')?.get ?? null;
const abDetachedGetter = getOwnPropDesc(ArrayBuffer.prototype, 'detached')?.get ?? null;
const abSlice = ArrayBuffer.prototype.slice;
const abTransfer = typeof ArrayBuffer.prototype.transfer === 'function' ? ArrayBuffer.prototype.transfer : null;

const sabByteLengthGetter =
  typeof SharedArrayBuffer === 'function'
    ? (getOwnPropDesc(SharedArrayBuffer.prototype, 'byteLength')?.get ?? null)
    : null;
const sabGrowableGetter =
  typeof SharedArrayBuffer === 'function'
    ? (getOwnPropDesc(SharedArrayBuffer.prototype, 'growable')?.get ?? null)
    : null;

const dvBufferGetter = getOwnPropDesc(DataView.prototype, 'buffer')?.get ?? null;
const dvByteOffsetGetter = getOwnPropDesc(DataView.prototype, 'byteOffset')?.get ?? null;
const dvByteLengthGetter = getOwnPropDesc(DataView.prototype, 'byteLength')?.get ?? null;

const TypedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
const taBufferGetter = getOwnPropDesc(TypedArrayProto, 'buffer')?.get ?? null;
const taByteOffsetGetter = getOwnPropDesc(TypedArrayProto, 'byteOffset')?.get ?? null;
const taLengthGetter = getOwnPropDesc(TypedArrayProto, 'length')?.get ?? null;
const taToStringTagGetter = getOwnPropDesc(TypedArrayProto, Symbol.toStringTag)?.get ?? null;

const TYPED_ARRAY_CTORS = Object.create(null);
for (const Ctor of [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  typeof Float16Array === 'function' ? Float16Array : null,
  Float32Array,
  Float64Array,
  typeof BigInt64Array === 'function' ? BigInt64Array : null,
  typeof BigUint64Array === 'function' ? BigUint64Array : null,
]) {
  if (Ctor) TYPED_ARRAY_CTORS[Ctor.name] = Ctor;
}

const ERROR_CTORS = Object.create(null);
for (const Ctor of [
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
  typeof AggregateError === 'function' ? AggregateError : null,
]) {
  if (Ctor) ERROR_CTORS[Ctor.name] = Ctor;
}

const UNCLONEABLE_PROBE = {};

function makeDataCloneError(message, g) {
  const DOMEx = g?.DOMException ?? globalThis.DOMException ?? DOMExceptionPolyfill;
  return new DOMEx(message, 'DataCloneError');
}

function isArrayBuffer(val) {
  if (!abByteLengthGetter) return val instanceof ArrayBuffer;
  try {
    abByteLengthGetter.call(val);
    return true;
  } catch {
    return false;
  }
}

function isSharedArrayBuffer(val) {
  if (!sabByteLengthGetter) return false;
  try {
    sabByteLengthGetter.call(val);
    return true;
  } catch {
    return false;
  }
}

function isDetachedArrayBuffer(ab) {
  if (abDetachedGetter) {
    try {
      return abDetachedGetter.call(ab);
    } catch {
      return false;
    }
  }
  try {
    abSlice.call(ab, 0, 0);
    return false;
  } catch {
    return true;
  }
}

function isBufferResizableOrGrowable(buf) {
  if (abResizableGetter) {
    try {
      return abResizableGetter.call(buf);
    } catch {}
  }
  if (sabGrowableGetter) {
    try {
      return sabGrowableGetter.call(buf);
    } catch {}
  }
  return false;
}

function getBufferByteLength(buf) {
  if (isArrayBuffer(buf)) {
    return abByteLengthGetter ? abByteLengthGetter.call(buf) : buf.byteLength;
  }
  return sabByteLengthGetter ? sabByteLengthGetter.call(buf) : buf.byteLength;
}

function isDataView(val) {
  if (!dvByteLengthGetter) return val instanceof DataView;
  try {
    dvByteLengthGetter.call(val);
    return true;
  } catch {
    return false;
  }
}

function getTypedArrayTag(val) {
  if (!taToStringTagGetter) return undefined;
  try {
    return taToStringTagGetter.call(val);
  } catch {
    return undefined;
  }
}

function tryBoxedPrimitive(val) {
  try {
    return { kind: 'Boolean', value: boolValueOf.call(val) };
  } catch {}
  try {
    return { kind: 'Number', value: numValueOf.call(val) };
  } catch {}
  try {
    return { kind: 'String', value: strValueOf.call(val) };
  } catch {}
  if (bigIntValueOf) {
    try {
      return { kind: 'BigInt', value: bigIntValueOf.call(val) };
    } catch {}
  }
  try {
    symValueOf.call(val);
    return { kind: 'Symbol', value: null };
  } catch {}
  return null;
}

function tryDate(val) {
  try {
    return { ok: true, time: dateGetTime.call(val) };
  } catch {
    return { ok: false, time: 0 };
  }
}

function tryRegExp(val) {
  if (val === RegExp.prototype || !regExpSourceGetter) return null;
  try {
    const source = regExpSourceGetter.call(val);
    const flags = regExpFlagsGetter ? regExpFlagsGetter.call(val) : '';
    return { source, flags };
  } catch {
    return null;
  }
}

function isMap(val) {
  if (!mapSizeGetter) return val instanceof Map;
  try {
    mapSizeGetter.call(val);
    return true;
  } catch {
    return false;
  }
}

function isSet(val) {
  if (!setSizeGetter) return val instanceof Set;
  try {
    setSizeGetter.call(val);
    return true;
  } catch {
    return false;
  }
}

function isUncloneableBuiltin(val) {
  try {
    weakMapHas.call(val, UNCLONEABLE_PROBE);
    return 'WeakMap';
  } catch {}
  try {
    weakSetHas.call(val, UNCLONEABLE_PROBE);
    return 'WeakSet';
  } catch {}
  try {
    promiseThen.call(val, NOOP, NOOP);
    return 'Promise';
  } catch {}
  if (weakRefDeref) {
    try {
      weakRefDeref.call(val);
      return 'WeakRef';
    } catch {}
  }
  if (frUnregister) {
    try {
      frUnregister.call(val, UNCLONEABLE_PROBE);
      return 'FinalizationRegistry';
    } catch {}
  }
  return null;
}

function hasGetterBrand(val, Ctor, prop) {
  if (typeof Ctor !== 'function' || !(val instanceof Ctor)) return false;
  const getter = getOwnPropDesc(Ctor.prototype, prop)?.get;
  if (typeof getter !== 'function') return true;
  try {
    getter.call(val);
    return true;
  } catch {
    return false;
  }
}

function readProtoGetter(val, Ctor, prop) {
  let proto = Ctor?.prototype;
  while (proto && proto !== Object.prototype) {
    const getter = getOwnPropDesc(proto, prop)?.get;
    if (typeof getter === 'function') {
      return getter.call(val);
    }
    proto = Object.getPrototypeOf(proto);
  }
  return val[prop];
}

function findDOMExceptionCtor(val, g) {
  if (hasGetterBrand(val, DOMExceptionPolyfill, 'name')) return DOMExceptionPolyfill;
  const gDOMEx = g?.DOMException;
  if (gDOMEx && gDOMEx !== DOMExceptionPolyfill && hasGetterBrand(val, gDOMEx, 'name')) return gDOMEx;
  const globalDOMEx = globalThis.DOMException;
  if (
    globalDOMEx &&
    globalDOMEx !== DOMExceptionPolyfill &&
    globalDOMEx !== gDOMEx &&
    hasGetterBrand(val, globalDOMEx, 'name')
  ) {
    return globalDOMEx;
  }
  return null;
}

function isErrorInstance(val) {
  if (typeof Error.isError === 'function') return Error.isError(val);
  return objToString.call(val) === '[object Error]';
}

// `Blob` and `File` come with `fetch()`. A bundle without it must not name them, or it would carry it for this.
function findFileCtor(val, g) {
  const gFile = typeof __BAKE_WEB_FETCH__ === 'undefined' || __BAKE_WEB_FETCH__ ? g?.File : null;
  return hasGetterBrand(val, gFile, 'name') ? gFile : null;
}

function findBlobCtor(val, g) {
  const gBlob = typeof __BAKE_WEB_FETCH__ === 'undefined' || __BAKE_WEB_FETCH__ ? g?.Blob : null;
  return hasGetterBrand(val, gBlob, 'size') ? gBlob : null;
}

/** The name of the platform class of a `Blob` or `File`, also when the realm has no such constructor. */
function platformFileTag(val) {
  for (
    let proto = Object.getPrototypeOf(val);
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    const tag = getOwnPropDesc(proto, Symbol.toStringTag)?.value;
    if (tag !== 'Blob' && tag !== 'File') continue;
    try {
      // The getter answers only for an object that the class made.
      if (typeof readProtoGetter(val, { prototype: proto }, 'size') === 'number') return tag;
    } catch {}
  }
  return null;
}

function toECMAString(v) {
  if (typeof v === 'symbol') {
    throw new TypeError('Cannot convert a Symbol value to a string');
  }
  return `${v}`;
}

function copyArrayBufferBytes(ab) {
  const len = abByteLengthGetter ? abByteLengthGetter.call(ab) : ab.byteLength;
  let copy;
  if (abResizableGetter && abMaxByteLengthGetter) {
    let resizable = false;
    try {
      resizable = abResizableGetter.call(ab);
    } catch {}
    if (resizable) {
      copy = new ArrayBuffer(len, { maxByteLength: abMaxByteLengthGetter.call(ab) });
    }
  }
  if (!copy) copy = new ArrayBuffer(len);
  if (len > 0) {
    new Uint8Array(copy).set(new Uint8Array(ab));
  }
  return copy;
}

function readTransferList(options, g) {
  if (options === undefined || options === null) return [];
  if (typeof options !== 'object' && typeof options !== 'function') {
    throw new TypeError(
      "Failed to execute 'structuredClone': The provided value is not of type 'StructuredSerializeOptions'.",
    );
  }
  const rawTransfer = options.transfer;
  if (rawTransfer === undefined) return [];
  if (rawTransfer === null || (typeof rawTransfer !== 'object' && typeof rawTransfer !== 'function')) {
    const err = new TypeError(
      "Failed to execute 'structuredClone': Failed to read the 'transfer' property from 'StructuredSerializeOptions': The provided value cannot be converted to a sequence.",
    );
    err.code = 'ERR_INVALID_ARG_TYPE';
    throw err;
  }
  // WebIDL sequence<object>: read Symbol.iterator, propagate any user error unchanged.
  const iterMethod = rawTransfer[Symbol.iterator];
  if (typeof iterMethod !== 'function') {
    throw new TypeError(
      "Failed to execute 'structuredClone': Failed to read the 'transfer' property from 'StructuredSerializeOptions': The provided value cannot be converted to a sequence.",
    );
  }
  const iter = iterMethod.call(rawTransfer);
  if (iter === null || (typeof iter !== 'object' && typeof iter !== 'function') || typeof iter.next !== 'function') {
    throw new TypeError(
      "Failed to execute 'structuredClone': Failed to read the 'transfer' property from 'StructuredSerializeOptions': The provided value is not iterable.",
    );
  }
  const items = [];
  // IteratorStepValue semantics: check .done before reading .value, never read .value when done.
  while (true) {
    const step = iter.next();
    if (step === null || (typeof step !== 'object' && typeof step !== 'function')) {
      throw new TypeError('Iterator result is not an object');
    }
    if (step.done) break;
    const item = step.value;
    if (item === null || (typeof item !== 'object' && typeof item !== 'function')) {
      throw new TypeError(
        "Failed to execute 'structuredClone': Failed to convert value in 'transfer' sequence to 'object'.",
      );
    }
    items.push(item);
  }

  // Validate transfer list entries (StructuredSerializeWithTransfer step 2).
  const seen = new Set();
  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    if (seen.has(entry)) {
      throw makeDataCloneError('Transfer list contains duplicate ArrayBuffer.', g);
    }
    if (!isArrayBuffer(entry)) {
      throw makeDataCloneError('Value in transfer list is not transferable.', g);
    }
    if (isDetachedArrayBuffer(entry)) {
      throw makeDataCloneError('Cannot transfer a detached ArrayBuffer.', g);
    }
    seen.add(entry);
  }
  return items;
}

function selectErrorCtor(name) {
  if (typeof name === 'string' && ERROR_CTORS[name]) {
    return ERROR_CTORS[name];
  }
  return Error;
}

function cloneError(val, memory, cloneInner) {
  const nameVal = val.name;
  const nameStr = nameVal === undefined ? 'Error' : toECMAString(nameVal);

  // Per HTML spec: message is serialized ONLY from an own data descriptor, coerced via ToString.
  const msgDesc = getOwnPropDesc(val, 'message');
  const hasOwnDataMessage = !!(msgDesc && hasOwn.call(msgDesc, 'value'));
  const messageStr = hasOwnDataMessage ? toECMAString(msgDesc.value) : undefined;

  // Stack is read via [[Get]] so custom prepareStackTrace / getters run and propagate errors.
  const stackVal = val.stack;
  const hasStack = typeof stackVal === 'string';

  // Per HTML StructuredSerializeInternal: only the 8 standard Error names preserve their constructor;
  // any custom .name serializes as 'Error' and deserializes as a plain Error with no own .name.
  const Ctor = selectErrorCtor(nameStr);
  let clone;
  if (typeof AggregateError === 'function' && Ctor === AggregateError) {
    clone = hasOwnDataMessage ? new AggregateError([], messageStr) : new AggregateError([]);
  } else {
    clone = hasOwnDataMessage ? new Ctor(messageStr) : new Ctor();
  }

  // Register in memory before cloning nested cause/errors so cyclic references resolve.
  memory.set(val, clone);

  if (hasStack) {
    Object.defineProperty(clone, 'stack', {
      value: stackVal,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (typeof AggregateError === 'function' && Ctor === AggregateError && hasOwn.call(val, 'errors')) {
    const clonedErrors = cloneInner(val.errors);
    Object.defineProperty(clone, 'errors', {
      value: clonedErrors,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (hasOwn.call(val, 'cause')) {
    const clonedCause = cloneInner(val.cause);
    Object.defineProperty(clone, 'cause', {
      value: clonedCause,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  return clone;
}

function cloneDOMException(val, MatchedCtor, memory, cloneInner, g) {
  const DOMEx = g?.DOMException ?? globalThis.DOMException ?? DOMExceptionPolyfill;
  const rawName = readProtoGetter(val, MatchedCtor, 'name');
  const rawMsg = readProtoGetter(val, MatchedCtor, 'message');
  const nameStr = rawName === undefined ? 'Error' : toECMAString(rawName);
  const msgStr = rawMsg === undefined ? '' : toECMAString(rawMsg);
  const stackVal = val.stack;
  const clone = new DOMEx(msgStr, nameStr);
  memory.set(val, clone);
  if (typeof stackVal === 'string') {
    try {
      Object.defineProperty(clone, 'stack', {
        value: stackVal,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    } catch {}
  }
  if (hasOwn.call(val, 'cause')) {
    const clonedCause = cloneInner(val.cause);
    Object.defineProperty(clone, 'cause', {
      value: clonedCause,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  return clone;
}

function defineDataProp(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function runStructuredClone(value, options, g) {
  const transferList = readTransferList(options, g);
  const transferSet = transferList.length > 0 ? new Set(transferList) : null;
  const transferredClones = transferSet ? new Map() : null;
  const memory = new Map();

  function cloneValue(val) {
    if (val === null || val === undefined) return val;
    const t = typeof val;
    if (t === 'boolean' || t === 'number' || t === 'string' || t === 'bigint') return val;
    if (t === 'symbol') throw makeDataCloneError('Symbol could not be cloned.', g);
    if (t === 'function') throw makeDataCloneError('Function could not be cloned.', g);

    if (memory.has(val)) return memory.get(val);

    // Detect revoked Proxy before any instanceof/prototype checks throw TypeError.
    try {
      Object.getPrototypeOf(val);
    } catch (e) {
      if (e instanceof TypeError && /revoked/i.test(e.message)) {
        throw makeDataCloneError('Revoked Proxy could not be cloned.', g);
      }
      throw e;
    }

    // 1. ArrayBuffer / SharedArrayBuffer
    if (isArrayBuffer(val)) {
      if (isDetachedArrayBuffer(val)) {
        throw makeDataCloneError('Cannot clone a detached ArrayBuffer.', g);
      }
      const copy = copyArrayBufferBytes(val);
      memory.set(val, copy);
      if (transferSet && transferSet.has(val)) {
        transferredClones.set(val, copy);
      }
      return copy;
    }
    if (isSharedArrayBuffer(val)) {
      // Same-agent SharedArrayBuffer shares backing bytes.
      memory.set(val, val);
      return val;
    }

    // 2. ArrayBufferView (DataView & TypedArrays)
    if (ArrayBuffer.isView(val)) {
      if (isDataView(val)) {
        const buf = dvBufferGetter.call(val);
        if (isArrayBuffer(buf) && isDetachedArrayBuffer(buf)) {
          throw makeDataCloneError('Cannot clone a DataView backed by a detached ArrayBuffer.', g);
        }
        const byteOffset = dvByteOffsetGetter.call(val);
        const byteLength = dvByteLengthGetter.call(val);
        const lengthTracking = isBufferResizableOrGrowable(buf) && byteOffset + byteLength === getBufferByteLength(buf);
        const clonedBuf = cloneValue(buf);
        const clone = lengthTracking
          ? new DataView(clonedBuf, byteOffset)
          : new DataView(clonedBuf, byteOffset, byteLength);
        memory.set(val, clone);
        return clone;
      }
      const tag = getTypedArrayTag(val);
      const Ctor = tag ? TYPED_ARRAY_CTORS[tag] : null;
      if (!Ctor) {
        throw makeDataCloneError(`Unsupported ArrayBufferView type: ${String(tag)}`, g);
      }
      const buf = taBufferGetter.call(val);
      if (isArrayBuffer(buf) && isDetachedArrayBuffer(buf)) {
        throw makeDataCloneError(`Cannot clone a ${tag} backed by a detached ArrayBuffer.`, g);
      }
      const byteOffset = taByteOffsetGetter.call(val);
      const length = taLengthGetter.call(val);
      const bufByteLength = getBufferByteLength(buf);
      const lengthTracking =
        isBufferResizableOrGrowable(buf) &&
        byteOffset <= bufByteLength &&
        length === Math.floor((bufByteLength - byteOffset) / Ctor.BYTES_PER_ELEMENT);
      const clonedBuf = cloneValue(buf);
      const clone = lengthTracking ? new Ctor(clonedBuf, byteOffset) : new Ctor(clonedBuf, byteOffset, length);
      memory.set(val, clone);
      return clone;
    }

    // 3. Boxed primitives (Boolean, Number, String, BigInt; boxed Symbol is uncloneable)
    const boxed = tryBoxedPrimitive(val);
    if (boxed) {
      if (boxed.kind === 'Symbol') {
        throw makeDataCloneError('[object Symbol] could not be cloned.', g);
      }
      let clone;
      if (boxed.kind === 'Boolean') clone = new Boolean(boxed.value);
      else if (boxed.kind === 'Number') clone = new Number(boxed.value);
      else if (boxed.kind === 'String') clone = new String(boxed.value);
      else clone = Object(boxed.value);
      memory.set(val, clone);
      return clone;
    }

    // 4. Date
    const d = tryDate(val);
    if (d.ok) {
      const clone = new Date(d.time);
      memory.set(val, clone);
      return clone;
    }

    // 5. RegExp (lastIndex resets to 0 per HTML spec)
    const re = tryRegExp(val);
    if (re) {
      const clone = new RegExp(re.source, re.flags);
      memory.set(val, clone);
      return clone;
    }

    // 6. Map
    if (isMap(val)) {
      const clone = new Map();
      memory.set(val, clone);
      mapForEach.call(val, (v, k) => {
        clone.set(cloneValue(k), cloneValue(v));
      });
      return clone;
    }

    // 7. Set
    if (isSet(val)) {
      const clone = new Set();
      memory.set(val, clone);
      setForEach.call(val, (item) => {
        clone.add(cloneValue(item));
      });
      return clone;
    }

    // 8. DOMException (must check before Error since DOMExceptionPolyfill extends Error)
    const DOMExCtor = findDOMExceptionCtor(val, g);
    if (DOMExCtor) {
      return cloneDOMException(val, DOMExCtor, memory, cloneValue, g);
    }

    // 9. Error and built-in subclasses
    if (isErrorInstance(val)) {
      return cloneError(val, memory, cloneValue);
    }

    // 10. File (must check before Blob since File extends Blob)
    const FileCtor = findFileCtor(val, g);
    if (FileCtor) {
      const name = readProtoGetter(val, FileCtor, 'name');
      const type = readProtoGetter(val, FileCtor, 'type');
      const lastModified = readProtoGetter(val, FileCtor, 'lastModified');
      const clone = new FileCtor([val], name, { type, lastModified });
      memory.set(val, clone);
      return clone;
    }

    // 11. Blob
    const BlobCtor = findBlobCtor(val, g);
    if (BlobCtor) {
      const type = readProtoGetter(val, BlobCtor, 'type');
      const clone = new BlobCtor([val], { type });
      memory.set(val, clone);
      return clone;
    }

    // 12. Uncloneable built-ins (WeakMap, WeakSet, Promise, WeakRef, FinalizationRegistry)
    const uncloneable = isUncloneableBuiltin(val);
    if (uncloneable) {
      throw makeDataCloneError(`${uncloneable} could not be cloned.`, g);
    }

    // 13. Array (preserves length, sparse holes, and own enumerable expando properties)
    let isArr = false;
    try {
      isArr = Array.isArray(val);
    } catch {
      // Revoked Proxy throws TypeError on Array.isArray
      throw makeDataCloneError('Proxy could not be cloned.', g);
    }
    if (isArr) {
      const clone = new Array(val.length);
      memory.set(val, clone);
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!hasOwn.call(val, key)) continue;
        defineDataProp(clone, key, cloneValue(val[key]));
      }
      return clone;
    }

    // 14. A Blob or File without its constructor in this realm: its bytes are not own properties, so 15 would lose them
    const fileTag = platformFileTag(val);
    if (fileTag) throw makeDataCloneError(`${fileTag} could not be cloned.`, g);

    // 15. Plain object, class instance, Object.prototype, or non-revoked Proxy around object
    let keys;
    try {
      keys = Object.keys(val);
    } catch (e) {
      if (e instanceof TypeError && /revoked/i.test(e.message)) {
        throw makeDataCloneError('Revoked Proxy could not be cloned.', g);
      }
      throw e;
    }
    const clone = {};
    memory.set(val, clone);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!hasOwn.call(val, key)) continue;
      defineDataProp(clone, key, cloneValue(val[key]));
    }
    return clone;
  }

  const result = cloneValue(value);

  // Re-validate transfer list AFTER serialization (getters may have detached a buffer during clone).
  if (transferList.length > 0) {
    for (let i = 0; i < transferList.length; i++) {
      if (isDetachedArrayBuffer(transferList[i])) {
        throw makeDataCloneError('Cannot transfer an ArrayBuffer that was detached during serialization.', g);
      }
    }
    // Sync any mutations made to transferred buffers during serialization, then detach originals.
    for (let i = 0; i < transferList.length; i++) {
      const ab = transferList[i];
      const clonedAb = transferredClones.get(ab);
      if (clonedAb) {
        const len = abByteLengthGetter ? abByteLengthGetter.call(ab) : ab.byteLength;
        if (len === clonedAb.byteLength && len > 0) {
          new Uint8Array(clonedAb).set(new Uint8Array(ab));
        }
      }
      if (abTransfer) {
        // Throws TypeError for non-detachable buffers such as WebAssembly.Memory.prototype.buffer.
        abTransfer.call(ab, 0);
      } else if (typeof g?.HermesInternal?.detachArrayBuffer === 'function') {
        g.HermesInternal.detachArrayBuffer(ab);
      }
    }
  }

  return result;
}

export function structuredClone(value, options) {
  if (arguments.length < 1) {
    throw new TypeError("Failed to execute 'structuredClone': 1 argument required, but only 0 present.");
  }
  return runStructuredClone(value, options, globalThis);
}

export function installStructuredClone(g, { force = false } = {}) {
  installDOMException(g);
  if (!force && typeof g.structuredClone === 'function') {
    return g.structuredClone;
  }
  const bound = function structuredClone(value, options) {
    if (arguments.length < 1) {
      throw new TypeError("Failed to execute 'structuredClone': 1 argument required, but only 0 present.");
    }
    return runStructuredClone(value, options, g);
  };
  Object.defineProperty(g, 'structuredClone', {
    value: bound,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  return bound;
}
