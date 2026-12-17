// Live Hermes Web Standard Conformance Suite for BakeNative.
// Pure Hermes-compatible JS (no Node APIs, no Vitest).
// Runs AFTER `packages/core/src/host-runtime.js` bootstraps `globalThis` and exercises
// ONLY the live `globalThis.*` APIs (never re-importing polyfills directly).

import { runBareStructuredCloneSuite } from './bare-clone-suite.js';

export const CONFORMANCE_RESULT_BEGIN = 'CONFORMANCE_RESULT_BEGIN:';
export const CONFORMANCE_RESULT_END = ':CONFORMANCE_RESULT_END';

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

function createRunner() {
  const results = [];
  const asyncTasks = [];

  function test(api, suite, name, fn) {
    try {
      fn();
      results.push({ api, suite, test: name, passed: true });
    } catch (err) {
      results.push({
        api,
        suite,
        test: name,
        passed: false,
        error: err && err.message ? String(err.message) : String(err),
      });
    }
  }

  function testAsync(api, suite, name, fn) {
    const p = Promise.resolve()
      .then(() => fn())
      .then(
        () => {
          results.push({ api, suite, test: name, passed: true });
        },
        (err) => {
          results.push({
            api,
            suite,
            test: name,
            passed: false,
            error: err && err.message ? String(err.message) : String(err),
          });
        },
      );
    asyncTasks.push(p);
  }

  return { results, asyncTasks, test, testAsync };
}

// ------------------------------------------------------------------ 1. DOMException (full)

function runDOMExceptionSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('DOMException', 'dom-exception', 'constructor, prototype chain, and Symbol.toStringTag', () => {
    const DOMException = g.DOMException;
    assert(typeof DOMException === 'function', 'globalThis.DOMException must be a function');
    assertThrows(() => DOMException('x'), TypeError, 'call without new');

    const d0 = new DOMException();
    assert(d0 instanceof DOMException, 'instanceof DOMException');
    assert(d0 instanceof Error, 'instanceof Error');
    assertEq(d0.name, 'Error', 'default name');
    assertEq(d0.message, '', 'default message');
    assertEq(d0.code, 0, 'default code');
    assertEq(Object.prototype.toString.call(d0), '[object DOMException]', 'toStringTag');

    const cause = new Error('root');
    const d1 = new DOMException('timed out', { name: 'TimeoutError', cause });
    assertEq(d1.name, 'TimeoutError', 'options.name');
    assertEq(d1.message, 'timed out', 'message');
    assertEq(d1.code, 23, 'TimeoutError code');
    assertEq(d1.cause, cause, 'options.cause');
  });

  test('DOMException', 'dom-exception', 'all 25 legacy constants and WHATWG Error Names Table codes', () => {
    const DOMException = g.DOMException;
    const constants = [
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
    for (let i = 0; i < constants.length; i++) {
      const [k, v] = constants[i];
      assertEq(DOMException[k], v, 'ctor.' + k);
      assertEq(DOMException.prototype[k], v, 'proto.' + k);
    }

    assertEq(new DOMException('', 'IndexSizeError').code, 1, 'IndexSizeError');
    assertEq(new DOMException('', 'DOMStringSizeError').code, 0, 'DOMStringSizeError -> 0');
    assertEq(new DOMException('', 'NoDataAllowedError').code, 0, 'NoDataAllowedError -> 0');
    assertEq(new DOMException('', 'ValidationError').code, 0, 'ValidationError -> 0');
    assertEq(new DOMException('', 'AbortError').code, 20, 'AbortError');
    assertEq(new DOMException('', 'QuotaExceededError').code, 22, 'QuotaExceededError');
    assertEq(new DOMException('', 'DataCloneError').code, 25, 'DataCloneError');
    assertEq(new DOMException('', 'CustomUnknownError').code, 0, 'unknown -> 0');
  });

  test('DOMException', 'dom-exception', 'WeakMap brand checks reject spoofed receivers', () => {
    const DOMException = g.DOMException;
    const d = new DOMException('msg', 'AbortError');
    const spoof = Object.create(d);
    assertThrows(() => spoof.name, TypeError, 'spoof.name');
    assertThrows(() => spoof.message, TypeError, 'spoof.message');
    assertThrows(() => spoof.code, TypeError, 'spoof.code');
    assertThrows(() => Object.getOwnPropertyDescriptor(DOMException.prototype, 'name').get.call({}), TypeError);
  });
}

// ------------------------------------------------------------------ 2. Event / CustomEvent / EventTarget

function runEventsSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('Event', 'events', 'constructor, constants, flags, cancelation, and WeakMap brand checks', () => {
    const Event = g.Event;
    assertThrows(() => new Event(), TypeError, 'missing type');
    assertThrows(() => Event('click'), TypeError, 'call without new');
    assertEq(Event.NONE, 0);
    assertEq(Event.CAPTURING_PHASE, 1);
    assertEq(Event.AT_TARGET, 2);
    assertEq(Event.BUBBLING_PHASE, 3);

    const ev = new Event('click', { bubbles: true, cancelable: true, composed: true });
    assertEq(ev.type, 'click');
    assertEq(ev.bubbles, true);
    assertEq(ev.cancelable, true);
    assertEq(ev.composed, true);
    assertEq(ev.isTrusted, false);
    assertEq(ev.eventPhase, 0);
    assertEq(ev.defaultPrevented, false);
    assertEq(ev.returnValue, true);
    assertEq(Object.prototype.toString.call(ev), '[object Event]');
    assertDeepEq(ev.composedPath(), [], 'composedPath before dispatch');

    ev.preventDefault();
    assertEq(ev.defaultPrevented, true);
    assertEq(ev.returnValue, false);

    ev.initEvent('custom', false, false);
    assertEq(ev.type, 'custom');
    assertEq(ev.bubbles, false);
    assertEq(ev.cancelable, false);
    assertEq(ev.defaultPrevented, false);

    const spoof = Object.create(ev);
    assertThrows(() => spoof.type, TypeError, 'spoof.type');
    assertThrows(() => spoof.preventDefault(), TypeError, 'spoof.preventDefault');
  });

  test('CustomEvent', 'events', 'subclass of Event, detail, initCustomEvent, and WeakMap brand checks', () => {
    const { Event, CustomEvent } = g;
    const ce0 = new CustomEvent('ping');
    assert(ce0 instanceof CustomEvent, 'instanceof CustomEvent');
    assert(ce0 instanceof Event, 'instanceof Event');
    assertEq(ce0.detail, null, 'default detail is null');
    assertEq(Object.prototype.toString.call(ce0), '[object CustomEvent]');

    const payload = { id: 42 };
    const ce1 = new CustomEvent('pong', { detail: payload, cancelable: true });
    assertEq(ce1.detail, payload);
    assertEq(ce1.cancelable, true);

    ce1.initCustomEvent('reinit', true, false, 'next');
    assertEq(ce1.type, 'reinit');
    assertEq(ce1.bubbles, true);
    assertEq(ce1.cancelable, false);
    assertEq(ce1.detail, 'next');

    const spoof = Object.create(ce1);
    assertThrows(() => spoof.detail, TypeError, 'spoof.detail');
  });

  test(
    'EventTarget',
    'events',
    'capture, once, passive, handleEvent, stopImmediatePropagation, signal, brand checks',
    () => {
      const { Event, EventTarget, AbortController } = g;
      const et = new EventTarget();
      const order = [];

      et.addEventListener('a', () => order.push('first'));
      et.addEventListener(
        'a',
        {
          handleEvent(e) {
            order.push('obj:' + e.type);
          },
        },
        { once: true },
      );

      const ac = new AbortController();
      et.addEventListener('a', () => order.push('aborted'), { signal: ac.signal });
      ac.abort();

      et.dispatchEvent(new Event('a'));
      et.dispatchEvent(new Event('a'));
      assertDeepEq(order, ['first', 'obj:a', 'first'], 'dispatch order');

      // Passive listener ignores preventDefault()
      const et2 = new EventTarget();
      et2.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
        },
        { passive: true },
      );
      const ev = new Event('wheel', { cancelable: true });
      assertEq(et2.dispatchEvent(ev), true, 'passive preventDefault ignored');
      assertEq(ev.defaultPrevented, false);

      // Non-passive preventDefault cancels dispatchEvent return value
      et2.addEventListener('wheel', (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      });
      let afterImmediate = false;
      et2.addEventListener('wheel', () => {
        afterImmediate = true;
      });
      const ev2 = new Event('wheel', { cancelable: true });
      assertEq(et2.dispatchEvent(ev2), false, 'canceled returns false');
      assertEq(afterImmediate, false, 'stopImmediatePropagation');

      const spoof = Object.create(et);
      assertThrows(() => spoof.dispatchEvent(new Event('x')), TypeError, 'spoof EventTarget');
    },
  );
}

// ------------------------------------------------------------------ 3. AbortController / AbortSignal (full)

function runAbortSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  test('AbortController', 'abort', 'abort lifecycle, custom reasons, idempotency, and WeakMap brand checks', () => {
    const { AbortController, AbortSignal, EventTarget, DOMException } = g;
    const ctrl = new AbortController();
    assert(ctrl.signal instanceof AbortSignal, 'signal instanceof AbortSignal');
    assert(ctrl.signal instanceof EventTarget, 'signal instanceof EventTarget');
    assertEq(ctrl.signal.aborted, false);
    assertEq(ctrl.signal.reason, undefined);

    let fired = 0;
    let trusted = false;
    ctrl.signal.addEventListener('abort', (e) => {
      fired++;
      trusted = e.isTrusted;
    });

    ctrl.abort();
    assertEq(ctrl.signal.aborted, true);
    assert(ctrl.signal.reason instanceof DOMException, 'default reason is DOMException');
    assertEq(ctrl.signal.reason.name, 'AbortError');
    assertEq(fired, 1);
    assertEq(trusted, true, 'abort event is trusted');

    // Second abort is a no-op
    ctrl.abort('second');
    assertEq(fired, 1);
    assertEq(ctrl.signal.reason.name, 'AbortError');

    // Custom falsy reason preserved
    const ctrl2 = new AbortController();
    ctrl2.abort(null);
    assertEq(ctrl2.signal.aborted, true);
    assertEq(ctrl2.signal.reason, null);

    const spoof = Object.create(ctrl);
    assertThrows(() => spoof.signal, TypeError, 'spoof.signal');
    assertThrows(() => spoof.abort(), TypeError, 'spoof.abort');
  });

  test(
    'AbortSignal',
    'abort',
    'illegal constructor, static abort(), throwIfAborted(), onabort, any(), brand checks',
    () => {
      const { AbortController, AbortSignal, DOMException } = g;
      assertThrows(() => new AbortSignal(), TypeError, 'new AbortSignal throws');

      const s0 = AbortSignal.abort();
      assertEq(s0.aborted, true);
      assert(s0.reason instanceof DOMException);
      assertEq(s0.reason.name, 'AbortError');
      const thrown0 = assertThrows(() => s0.throwIfAborted());
      assertEq(thrown0, s0.reason);

      const customErr = { code: 'CUSTOM' };
      const s1 = AbortSignal.abort(customErr);
      assertEq(s1.reason, customErr);
      assertEq(
        assertThrows(() => s1.throwIfAborted()),
        customErr,
      );

      // onabort + addEventListener registration order
      const ac = new AbortController();
      const seq = [];
      ac.signal.onabort = () => seq.push('onabort');
      ac.signal.addEventListener('abort', () => seq.push('listener'));
      ac.abort('go');
      assertDeepEq(seq, ['onabort', 'listener'], 'onabort fires in registration order');

      // AbortSignal.any()
      const a1 = new AbortController();
      const a2 = new AbortController();
      const combined = AbortSignal.any([a1.signal, a2.signal]);
      assertEq(combined.aborted, false);
      a2.abort('winner');
      assertEq(combined.aborted, true);
      assertEq(combined.reason, 'winner');
      a1.abort('loser');
      assertEq(combined.reason, 'winner');

      // Already aborted source propagates immediately
      const pre = AbortSignal.any([AbortSignal.abort('already'), new AbortController().signal]);
      assertEq(pre.aborted, true);
      assertEq(pre.reason, 'already');

      // Rejects spoofed signal
      const spoof = Object.create(s0);
      assertThrows(() => spoof.aborted, TypeError, 'spoof.aborted');
      assertThrows(() => spoof.reason, TypeError, 'spoof.reason');
      assertThrows(() => spoof.throwIfAborted(), TypeError, 'spoof.throwIfAborted');
      assertThrows(() => AbortSignal.any([spoof]), TypeError, 'AbortSignal.any rejects spoof');
    },
  );

  testAsync('AbortSignal', 'abort', 'AbortSignal.timeout() aborts with TimeoutError DOMException', () => {
    const { AbortSignal, DOMException } = g;
    return new Promise((resolve, reject) => {
      const sig = AbortSignal.timeout(15);
      assertEq(sig.aborted, false, 'not aborted initially');
      sig.addEventListener('abort', () => {
        try {
          assertEq(sig.aborted, true, 'aborted on timeout');
          assert(sig.reason instanceof DOMException, 'reason is DOMException');
          assertEq(sig.reason.name, 'TimeoutError', 'reason.name is TimeoutError');
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });
  });
}

// ------------------------------------------------------------------ 4. URL & URLSearchParams (WPT 1,230 cases!)

function runUrlSuite(r, wpt, { includeCreateObjectUrlXfail = true } = {}) {
  const g = globalThis;
  const { test } = r;
  const URL = g.URL;
  const URLSearchParams = g.URLSearchParams;

  const wptSummary = {
    urltestdata: { total: 0, passed: 0, failed: 0 },
    setters: { total: 0, passed: 0, failed: 0 },
    toascii: { total: 0, passed: 0, failed: 0 },
  };

  // --- Full WPT urltestdata.json (869 cases grouped by WPT section) ---
  const componentKeys = [
    'href',
    'protocol',
    'username',
    'password',
    'host',
    'hostname',
    'port',
    'pathname',
    'search',
    'hash',
  ];

  const sections = [];
  for (let i = 0; i < wpt.urltestdata.length; i++) {
    const item = wpt.urltestdata[i];
    if (typeof item === 'string') {
      sections.push({ label: item, entries: [] });
    } else if (item && typeof item === 'object') {
      if (sections.length === 0) sections.push({ label: 'default', entries: [] });
      sections[sections.length - 1].entries.push({ index: i, entry: item });
    }
  }

  for (let s = 0; s < sections.length; s++) {
    const sec = sections[s];
    if (sec.entries.length === 0) continue;
    const secName = 'WPT urltestdata[' + s + ']: ' + sec.label.slice(0, 60) + ' (' + sec.entries.length + ' cases)';
    test('URL', 'wpt-url', secName, () => {
      const failures = [];
      for (let j = 0; j < sec.entries.length; j++) {
        const { index, entry } = sec.entries[j];
        wptSummary.urltestdata.total++;
        const hasBase = entry.base !== null && entry.base !== undefined;
        let caseErr = null;

        if (entry.failure) {
          let threwTypeError = false;
          try {
            if (hasBase) new URL(entry.input, entry.base);
            else new URL(entry.input);
          } catch (e) {
            threwTypeError = e instanceof TypeError;
          }
          const canParseVal = hasBase ? URL.canParse(entry.input, entry.base) : URL.canParse(entry.input);
          const parseVal = hasBase ? URL.parse(entry.input, entry.base) : URL.parse(entry.input);
          if (!threwTypeError || canParseVal !== false || parseVal !== null) {
            caseErr =
              'idx=' +
              index +
              ' input=' +
              JSON.stringify(entry.input) +
              ' base=' +
              JSON.stringify(entry.base) +
              ' expected failure (threwTypeError=' +
              threwTypeError +
              ', canParse=' +
              canParseVal +
              ', parse=' +
              String(parseVal) +
              ')';
          }
        } else {
          try {
            const u = hasBase ? new URL(entry.input, entry.base) : new URL(entry.input);
            for (let k = 0; k < componentKeys.length; k++) {
              const key = componentKeys[k];
              if (u[key] !== entry[key]) {
                caseErr =
                  'idx=' +
                  index +
                  ' input=' +
                  JSON.stringify(entry.input) +
                  ' base=' +
                  JSON.stringify(entry.base) +
                  ' .' +
                  key +
                  ' expected ' +
                  JSON.stringify(entry[key]) +
                  ' got ' +
                  JSON.stringify(u[key]);
                break;
              }
            }
            if (!caseErr && 'origin' in entry && u.origin !== entry.origin) {
              caseErr =
                'idx=' +
                index +
                ' input=' +
                JSON.stringify(entry.input) +
                ' .origin expected ' +
                JSON.stringify(entry.origin) +
                ' got ' +
                JSON.stringify(u.origin);
            }
            if (!caseErr && 'searchParams' in entry && u.searchParams.toString() !== entry.searchParams) {
              caseErr =
                'idx=' +
                index +
                ' input=' +
                JSON.stringify(entry.input) +
                ' .searchParams expected ' +
                JSON.stringify(entry.searchParams) +
                ' got ' +
                JSON.stringify(u.searchParams.toString());
            }
            if (!caseErr) {
              const canParseVal = hasBase ? URL.canParse(entry.input, entry.base) : URL.canParse(entry.input);
              const parsed = hasBase ? URL.parse(entry.input, entry.base) : URL.parse(entry.input);
              if (canParseVal !== true || !parsed || parsed.href !== entry.href) {
                caseErr = 'idx=' + index + ' input=' + JSON.stringify(entry.input) + ' canParse/parse mismatch';
              }
            }
          } catch (e) {
            caseErr =
              'idx=' +
              index +
              ' input=' +
              JSON.stringify(entry.input) +
              ' base=' +
              JSON.stringify(entry.base) +
              ' threw ' +
              String(e);
          }
        }

        if (caseErr) {
          wptSummary.urltestdata.failed++;
          if (failures.length < 5) failures.push(caseErr);
        } else {
          wptSummary.urltestdata.passed++;
        }
      }
      if (failures.length > 0) {
        throw new Error(failures.length + ' failure(s): ' + failures.join(' | '));
      }
    });
  }

  // --- Full WPT setters_tests.json (274 cases across all 10 properties) ---
  const setterProps = Object.keys(wpt.settersTests).filter((k) => k !== 'comment');
  for (let p = 0; p < setterProps.length; p++) {
    const prop = setterProps[p];
    const cases = wpt.settersTests[prop];
    test('URL', 'wpt-url-setters', 'WPT setters_tests.' + prop + ' (' + cases.length + ' cases)', () => {
      const failures = [];
      for (let i = 0; i < cases.length; i++) {
        const tc = cases[i];
        wptSummary.setters.total++;
        let caseErr = null;
        try {
          const u = new URL(tc.href);
          u[prop] = tc.new_value;
          const expKeys = Object.keys(tc.expected);
          for (let k = 0; k < expKeys.length; k++) {
            const ek = expKeys[k];
            if (u[ek] !== tc.expected[ek]) {
              caseErr =
                'idx=' +
                i +
                ' href=' +
                JSON.stringify(tc.href) +
                ' new_value=' +
                JSON.stringify(tc.new_value) +
                ' .' +
                ek +
                ' expected ' +
                JSON.stringify(tc.expected[ek]) +
                ' got ' +
                JSON.stringify(u[ek]);
              break;
            }
          }
        } catch (e) {
          caseErr = 'idx=' + i + ' href=' + JSON.stringify(tc.href) + ' threw ' + String(e);
        }
        if (caseErr) {
          wptSummary.setters.failed++;
          if (failures.length < 5) failures.push(caseErr);
        } else {
          wptSummary.setters.passed++;
        }
      }
      if (failures.length > 0) {
        throw new Error(failures.length + ' failure(s): ' + failures.join(' | '));
      }
    });
  }

  // --- Full WPT toascii.json (87 cases: constructor + host setter + hostname setter) ---
  const toasciiCases = wpt.toascii.filter((x) => x && typeof x === 'object');
  test(
    'URL',
    'wpt-url-toascii',
    'WPT toascii.json (' + toasciiCases.length + ' cases: constructor + host + hostname)',
    () => {
      const failures = [];
      for (let i = 0; i < toasciiCases.length; i++) {
        const tc = toasciiCases[i];
        wptSummary.toascii.total++;
        let caseErr = null;
        const full = 'https://' + tc.input + '/x';

        if (tc.output !== null) {
          try {
            const u = new URL(full);
            if (
              u.host !== tc.output ||
              u.hostname !== tc.output ||
              u.pathname !== '/x' ||
              u.href !== 'https://' + tc.output + '/x'
            ) {
              caseErr =
                'ctor idx=' +
                i +
                ' input=' +
                JSON.stringify(tc.input) +
                ' expected ' +
                JSON.stringify(tc.output) +
                ' got host=' +
                JSON.stringify(u.host);
            }
          } catch (e) {
            caseErr = 'ctor idx=' + i + ' input=' + JSON.stringify(tc.input) + ' threw ' + String(e);
          }
        } else {
          let threwTypeError = false;
          try {
            new URL(full);
          } catch (e) {
            threwTypeError = e instanceof TypeError;
          }
          if (!threwTypeError || URL.canParse(full) !== false) {
            caseErr = 'ctor idx=' + i + ' input=' + JSON.stringify(tc.input) + ' expected failure';
          }
        }

        if (!caseErr) {
          const setterNames = ['host', 'hostname'];
          for (let sn = 0; sn < setterNames.length; sn++) {
            const prop = setterNames[sn];
            const u = new URL('https://x/x');
            u[prop] = tc.input;
            const expected = tc.output !== null ? tc.output : 'x';
            if (u[prop] !== expected) {
              caseErr =
                'setter.' +
                prop +
                ' idx=' +
                i +
                ' input=' +
                JSON.stringify(tc.input) +
                ' expected ' +
                JSON.stringify(expected) +
                ' got ' +
                JSON.stringify(u[prop]);
              break;
            }
          }
        }

        if (caseErr) {
          wptSummary.toascii.failed++;
          if (failures.length < 5) failures.push(caseErr);
        } else {
          wptSummary.toascii.passed++;
        }
      }
      if (failures.length > 0) {
        throw new Error(failures.length + ' failure(s): ' + failures.join(' | '));
      }
    },
  );

  // URL WeakMap brand checks & live searchParams sync
  test('URL', 'url', 'WeakMap brand checks, toJSON, and live searchParams sync', () => {
    const u = new URL('https://example.com/p?a=1');
    assertEq(u.toJSON(), 'https://example.com/p?a=1');
    assertEq(u.toString(), 'https://example.com/p?a=1');
    const sp = u.searchParams;
    sp.append('b', '2');
    assertEq(u.search, '?a=1&b=2');
    u.href = 'https://other.test/?c=3';
    assertEq(u.searchParams, sp, 'same searchParams instance reused');
    assertEq(sp.get('c'), '3');

    const spoof = Object.create(u);
    assertThrows(() => spoof.href, TypeError, 'spoof URL.href');
    assertThrows(() => spoof.toString(), TypeError, 'spoof URL.toString');
    assertThrows(() => URL.prototype.toString.call({ href: 'fake' }), TypeError, 'fake receiver toString');
    assertThrows(() => URL.prototype.toJSON.call({ href: 'fake' }), TypeError, 'fake receiver toJSON');
  });

  if (includeCreateObjectUrlXfail) {
    // Documented XFAIL gap for URL
    test('URL', 'url', 'URL.createObjectURL and URL.revokeObjectURL are functions', () => {
      assert(typeof URL.createObjectURL === 'function', 'URL.createObjectURL is missing');
      assert(typeof URL.revokeObjectURL === 'function', 'URL.revokeObjectURL is missing');
    });
  }

  // --- URLSearchParams (specCoverage: 'full') ---
  test(
    'URLSearchParams',
    'url-search-params',
    'constructor overloads, CRUD, two-arg delete/has, sort, and USVString',
    () => {
      assertThrows(() => URLSearchParams('a=1'), TypeError, 'call without new');
      assertThrows(() => new URLSearchParams([['only-one']]), TypeError, 'bad pair length');

      const sp = new URLSearchParams('?c=4&a=2&b=3&a=1');
      assertEq(sp.size, 4);
      assertEq(sp.get('a'), '2');
      assertDeepEq(sp.getAll('a'), ['2', '1']);
      assertEq(sp.has('a', '1'), true);
      assertEq(sp.has('a', '9'), false);
      sp.delete('a', '2');
      assertDeepEq(sp.getAll('a'), ['1']);
      sp.sort();
      assertEq(sp.toString(), 'a=1&b=3&c=4');
      assertEq(URLSearchParams.prototype[Symbol.iterator], URLSearchParams.prototype.entries);

      // Lone surrogates converted to U+FFFD per USVString
      const sur = new URLSearchParams();
      sur.append('a\uD800b', 'v\uDC00');
      assertEq(sur.get('a\uFFFDb'), 'v\uFFFD');
      assertEq(sur.toString(), 'a%EF%BF%BDb=v%EF%BF%BD');
    },
  );

  test('URLSearchParams', 'url-search-params', 'WeakMap brand checks reject spoofed instances and iterators', () => {
    const sp = new URLSearchParams('k=v');
    assertEq(Object.prototype.toString.call(sp), '[object URLSearchParams]');
    const spoof = Object.create(sp);
    assertThrows(() => spoof.size, TypeError, 'spoof.size');
    assertThrows(() => spoof.get('k'), TypeError, 'spoof.get');
    assertThrows(() => new URLSearchParams(spoof), TypeError, 'ctor rejects spoof');
    assertThrows(() => Object.create(sp.entries()).next(), TypeError, 'spoof iterator');
  });

  return wptSummary;
}

// ------------------------------------------------------------------ 5. Headers / Request / Response

function runFetchSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  test('Headers', 'fetch', 'CRUD, case-insensitivity, getSetCookie, sorted iteration, and validation', () => {
    const Headers = g.Headers;
    const h = new Headers([
      ['X-B', '1'],
      ['x-a', '2'],
      ['x-b', '3'],
      ['Set-Cookie', 'a=1'],
      ['set-cookie', 'b=2'],
    ]);
    assertEq(h.get('x-b'), '1, 3');
    assertEq(h.get('X-A'), '2');
    assertDeepEq(h.getSetCookie(), ['a=1', 'b=2']);
    assertDeepEq(Array.from(h.keys()), ['set-cookie', 'set-cookie', 'x-a', 'x-b']);
    h.set('x-b', 'only');
    assertEq(h.get('x-b'), 'only');
    h.delete('x-a');
    assertEq(h.has('x-a'), false);
    assertThrows(() => h.set('bad header', '1'), TypeError, 'invalid header name');
    assertThrows(() => h.set('x-ok', 'bad\r\nval'), TypeError, 'invalid header value');
  });

  testAsync('Request', 'fetch', 'constructor, validation, clone, and body consumption', async () => {
    const { Request, FormData } = g;
    assertThrows(() => new Request(), TypeError, 'missing url');
    assertThrows(() => new Request('https://user:pass@example.com/'), TypeError, 'credentials in URL');
    const invalidGetInit = { method: 'GET', body: 'hi' };
    assertThrows(() => new Request('https://example.com/', invalidGetInit), TypeError, 'GET with body');

    const req = new Request('https://example.com/api', {
      method: 'post',
      headers: { 'x-test': '1' },
      body: JSON.stringify({ hello: 'world' }),
    });
    assertEq(req.method, 'POST');
    assertEq(req.headers.get('x-test'), '1');
    const cloned = req.clone();
    assertDeepEq(await req.json(), { hello: 'world' });
    assertEq(req.bodyUsed, true);
    assertEq(await cloned.text(), '{"hello":"world"}');

    const fd = new FormData();
    fd.append('k', 'v');
    const fdReq = new Request('https://example.com/upload', { method: 'POST', body: fd });
    const parsedFd = await fdReq.formData();
    assertEq(parsedFd.get('k'), 'v');
  });

  // Documented XFAIL gap for Request
  test('Request', 'fetch', 'Request.prototype.body returns ReadableStream for constructed non-null body', () => {
    const req = new g.Request('https://example.com/', { method: 'POST', body: 'hi' });
    const body = req.body;
    assert(body && typeof body.getReader === 'function', 'Request.body must be a ReadableStream');
  });

  testAsync('Response', 'fetch', 'constructor, static helpers, clone, and body consumption', async () => {
    const { Response, FormData } = g;
    assertThrows(() => new Response('x', { status: 204 }), TypeError, '204 null body');
    assertThrows(() => new Response('', { status: 199 }), RangeError, 'status out of range');

    const rJson = Response.json({ n: 7 }, { status: 201 });
    assertEq(rJson.status, 201);
    assertEq(rJson.ok, true);
    assert(rJson.headers.get('content-type').includes('application/json'));
    const rClone = rJson.clone();
    assertDeepEq(await rJson.json(), { n: 7 });
    assertEq(rJson.bodyUsed, true);
    assertEq(await rClone.text(), '{"n":7}');

    const rRedir = Response.redirect('https://example.com/next', 301);
    assertEq(rRedir.status, 301);
    assertEq(rRedir.headers.get('location'), 'https://example.com/next');

    const rErr = Response.error();
    assertEq(rErr.type, 'error');
    assertEq(rErr.status, 0);

    const fd = new FormData();
    fd.append('field', 'value');
    const rFd = new Response(fd);
    const parsed = await rFd.formData();
    assertEq(parsed.get('field'), 'value');
  });

  // Documented XFAIL gap for Response
  test('Response', 'fetch', 'Response.prototype.body returns ReadableStream for constructed non-null body', () => {
    const res = new g.Response('hi');
    const body = res.body;
    assert(body && typeof body.getReader === 'function', 'Response.body must be a ReadableStream');
  });
}

// ------------------------------------------------------------------ 6. Blob / File / FormData / FileReader

function runFilesSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  testAsync('Blob', 'files', 'constructor, slice, text, arrayBuffer, bytes, and type normalization', async () => {
    const Blob = g.Blob;
    const b = new Blob(['Hello, ', new Uint8Array([119, 111, 114, 108, 100])], { type: 'Text/Plain' });
    assertEq(b.size, 12);
    assertEq(b.type, 'text/plain');
    assertEq(await b.text(), 'Hello, world');
    const bytes = await b.bytes();
    assertEq(bytes.length, 12);
    const sliced = b.slice(0, 5, 'TEXT/HTML');
    assertEq(await sliced.text(), 'Hello');
    assertEq(sliced.type, 'text/html');
    const ab = await sliced.arrayBuffer();
    assertEq(ab.byteLength, 5);
    assertThrows(() => Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get.call({}), TypeError);
  });

  // Documented XFAIL gap for Blob
  test('Blob', 'files', 'Blob.prototype.stream returns ReadableStream', () => {
    const s = new g.Blob(['abc']).stream();
    assert(s && typeof s.getReader === 'function', 'Blob.stream() must return ReadableStream');
  });

  testAsync('File', 'files', 'subclass of Blob, metadata, and body reads', async () => {
    const { Blob, File } = g;
    assertThrows(() => new File(['a']), TypeError, 'requires 2 args');
    const f = new File(['data'], 'hello.txt', { type: 'text/plain', lastModified: 1700000000000 });
    assert(f instanceof File);
    assert(f instanceof Blob);
    assertEq(f.name, 'hello.txt');
    assertEq(f.lastModified, 1700000000000);
    assertEq(f.webkitRelativePath, '');
    assertEq(await f.text(), 'data');
  });

  // Documented XFAIL gap for File
  test('File', 'files', 'File.prototype.stream returns ReadableStream', () => {
    const s = new g.File(['abc'], 'a.txt').stream();
    assert(s && typeof s.getReader === 'function', 'File.stream() must return ReadableStream');
  });

  test('FormData', 'files', 'append, set, get, getAll, has, delete, File wrapping, and iterators', () => {
    const { FormData, Blob, File } = g;
    const fd = new FormData();
    fd.append('a', '1');
    fd.append('a', '2');
    fd.append('file', new Blob(['xyz'], { type: 'text/plain' }), 'doc.txt');
    assertEq(fd.get('a'), '1');
    assertDeepEq(fd.getAll('a'), ['1', '2']);
    assert(fd.get('file') instanceof File);
    assertEq(fd.get('file').name, 'doc.txt');
    fd.set('a', 'only');
    assertDeepEq(fd.getAll('a'), ['only']);
    assertEq(fd.has('a'), true);
    fd.delete('a');
    assertEq(fd.has('a'), false);
    assertDeepEq(Array.from(fd.keys()), ['file']);
  });

  testAsync(
    'FileReader',
    'files',
    'constants, readAsText, readAsDataURL, readAsArrayBuffer, and readAsBinaryString',
    async () => {
      const { FileReader, Blob, EventTarget } = g;
      assertEq(FileReader.EMPTY, 0);
      assertEq(FileReader.LOADING, 1);
      assertEq(FileReader.DONE, 2);

      const read = (method, blob) =>
        new Promise((resolve, reject) => {
          const fr = new FileReader();
          assert(fr instanceof EventTarget, 'FileReader extends EventTarget');
          fr.addEventListener('load', () => resolve(fr.result));
          fr.addEventListener('error', () => reject(fr.error || new Error(method + ' error')));
          fr[method](blob);
        });

      const b = new Blob(['Hi!'], { type: 'text/plain' });
      assertEq(await read('readAsText', b), 'Hi!');
      assertEq(await read('readAsDataURL', b), 'data:text/plain;base64,SGkh');
      assertEq(await read('readAsBinaryString', b), 'Hi!');
      const ab = await read('readAsArrayBuffer', b);
      assert(ab instanceof ArrayBuffer && ab.byteLength === 3, 'ArrayBuffer length 3');
    },
  );

  // Documented XFAIL: Hermes `for (const name of HANDLER_EVENTS)` closure bug in file-reader.js:154
  testAsync(
    'FileReader',
    'files',
    'onload and onerror IDL handler attributes bind to their own event types',
    async () => {
      const { FileReader, Blob } = g;
      const b = new Blob(['Hi!'], { type: 'text/plain' });
      const result = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = (e) => {
          if (e.type !== 'load') reject(new Error('expected load event, got ' + e.type));
          else resolve(fr.result);
        };
        fr.onerror = (e) => reject(new Error('onerror fired unexpectedly for event ' + e.type));
        fr.readAsText(b);
      });
      assertEq(result, 'Hi!');
    },
  );
}

// ------------------------------------------------------------------ 7. crypto

function runCryptoSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('crypto', 'crypto', 'getRandomValues validation, subarray isolation, and randomUUID', () => {
    const { crypto, DOMException } = g;
    assert(crypto && typeof crypto.getRandomValues === 'function', 'crypto.getRandomValues');
    assert(typeof crypto.randomUUID === 'function', 'crypto.randomUUID');

    const buf = new Uint8Array(16);
    const ret = crypto.getRandomValues(buf);
    assertEq(ret, buf, 'returns same view');

    // Subarray leaves surrounding bytes untouched
    const outer = new Uint8Array(12);
    const sub = outer.subarray(4, 8);
    crypto.getRandomValues(sub);
    assertEq(outer[0], 0);
    assertEq(outer[3], 0);
    assertEq(outer[8], 0);
    assertEq(outer[11], 0);

    // Validation errors
    assertThrows(() => crypto.getRandomValues({}), TypeError, 'non-view');
    const tmErr = assertThrows(() => crypto.getRandomValues(new Float32Array(4)), DOMException, 'Float32Array');
    assertEq(tmErr.name, 'TypeMismatchError');
    const dvErr = assertThrows(
      () => crypto.getRandomValues(new DataView(new ArrayBuffer(8))),
      DOMException,
      'DataView',
    );
    assertEq(dvErr.name, 'TypeMismatchError');
    const qErr = assertThrows(() => crypto.getRandomValues(new Uint8Array(65537)), DOMException, 'quota');
    assertEq(qErr.name, 'QuotaExceededError');

    // Detached receiver
    const fn = crypto.getRandomValues;
    assertThrows(() => fn.call({}, new Uint8Array(4)), TypeError, 'illegal invocation');

    // randomUUID RFC 4122 v4
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const u1 = crypto.randomUUID();
    const u2 = crypto.randomUUID();
    assert(uuidRe.test(u1), 'uuid1 format: ' + u1);
    assert(uuidRe.test(u2), 'uuid2 format: ' + u2);
    assert(u1 !== u2, 'uuids are distinct');
  });

  // Documented XFAIL gap for crypto
  test('crypto', 'crypto', 'crypto.subtle exposes SubtleCrypto', () => {
    assert(g.crypto && g.crypto.subtle && typeof g.crypto.subtle.digest === 'function', 'crypto.subtle missing');
  });
}

// ------------------------------------------------------------------ 8. WebSocket

function runWebSocketSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('WebSocket', 'websocket', 'constants, EventTarget inheritance, URL & protocol validation, brand checks', () => {
    const { WebSocket, EventTarget, DOMException } = g;
    assertEq(WebSocket.CONNECTING, 0);
    assertEq(WebSocket.OPEN, 1);
    assertEq(WebSocket.CLOSING, 2);
    assertEq(WebSocket.CLOSED, 3);
    assert(WebSocket.prototype instanceof EventTarget, 'WebSocket extends EventTarget');

    const badScheme = assertThrows(() => new WebSocket('ftp://example.com'), DOMException, 'bad scheme');
    assertEq(badScheme.name, 'SyntaxError');
    const withFrag = assertThrows(() => new WebSocket('wss://example.com/#frag'), DOMException, 'fragment');
    assertEq(withFrag.name, 'SyntaxError');
    const dupProto = assertThrows(
      () => new WebSocket('wss://example.com', ['chat', 'chat']),
      DOMException,
      'dup proto',
    );
    assertEq(dupProto.name, 'SyntaxError');
    const badProto = assertThrows(() => new WebSocket('wss://example.com', ['bad proto']), DOMException, 'bad proto');
    assertEq(badProto.name, 'SyntaxError');

    assertThrows(() => Object.getOwnPropertyDescriptor(WebSocket.prototype, 'readyState').get.call({}), TypeError);
  });
}

// ------------------------------------------------------------------ 9. structuredClone

function runStructuredCloneSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('structuredClone', 'structured-clone', 'cyclic graphs, builtins, DOMException, Blob, and DataCloneError', () => {
    const { structuredClone, DOMException, Blob } = g;

    // Cyclic & shared references
    const shared = { tag: 'x' };
    const root = { a: shared, b: shared, arr: [1, 2], date: new Date(1700000000000), re: /abc/gi };
    root.self = root;
    const cloned = structuredClone(root);
    assert(cloned !== root);
    assertEq(cloned.self, cloned, 'cyclic ref preserved');
    assertEq(cloned.a, cloned.b, 'shared ref preserved');
    assert(cloned.a !== shared);
    assertEq(cloned.date.getTime(), 1700000000000);
    assertEq(cloned.re.source, 'abc');
    assertEq(cloned.re.flags, 'gi');

    // Map, Set, TypedArray, lone surrogate string
    const map = new Map([['k', new Set([1, 2])]]);
    const mapClone = structuredClone(map);
    assertEq(mapClone.get('k').has(2), true);
    assertEq(structuredClone('a\uD800b'), 'a\uD800b', 'lone surrogate preserved');

    // Error & DOMException with cause
    const err = new DOMException('oops', { name: 'AbortError', cause: 'root' });
    const errClone = structuredClone(err);
    assert(errClone instanceof DOMException);
    assertEq(errClone.name, 'AbortError');
    assertEq(errClone.message, 'oops');
    assertEq(errClone.cause, 'root');

    // Blob clone
    const blob = new Blob(['hi'], { type: 'text/plain' });
    const blobClone = structuredClone(blob);
    assert(blobClone instanceof Blob);
    assertEq(blobClone.size, 2);
    assertEq(blobClone.type, 'text/plain');

    // ArrayBuffer cloning preserves contents in a new buffer
    const ab = new ArrayBuffer(8);
    new Uint8Array(ab)[0] = 99;
    const abClone = structuredClone(ab);
    assert(abClone !== ab, 'new buffer allocated');
    assertEq(abClone.byteLength, 8);
    assertEq(new Uint8Array(abClone)[0], 99);

    // Non-cloneable throws DataCloneError
    const dcErr = assertThrows(() => structuredClone(() => {}), DOMException, 'function throws DataCloneError');
    assertEq(dcErr.name, 'DataCloneError');
  });

  // Documented XFAIL gap on Hermes (no ArrayBuffer.prototype.transfer / detachArrayBuffer)
  test('structuredClone', 'structured-clone', 'ArrayBuffer transfer detaches source buffer', () => {
    const ab = new ArrayBuffer(8);
    new Uint8Array(ab)[0] = 99;
    const abClone = g.structuredClone(ab, { transfer: [ab] });
    assertEq(abClone.byteLength, 8);
    assertEq(new Uint8Array(abClone)[0], 99);
    assertEq(ab.byteLength, 0, 'source detached after transfer');
  });
}

// ------------------------------------------------------------------ 10. Performance (full + partial classes)

function runPerformanceSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  test('PerformanceEntry', 'performance', 'illegal constructor, prototype getters, toJSON, and brand checks', () => {
    const { PerformanceEntry, PerformanceMark } = g;
    assertThrows(() => new PerformanceEntry(), TypeError, 'illegal constructor');
    const mark = new PerformanceMark('pe-test', { startTime: 12.5 });
    assert(mark instanceof PerformanceEntry, 'mark instanceof PerformanceEntry');
    assertEq(mark.name, 'pe-test');
    assertEq(mark.entryType, 'mark');
    assertEq(mark.startTime, 12.5);
    assertEq(mark.duration, 0);
    assertDeepEq(PerformanceEntry.prototype.toJSON.call(mark), {
      name: 'pe-test',
      entryType: 'mark',
      startTime: 12.5,
      duration: 0,
    });
    assertThrows(() => Object.getOwnPropertyDescriptor(PerformanceEntry.prototype, 'name').get.call({}), TypeError);
    assertThrows(() => PerformanceEntry.prototype.toJSON.call({}), TypeError);
  });

  test(
    'PerformanceMark',
    'performance',
    'constructor, structured-cloned detail, startTime validation, and brand checks',
    () => {
      const { PerformanceMark, PerformanceEntry } = g;
      assertThrows(() => new PerformanceMark(), TypeError, 'missing name');
      assertThrows(() => new PerformanceMark('bad', { startTime: -1 }), TypeError, 'negative startTime');

      const srcDetail = { nested: [1, 2] };
      const mark = new PerformanceMark('pm-1', { startTime: 5, detail: srcDetail });
      srcDetail.nested.push(3);
      assert(mark instanceof PerformanceMark);
      assert(mark instanceof PerformanceEntry);
      assertEq(mark.name, 'pm-1');
      assertEq(mark.entryType, 'mark');
      assertEq(mark.startTime, 5);
      assertEq(mark.duration, 0);
      assertDeepEq(mark.detail, { nested: [1, 2] }, 'detail structured-cloned');
      assertDeepEq(mark.toJSON(), {
        name: 'pm-1',
        entryType: 'mark',
        startTime: 5,
        duration: 0,
        detail: { nested: [1, 2] },
      });
      assertThrows(() => Object.getOwnPropertyDescriptor(PerformanceMark.prototype, 'detail').get.call({}), TypeError);
    },
  );

  test(
    'PerformanceMeasure',
    'performance',
    'illegal constructor, performance.measure creation, detail, and brand checks',
    () => {
      const { PerformanceMeasure, PerformanceEntry, performance } = g;
      assertThrows(() => new PerformanceMeasure(), TypeError, 'illegal constructor');

      performance.clearMarks();
      performance.clearMeasures();
      performance.mark('m-start', { startTime: 10 });
      performance.mark('m-end', { startTime: 35 });
      const src = { ok: true };
      const m = performance.measure('m-span', { start: 'm-start', end: 'm-end', detail: src });
      src.ok = false;

      assert(m instanceof PerformanceMeasure);
      assert(m instanceof PerformanceEntry);
      assertEq(m.name, 'm-span');
      assertEq(m.entryType, 'measure');
      assertEq(m.startTime, 10);
      assertEq(m.duration, 25);
      assertDeepEq(m.detail, { ok: true }, 'measure detail structured-cloned');
      assertDeepEq(m.toJSON(), {
        name: 'm-span',
        entryType: 'measure',
        startTime: 10,
        duration: 25,
        detail: { ok: true },
      });
      assertThrows(
        () => Object.getOwnPropertyDescriptor(PerformanceMeasure.prototype, 'detail').get.call({}),
        TypeError,
      );
    },
  );

  test('Performance', 'performance', 'class inheritance, timeOrigin, monotonic now, and timeline queries', () => {
    const { Performance, EventTarget, performance } = g;
    assert(performance instanceof Performance);
    assert(performance instanceof EventTarget);
    const t1 = performance.now();
    const t2 = performance.now();
    assert(typeof t1 === 'number' && Number.isFinite(t1) && t1 >= 0);
    assert(t2 >= t1, 'monotonic now()');
    assert(typeof performance.timeOrigin === 'number' && performance.timeOrigin > 0);
    assertEq(performance.toJSON().timeOrigin, performance.timeOrigin);
  });

  test('performance', 'performance', 'mark, measure, getEntries*, clearMarks, clearMeasures', () => {
    const { performance } = g;
    performance.clearMarks();
    performance.clearMeasures();
    performance.mark('p-a', { startTime: 2 });
    performance.mark('p-b', { startTime: 8 });
    performance.measure('p-ab', 'p-a', 'p-b');
    assertEq(performance.getEntriesByType('mark').length, 2);
    assertEq(performance.getEntriesByType('measure').length, 1);
    assertEq(performance.getEntriesByName('p-ab', 'measure').length, 1);
    performance.clearMarks('p-a');
    assertEq(performance.getEntriesByName('p-a', 'mark').length, 0);
    performance.clearMeasures('p-ab');
    assertEq(performance.getEntriesByType('measure').length, 0);
  });

  testAsync(
    'PerformanceObserverEntryList',
    'performance',
    'illegal constructor, observer delivery, getEntries/ByName/ByType, and brand checks',
    () => {
      const { PerformanceObserver, PerformanceObserverEntryList, performance } = g;
      assertThrows(() => new PerformanceObserverEntryList(), TypeError, 'illegal constructor');

      return new Promise((resolve, reject) => {
        const obs = new PerformanceObserver((list) => {
          try {
            assert(list instanceof PerformanceObserverEntryList, 'list instanceof PerformanceObserverEntryList');
            const all = list.getEntries();
            assert(all.length >= 1, 'received mark entry');
            const byType = list.getEntriesByType('mark');
            assert(
              byType.some((e) => e.name === 'obs-entry-list-mark'),
              'byType contains mark',
            );
            const byName = list.getEntriesByName('obs-entry-list-mark', 'mark');
            assertEq(byName.length, 1, 'byName matches mark');
            assertThrows(() => PerformanceObserverEntryList.prototype.getEntries.call({}), TypeError);
            obs.disconnect();
            resolve();
          } catch (err) {
            obs.disconnect();
            reject(err);
          }
        });
        obs.observe({ entryTypes: ['mark'] });
        performance.mark('obs-entry-list-mark');
      });
    },
  );

  test('PerformanceObserver', 'performance', 'supportedEntryTypes, takeRecords, and disconnect', () => {
    const { PerformanceObserver, performance } = g;
    assert(Array.isArray(PerformanceObserver.supportedEntryTypes));
    assert(PerformanceObserver.supportedEntryTypes.includes('mark'));
    assert(PerformanceObserver.supportedEntryTypes.includes('measure'));

    const obs = new PerformanceObserver(() => {});
    obs.observe({ entryTypes: ['mark'] });
    performance.mark('po-sync-mark');
    const taken = obs.takeRecords();
    assert(
      taken.some((e) => e.name === 'po-sync-mark'),
      'takeRecords returns queued mark',
    );
    assertEq(obs.takeRecords().length, 0, 'takeRecords drains queue');
    obs.disconnect();
  });
}

// ------------------------------------------------------------------ 11. console

function runConsoleSuite(r) {
  const g = globalThis;
  const { test } = r;

  test('console', 'console', 'all 18 WHATWG console methods exist and execute safely', () => {
    const c = g.console;
    const methods = [
      'assert',
      'clear',
      'count',
      'countReset',
      'debug',
      'dir',
      'error',
      'group',
      'groupCollapsed',
      'groupEnd',
      'info',
      'log',
      'table',
      'time',
      'timeEnd',
      'timeLog',
      'trace',
      'warn',
    ];
    for (let i = 0; i < methods.length; i++) {
      assertEq(typeof c[methods[i]], 'function', 'console.' + methods[i]);
    }
    c.assert(true, 'should not log');
    c.count('conformance-counter');
    c.countReset('conformance-counter');
    c.time('conformance-timer');
    c.timeEnd('conformance-timer');
  });

  // Documented XFAIL gap for console
  test('console', 'console', 'console.dirxml is a function', () => {
    assertEq(typeof g.console.dirxml, 'function', 'console.dirxml');
  });
}

// ------------------------------------------------------------------ 12. requestIdleCallback / cancelIdleCallback

function runIdleCallbackSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  test('requestIdleCallback', 'idle', 'argument validation rejects non-callable callbacks', () => {
    assertThrows(() => g.requestIdleCallback(), TypeError, 'missing callback');
    assertThrows(() => g.requestIdleCallback(123), TypeError, 'non-function callback');
  });

  testAsync('requestIdleCallback', 'idle', 'invokes callback with WeakMap-branded IdleDeadline', () => {
    return new Promise((resolve, reject) => {
      g.requestIdleCallback((deadline) => {
        try {
          assertEq(typeof deadline.didTimeout, 'boolean');
          const rem = deadline.timeRemaining();
          assert(typeof rem === 'number' && rem >= 0 && rem <= 50, 'timeRemaining in [0, 50]: ' + rem);
          assertThrows(() => Object.create(deadline).didTimeout, TypeError, 'spoof IdleDeadline');
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });
  });

  testAsync('cancelIdleCallback', 'idle', 'cancels pending idle callback handle before execution', () => {
    return new Promise((resolve, reject) => {
      let ran = false;
      const id = g.requestIdleCallback(() => {
        ran = true;
      });
      g.cancelIdleCallback(id);
      g.setTimeout(() => {
        if (ran) reject(new Error('cancelled idle callback still ran'));
        else resolve();
      }, 30);
    });
  });
}

// ------------------------------------------------------------------ 13. visualViewport

function runVisualViewportSuite(r) {
  const g = globalThis;
  const { test } = r;

  test(
    'visualViewport',
    'visual-viewport',
    'properties, EventTarget inheritance, event validation, and brand checks',
    () => {
      const vv = g.visualViewport;
      assert(vv && typeof vv === 'object', 'globalThis.visualViewport exists');
      assert(vv instanceof g.EventTarget, 'visualViewport extends EventTarget');
      for (const k of ['width', 'height', 'offsetLeft', 'offsetTop', 'pageLeft', 'pageTop', 'scale']) {
        assert(typeof vv[k] === 'number' && Number.isFinite(vv[k]), 'finite number: ' + k);
      }
      assert(vv.scale > 0, 'scale > 0');

      const noop = () => {};
      vv.addEventListener('resize', noop);
      vv.removeEventListener('resize', noop);
      vv.addEventListener('scroll', noop);
      vv.removeEventListener('scroll', noop);
      assertThrows(() => vv.addEventListener('click', noop), TypeError, 'unsupported event type rejected');
      assertThrows(() => Object.create(vv).width, TypeError, 'WeakMap brand check');
    },
  );
}

// ------------------------------------------------------------------ 14. Timers & Microtasks + Float16Array

function runTimersAndEngineSuite(r) {
  const g = globalThis;
  const { test, testAsync } = r;

  testAsync('setTimeout', 'timers', 'fires callback with forwarded args after delay', () => {
    return new Promise((resolve, reject) => {
      const id = g.setTimeout(
        (a, b) => {
          try {
            assert(typeof id === 'number' && id > 0, 'positive timer id');
            assertEq(a, 'hello');
            assertEq(b, 42);
            resolve();
          } catch (err) {
            reject(err);
          }
        },
        10,
        'hello',
        42,
      );
    });
  });

  testAsync('clearTimeout', 'timers', 'prevents cancelled timeout from firing', () => {
    return new Promise((resolve, reject) => {
      let fired = false;
      const id = g.setTimeout(() => {
        fired = true;
      }, 10);
      g.clearTimeout(id);
      g.setTimeout(() => {
        if (fired) reject(new Error('cleared timeout still fired'));
        else resolve();
      }, 35);
    });
  });

  testAsync('queueMicrotask', 'timers', 'validates callback and runs before setTimeout(..., 0)', () => {
    assertThrows(() => g.queueMicrotask(123), TypeError, 'non-function throws TypeError');
    return new Promise((resolve, reject) => {
      const order = [];
      g.setTimeout(() => {
        order.push('timeout');
        try {
          assertDeepEq(order, ['microtask', 'timeout']);
          resolve();
        } catch (err) {
          reject(err);
        }
      }, 5);
      g.queueMicrotask(() => {
        order.push('microtask');
      });
    });
  });

  test('Float16Array', 'es2025', 'ES2025 Float16Array rounding, BYTES_PER_ELEMENT, and ArrayBuffer.isView', () => {
    const Float16Array = g.Float16Array;
    assert(typeof Float16Array === 'function', 'globalThis.Float16Array exists');
    assertEq(Float16Array.BYTES_PER_ELEMENT, 2);
    const arr = new Float16Array([1.5, 1.337, -0, Infinity, NaN]);
    assert(ArrayBuffer.isView(arr), 'ArrayBuffer.isView');
    assertEq(arr[0], 1.5);
    assertEq(arr[1], 1.3369140625, 'IEEE 754 binary16 rounding');
    assert(Object.is(arr[2], -0), 'preserves -0');
    assertEq(arr[3], Infinity);
    assert(Number.isNaN(arr[4]));
  });
}

// ------------------------------------------------------------------ Entrypoint

export function runConformanceSuites(wpt) {
  const runner = createRunner();

  runDOMExceptionSuite(runner);
  runEventsSuite(runner);
  runAbortSuite(runner);
  const wptSummary = runUrlSuite(runner, wpt);
  runFetchSuite(runner);
  runFilesSuite(runner);
  runCryptoSuite(runner);
  runWebSocketSuite(runner);
  runStructuredCloneSuite(runner);
  runPerformanceSuite(runner);
  runConsoleSuite(runner);
  runIdleCallbackSuite(runner);
  runVisualViewportSuite(runner);
  runTimersAndEngineSuite(runner);

  Promise.all(runner.asyncTasks).then(() => {
    const payload = {
      format: 1,
      hermesVersion:
        typeof globalThis.HermesInternal !== 'undefined' && globalThis.HermesInternal.getRuntimeProperties
          ? globalThis.HermesInternal.getRuntimeProperties()
          : null,
      wptSummary,
      results: runner.results,
    };
    globalThis.console.log(CONFORMANCE_RESULT_BEGIN + JSON.stringify(payload) + CONFORMANCE_RESULT_END);
  });
}

// Bare JSI (`bake_jsi.cpp` + `url_ffi.rs` + `bake_clone.cpp`) parity runner executed WITHOUT
// `packages/core/src/host-runtime.js` overwriting `URL`, `URLSearchParams`, or `structuredClone`.
export function runBareJsiParitySuites(wpt) {
  const runner = createRunner();

  const wptSummary = runUrlSuite(runner, wpt, { includeCreateObjectUrlXfail: false });
  runBareStructuredCloneSuite(runner);

  Promise.all(runner.asyncTasks).then(() => {
    const payload = {
      format: 1,
      hermesVersion:
        typeof globalThis.HermesInternal !== 'undefined' && globalThis.HermesInternal.getRuntimeProperties
          ? globalThis.HermesInternal.getRuntimeProperties()
          : null,
      wptSummary,
      results: runner.results,
    };
    globalThis.console.log(CONFORMANCE_RESULT_BEGIN + JSON.stringify(payload) + CONFORMANCE_RESULT_END);
  });
}
