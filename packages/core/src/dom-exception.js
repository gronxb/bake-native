// DOMException for the native targets (Hermes has none): web-events.js, web-abort.js,
// web-fetch.js (AbortError, TimeoutError, NetworkError), and web-crypto.js (TypeMismatchError,
// QuotaExceededError) share this single WHATWG WebIDL-compliant class. Plain module, no imports.

const DOM_EXCEPTION_STATE = Symbol('bake.domException');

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

export const DOM_CODES = Object.freeze(
  Object.assign(Object.create(null), {
    IndexSizeError: 1,
    DOMStringSizeError: 2,
    HierarchyRequestError: 3,
    WrongDocumentError: 4,
    InvalidCharacterError: 5,
    NoDataAllowedError: 6,
    NoModificationAllowedError: 7,
    NotFoundError: 8,
    NotSupportedError: 9,
    InUseAttributeError: 10,
    InvalidStateError: 11,
    SyntaxError: 12,
    InvalidModificationError: 13,
    NamespaceError: 14,
    InvalidAccessError: 15,
    ValidationError: 16,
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
  if (self == null || typeof self !== 'object' || !(DOM_EXCEPTION_STATE in self)) {
    throw new TypeError('Illegal invocation');
  }
  return self[DOM_EXCEPTION_STATE];
}

export class DOMExceptionPolyfill extends Error {
  constructor(message = '', name = 'Error') {
    const msg = `${message}`;
    let errName = 'Error';
    let hasCause = false;
    let cause;
    if (name !== null && typeof name === 'object') {
      errName = name.name === undefined ? 'Error' : `${name.name}`;
      if ('cause' in name) {
        hasCause = true;
        cause = name.cause;
      }
    } else {
      errName = `${name}`;
    }
    super();
    Object.defineProperty(this, DOM_EXCEPTION_STATE, {
      value: { message: msg, name: errName },
      writable: false,
      enumerable: false,
      configurable: false,
    });
    if (hasCause) {
      Object.defineProperty(this, 'cause', {
        value: cause,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, new.target);
    }
  }
}

Object.defineProperty(DOMExceptionPolyfill, 'name', {
  value: 'DOMException',
  writable: false,
  enumerable: false,
  configurable: true,
});

Object.defineProperties(DOMExceptionPolyfill.prototype, {
  name: {
    get() {
      return getState(this).name;
    },
    enumerable: true,
    configurable: true,
  },
  message: {
    get() {
      return getState(this).message;
    },
    enumerable: true,
    configurable: true,
  },
  code: {
    get() {
      const n = getState(this).name;
      return DOM_CODES[n] || 0;
    },
    enumerable: true,
    configurable: true,
  },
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
  Object.defineProperty(DOMExceptionPolyfill.prototype, key, desc);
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
