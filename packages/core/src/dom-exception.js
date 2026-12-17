// DOMException for the native targets (Hermes has none): web-events.js, web-abort.js,
// web-fetch.js (AbortError, TimeoutError, NetworkError), and web-crypto.js (TypeMismatchError,
// QuotaExceededError) share this single WHATWG WebIDL-compliant class. Plain module, no imports.

const DOM_EX_STATE = new WeakMap();

const LEGACY_CONSTANTS = [
  ['INDEX_SIZE_ERR', 1],
  ['DOMSTRING_SIZE_ERR', 2],
  ['HIERARCHY_REQUEST_ERR', 3],
  ['WRONG_DOCUMENT_ERR', 4],
  ['INVALID_CHARACTER_ERR', 5],
  ['NO_DATA_ALLOWED_ERR', 6],
  ['NO_MODIFICATION_ALLOWED_ERR', 7],
  ['NOT_FOUND_ERR', 8],
  ['NOT_SUPPORTED_ERR', 9],
  ['INUSE_ATTRIBUTE_ERR', 10],
  ['INVALID_STATE_ERR', 11],
  ['SYNTAX_ERR', 12],
  ['INVALID_MODIFICATION_ERR', 13],
  ['NAMESPACE_ERR', 14],
  ['INVALID_ACCESS_ERR', 15],
  ['VALIDATION_ERR', 16],
  ['TYPE_MISMATCH_ERR', 17],
  ['SECURITY_ERR', 18],
  ['NETWORK_ERR', 19],
  ['ABORT_ERR', 20],
  ['URL_MISMATCH_ERR', 21],
  ['QUOTA_EXCEEDED_ERR', 22],
  ['TIMEOUT_ERR', 23],
  ['INVALID_NODE_TYPE_ERR', 24],
  ['DATA_CLONE_ERR', 25],
];

// WHATWG WebIDL Error Names Table legacy code mapping:
// DOMStringSizeError (2), NoDataAllowedError (6), and ValidationError (16) have no error-name
// entries in the WebIDL table and therefore map to 0 (matching Chromium, Node v24, and Bun).
export const DOM_CODES = Object.freeze(
  Object.assign(Object.create(null), {
    IndexSizeError: 1,
    DOMStringSizeError: 0,
    HierarchyRequestError: 3,
    WrongDocumentError: 4,
    InvalidCharacterError: 5,
    NoDataAllowedError: 0,
    NoModificationAllowedError: 7,
    NotFoundError: 8,
    NotSupportedError: 9,
    InUseAttributeError: 10,
    InvalidStateError: 11,
    SyntaxError: 12,
    InvalidModificationError: 13,
    NamespaceError: 14,
    InvalidAccessError: 15,
    ValidationError: 0,
    TypeMismatchError: 17,
    SecurityError: 18,
    NetworkError: 19,
    AbortError: 20,
    URLMismatchError: 21,
    QuotaExceededError: 22,
    TimeoutError: 23,
    InvalidNodeTypeError: 24,
    DataCloneError: 25,
  }),
);

function getState(self) {
  const st = DOM_EX_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

const DOMExceptionProto = Object.create(Error.prototype);

function DOMExceptionCtor() {}

Object.defineProperties(DOMExceptionCtor, {
  name: {
    value: 'DOMException',
    writable: false,
    enumerable: false,
    configurable: true,
  },
  length: {
    value: 0,
    writable: false,
    enumerable: false,
    configurable: true,
  },
  prototype: {
    value: DOMExceptionProto,
    writable: false,
    enumerable: false,
    configurable: false,
  },
});

export const DOMExceptionPolyfill = new Proxy(DOMExceptionCtor, {
  apply() {
    throw new TypeError(
      "Failed to construct 'DOMException': Please use the 'new' operator, this DOM object constructor cannot be called as a function.",
    );
  },
  construct(_target, args, newTarget) {
    // Convert arguments per WebIDL before reading new.target.prototype.
    const msg = args[0] === undefined ? '' : `${args[0]}`;
    const nameArg = args[1];
    let errName = 'Error';
    let hasCause = false;
    let cause;
    if (nameArg !== undefined) {
      if (nameArg !== null && typeof nameArg === 'object') {
        errName = nameArg.name === undefined ? 'Error' : `${nameArg.name}`;
        if ('cause' in nameArg) {
          hasCause = true;
          cause = nameArg.cause;
        }
      } else {
        errName = `${nameArg}`;
      }
    }

    const rawProto = newTarget.prototype;
    const proto =
      rawProto !== null && (typeof rawProto === 'object' || typeof rawProto === 'function')
        ? rawProto
        : DOMExceptionProto;
    const instance = new Error();
    Object.setPrototypeOf(instance, proto);
    DOM_EX_STATE.set(instance, { message: msg, name: errName });
    if (hasCause) {
      Object.defineProperty(instance, 'cause', {
        value: cause,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(instance, newTarget);
    }
    return instance;
  },
});

const DOMExceptionAccessors = {
  get name() {
    return getState(this).name;
  },
  get message() {
    return getState(this).message;
  },
  get code() {
    const n = getState(this).name;
    return DOM_CODES[n] || 0;
  },
};

Object.defineProperties(DOMExceptionProto, {
  constructor: {
    value: DOMExceptionPolyfill,
    writable: true,
    enumerable: false,
    configurable: true,
  },
  ...Object.getOwnPropertyDescriptors(DOMExceptionAccessors),
  [Symbol.toStringTag]: {
    value: 'DOMException',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

for (const [key, value] of LEGACY_CONSTANTS) {
  const desc = { value, writable: false, enumerable: true, configurable: false };
  Object.defineProperty(DOMExceptionPolyfill, key, desc);
  Object.defineProperty(DOMExceptionProto, key, desc);
}

/** `g.DOMException` (installed when the engine has none, or when `force` is true). */
export function installDOMException(g, { force = false } = {}) {
  if (force || typeof g.DOMException === 'undefined') {
    Object.defineProperty(g, 'DOMException', {
      value: DOMExceptionPolyfill,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  return g.DOMException;
}
