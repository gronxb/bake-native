import { describe, expect, it, vi } from 'vitest';
import { DOM_CODES, DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import {
  BakeCustomEvent,
  BakeEvent,
  BakeEventTarget,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  installWebEvents,
  setEventHandler,
} from './web-events.js';
import { BakeAbortController, installWebAbort } from './web-abort.js';

function createSandbox() {
  const g: Record<string, any> = {};
  installDOMException(g, { force: true });
  installWebEvents(g, { force: true });
  installWebAbort(g, { force: true });
  return g as {
    DOMException: typeof DOMExceptionPolyfill;
    Event: typeof BakeEvent;
    CustomEvent: typeof BakeCustomEvent;
    EventTarget: typeof BakeEventTarget;
    AbortController: typeof BakeAbortController;
    AbortSignal: any;
  };
}

describe('DOMExceptionPolyfill (WHATWG WebIDL)', () => {
  it('installs only when missing unless force is true', () => {
    const existing = class CustomDOMException extends Error {};
    const g: Record<string, any> = { DOMException: existing };
    expect(installDOMException(g)).toBe(existing);
    expect(g.DOMException).toBe(existing);

    expect(installDOMException(g, { force: true })).toBe(DOMExceptionPolyfill);
    expect(g.DOMException).toBe(DOMExceptionPolyfill);

    const empty: Record<string, any> = {};
    expect(installDOMException(empty)).toBe(DOMExceptionPolyfill);
    expect(Object.getOwnPropertyDescriptor(empty, 'DOMException')).toEqual({
      value: DOMExceptionPolyfill,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  });

  it('constructs with defaults, undefined, null, and coerced strings', () => {
    const { DOMException } = createSandbox();

    const d0 = new DOMException();
    expect(d0).toBeInstanceOf(DOMException);
    expect(d0).toBeInstanceOf(Error);
    expect(d0.message).toBe('');
    expect(d0.name).toBe('Error');
    expect(d0.code).toBe(0);
    expect(d0.toString()).toBe('Error');
    expect(Object.prototype.toString.call(d0)).toBe('[object DOMException]');

    const dUndef = new DOMException(undefined, undefined);
    expect(dUndef.message).toBe('');
    expect(dUndef.name).toBe('Error');
    expect(dUndef.code).toBe(0);

    const dNull = new DOMException(null as any, null as any);
    expect(dNull.message).toBe('null');
    expect(dNull.name).toBe('null');
    expect(dNull.code).toBe(0);
    expect(dNull.toString()).toBe('null: null');

    const dAbort = new DOMException('aborted', 'AbortError');
    expect(dAbort.message).toBe('aborted');
    expect(dAbort.name).toBe('AbortError');
    expect(dAbort.code).toBe(20);
    expect(dAbort.toString()).toBe('AbortError: aborted');

    expect(() => new DOMException(Symbol('m') as any)).toThrow(TypeError);
    expect(() => new DOMException('ok', Symbol('n') as any)).toThrow(TypeError);
  });

  it('exposes prototype getters for name, message, code with brand checking and WebIDL prototype chain', () => {
    const { DOMException } = createSandbox();
    const err = new DOMException('boom', 'InvalidStateError');

    expect(Object.getPrototypeOf(DOMException)).toBe(Function.prototype);
    expect(Object.getPrototypeOf(DOMException.prototype)).toBe(Error.prototype);
    expect(DOMException.length).toBe(0);
    expect(() => (DOMException as any)()).toThrow(TypeError);
    expect(Object.getOwnPropertySymbols(err)).toEqual([]);

    expect(Object.prototype.hasOwnProperty.call(err, 'name')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(err, 'message')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(err, 'code')).toBe(false);

    const forged = Object.create(err);
    for (const prop of ['name', 'message', 'code'] as const) {
      const desc = Object.getOwnPropertyDescriptor(DOMException.prototype, prop);
      expect(desc).toBeDefined();
      expect(typeof desc!.get).toBe('function');
      expect(desc!.get!.name).toBe(`get ${prop}`);
      expect(desc!.enumerable).toBe(true);
      expect(desc!.configurable).toBe(true);
      expect(() => desc!.get!.call({})).toThrow(TypeError);
      expect(() => desc!.get!.call(new Error('x'))).toThrow(TypeError);
      expect(() => desc!.get!.call(forged)).toThrow(TypeError);
    }
  });

  it('defines all 25 legacy constants on constructor and prototype and follows WHATWG WebIDL Error Names Table codes', () => {
    const { DOMException } = createSandbox();
    // [constantName, constantValue, errorName, expectedCode]
    // Per WHATWG WebIDL Error Names Table, DOMStringSizeError, NoDataAllowedError, and
    // ValidationError have no error-name entries and therefore map to code 0.
    const expected: Array<[string, number, string, number]> = [
      ['INDEX_SIZE_ERR', 1, 'IndexSizeError', 1],
      ['DOMSTRING_SIZE_ERR', 2, 'DOMStringSizeError', 0],
      ['HIERARCHY_REQUEST_ERR', 3, 'HierarchyRequestError', 3],
      ['WRONG_DOCUMENT_ERR', 4, 'WrongDocumentError', 4],
      ['INVALID_CHARACTER_ERR', 5, 'InvalidCharacterError', 5],
      ['NO_DATA_ALLOWED_ERR', 6, 'NoDataAllowedError', 0],
      ['NO_MODIFICATION_ALLOWED_ERR', 7, 'NoModificationAllowedError', 7],
      ['NOT_FOUND_ERR', 8, 'NotFoundError', 8],
      ['NOT_SUPPORTED_ERR', 9, 'NotSupportedError', 9],
      ['INUSE_ATTRIBUTE_ERR', 10, 'InUseAttributeError', 10],
      ['INVALID_STATE_ERR', 11, 'InvalidStateError', 11],
      ['SYNTAX_ERR', 12, 'SyntaxError', 12],
      ['INVALID_MODIFICATION_ERR', 13, 'InvalidModificationError', 13],
      ['NAMESPACE_ERR', 14, 'NamespaceError', 14],
      ['INVALID_ACCESS_ERR', 15, 'InvalidAccessError', 15],
      ['VALIDATION_ERR', 16, 'ValidationError', 0],
      ['TYPE_MISMATCH_ERR', 17, 'TypeMismatchError', 17],
      ['SECURITY_ERR', 18, 'SecurityError', 18],
      ['NETWORK_ERR', 19, 'NetworkError', 19],
      ['ABORT_ERR', 20, 'AbortError', 20],
      ['URL_MISMATCH_ERR', 21, 'URLMismatchError', 21],
      ['QUOTA_EXCEEDED_ERR', 22, 'QuotaExceededError', 22],
      ['TIMEOUT_ERR', 23, 'TimeoutError', 23],
      ['INVALID_NODE_TYPE_ERR', 24, 'InvalidNodeTypeError', 24],
      ['DATA_CLONE_ERR', 25, 'DataCloneError', 25],
    ];

    for (const [constantName, constantValue, errorName, expectedCode] of expected) {
      expect((DOMException as any)[constantName]).toBe(constantValue);
      expect((DOMException.prototype as any)[constantName]).toBe(constantValue);
      expect(DOM_CODES[errorName]).toBe(expectedCode);
      expect(new DOMException('', errorName).code).toBe(expectedCode);

      for (const target of [DOMException, DOMException.prototype]) {
        expect(Object.getOwnPropertyDescriptor(target, constantName)).toEqual({
          value: constantValue,
          writable: false,
          enumerable: true,
          configurable: false,
        });
      }
    }
  });

  it('returns code 0 for unknown and Object.prototype names', () => {
    const { DOMException } = createSandbox();
    for (const name of ['NotAllowedError', 'EncodingError', 'toString', 'constructor', '__proto__', 'valueOf']) {
      expect(new DOMException('msg', name).code).toBe(0);
    }
  });
});

// Ported from Bun's deno/event/event.test.ts + WHATWG DOM conformance
describe('BakeEvent (Deno/WPT conformance)', () => {
  it('eventInitializedWithType', () => {
    const { Event } = createSandbox();
    const event = new Event('click');
    expect(event.isTrusted).toBe(false);
    expect(event.target).toBeNull();
    expect(event.srcElement).toBeNull();
    expect(event.currentTarget).toBeNull();
    expect(event.type).toBe('click');
    expect(event.bubbles).toBe(false);
    expect(event.cancelable).toBe(false);
    expect(event.composed).toBe(false);
    expect(event.eventPhase).toBe(Event.NONE);
    expect(event.returnValue).toBe(true);
    expect(typeof event.timeStamp).toBe('number');
    expect(event.toString()).toBe('[object Event]');
  });

  it('eventInitializedWithTypeAndDict', () => {
    const { Event } = createSandbox();
    const event = new Event('submit', { bubbles: true, cancelable: true, composed: true });
    expect(event.isTrusted).toBe(false);
    expect(event.target).toBeNull();
    expect(event.currentTarget).toBeNull();
    expect(event.type).toBe('submit');
    expect(event.bubbles).toBe(true);
    expect(event.cancelable).toBe(true);
    expect(event.composed).toBe(true);
  });

  it('eventComposedPathSuccess', () => {
    const { Event } = createSandbox();
    const event = new Event('click');
    expect(event.composedPath()).toEqual([]);
  });

  it('eventStopPropagationSuccess', () => {
    const { Event } = createSandbox();
    const event = new Event('click');
    expect(event.cancelBubble).toBe(false);
    event.stopPropagation();
    expect(event.cancelBubble).toBe(true);
    // Setting cancelBubble to false does NOT unset propagation flag per WHATWG spec
    event.cancelBubble = false;
    expect(event.cancelBubble).toBe(true);
  });

  it('eventStopImmediatePropagationSuccess', () => {
    const { Event } = createSandbox();
    const event = new Event('click');
    expect(event.cancelBubble).toBe(false);
    event.stopImmediatePropagation();
    expect(event.cancelBubble).toBe(true);
  });

  it('eventPreventDefaultSuccess', () => {
    const { Event } = createSandbox();
    const event = new Event('click');
    expect(event.defaultPrevented).toBe(false);
    expect(event.returnValue).toBe(true);
    event.preventDefault();
    expect(event.defaultPrevented).toBe(false);
    expect(event.returnValue).toBe(true);

    const cancelableEvent = new Event('click', { bubbles: true, cancelable: true });
    expect(cancelableEvent.defaultPrevented).toBe(false);
    cancelableEvent.preventDefault();
    expect(cancelableEvent.defaultPrevented).toBe(true);
    expect(cancelableEvent.returnValue).toBe(false);
    // Setting returnValue back to true does NOT clear defaultPrevented
    cancelableEvent.returnValue = true;
    expect(cancelableEvent.defaultPrevented).toBe(true);
  });

  it('returnValue setter cancels cancelable events when set to false', () => {
    const { Event } = createSandbox();
    const nonCancelable = new Event('click');
    nonCancelable.returnValue = false;
    expect(nonCancelable.defaultPrevented).toBe(false);

    const cancelable = new Event('click', { cancelable: true });
    cancelable.returnValue = false;
    expect(cancelable.defaultPrevented).toBe(true);
    expect(cancelable.returnValue).toBe(false);
  });

  it('eventInitializedWithNonStringType', () => {
    const { Event } = createSandbox();
    const event = new Event(undefined as any);
    expect(event.isTrusted).toBe(false);
    expect(event.target).toBeNull();
    expect(event.currentTarget).toBeNull();
    expect(event.type).toBe('undefined');
    expect(event.bubbles).toBe(false);
    expect(event.cancelable).toBe(false);

    expect(new Event(null as any).type).toBe('null');
    expect(new Event(123 as any).type).toBe('123');
    expect(new Event('').type).toBe('');
  });

  it('eventIsTrusted is own non-configurable getter shared across instances', () => {
    const { Event } = createSandbox();
    const desc1 = Object.getOwnPropertyDescriptor(new Event('x'), 'isTrusted');
    expect(desc1).toBeDefined();
    expect(typeof desc1!.get).toBe('function');
    expect(desc1!.configurable).toBe(false);
    expect(desc1!.enumerable).toBe(true);

    const desc2 = Object.getOwnPropertyDescriptor(new Event('x'), 'isTrusted');
    expect(desc2).toBeDefined();
    expect(typeof desc2!.get).toBe('function');
    expect(desc1!.get).toBe(desc2!.get);

    expect(() => desc1!.get!.call({})).toThrow(TypeError);
  });

  it('validates constructor arguments and phase constants', () => {
    const { Event } = createSandbox();
    expect(() => new (Event as any)()).toThrow(TypeError);
    expect(() => new Event(Symbol('x') as any)).toThrow(TypeError);
    expect(() => new Event('x', 42 as any)).toThrow(TypeError);
    expect(() => new Event('x', 'bad' as any)).toThrow(TypeError);
    expect(() => new Event('x', null as any)).not.toThrow();

    const phases: Array<[string, number]> = [
      ['NONE', 0],
      ['CAPTURING_PHASE', 1],
      ['AT_TARGET', 2],
      ['BUBBLING_PHASE', 3],
    ];
    for (const [name, value] of phases) {
      expect((Event as any)[name]).toBe(value);
      expect((Event.prototype as any)[name]).toBe(value);
      expect(Object.getOwnPropertyDescriptor(Event, name)).toEqual({
        value,
        writable: false,
        enumerable: true,
        configurable: false,
      });
    }
  });

  it('initEvent resets flags and is a no-op during dispatch', () => {
    const { Event, EventTarget } = createSandbox();
    const ev = new Event('first', { bubbles: false, cancelable: true });
    ev.preventDefault();
    ev.stopPropagation();
    expect(ev.defaultPrevented).toBe(true);
    expect(ev.cancelBubble).toBe(true);

    ev.initEvent('second', true, false);
    expect(ev.type).toBe('second');
    expect(ev.bubbles).toBe(true);
    expect(ev.cancelable).toBe(false);
    expect(ev.defaultPrevented).toBe(false);
    expect(ev.cancelBubble).toBe(false);
    expect(ev.target).toBeNull();

    expect(() => (ev as any).initEvent()).toThrow(TypeError);

    const target = new EventTarget();
    target.addEventListener('second', (e) => {
      e.initEvent('mutated', false, true);
    });
    target.dispatchEvent(ev);
    expect(ev.type).toBe('second');
    expect(ev.bubbles).toBe(true);
  });
});

// Ported from Bun's deno/event/custom-event.test.ts + WHATWG DOM conformance
describe('BakeCustomEvent (Deno/WPT conformance)', () => {
  it('customEventInitializedWithDetail', () => {
    const { CustomEvent, Event } = createSandbox();
    const detail = { message: 'hello' };
    const event = new CustomEvent('touchstart', {
      bubbles: true,
      cancelable: true,
      detail,
    });
    expect(event).toBeInstanceOf(CustomEvent);
    expect(event).toBeInstanceOf(Event);
    expect(event.bubbles).toBe(true);
    expect(event.cancelable).toBe(true);
    expect(event.currentTarget).toBeNull();
    expect(event.detail).toBe(detail);
    expect(event.isTrusted).toBe(false);
    expect(event.target).toBeNull();
    expect(event.type).toBe('touchstart');
  });

  it('toStringShouldBeWebCompatibility', () => {
    const { CustomEvent } = createSandbox();
    const event = new CustomEvent('touchstart', {});
    expect(event.toString()).toBe('[object CustomEvent]');
  });

  it('defaults detail to null and preserves falsy detail values', () => {
    const { CustomEvent } = createSandbox();
    expect(() => new (CustomEvent as any)()).toThrow(TypeError);
    expect(new CustomEvent('a').detail).toBeNull();
    expect(new CustomEvent('a', {}).detail).toBeNull();
    expect(new CustomEvent('a', { detail: undefined }).detail).toBeNull();
    expect(new CustomEvent('a', { detail: null }).detail).toBeNull();
    expect(new CustomEvent('a', { detail: 0 }).detail).toBe(0);
    expect(new CustomEvent('a', { detail: false }).detail).toBe(false);
    expect(new CustomEvent('a', { detail: '' }).detail).toBe('');
  });

  it('initCustomEvent updates type, flags, and detail (no-op during dispatch)', () => {
    const { CustomEvent, EventTarget } = createSandbox();
    const ev = new CustomEvent('a', { detail: 1 });
    ev.initCustomEvent('b', true, true, { ok: true });
    expect(ev.type).toBe('b');
    expect(ev.bubbles).toBe(true);
    expect(ev.cancelable).toBe(true);
    expect(ev.detail).toEqual({ ok: true });

    const target = new EventTarget();
    target.addEventListener('b', () => {
      ev.initCustomEvent('c', false, false, 'ignored');
    });
    target.dispatchEvent(ev);
    expect(ev.type).toBe('b');
    expect(ev.detail).toEqual({ ok: true });
  });
});

// Ported from Bun's deno/event/event-target.test.ts + WHATWG DOM conformance
describe('BakeEventTarget (Deno/WPT conformance)', () => {
  it('addEventListenerTest (null listener is a no-op)', () => {
    const { EventTarget } = createSandbox();
    const target = new EventTarget();
    expect(target.addEventListener('x', null, false)).toBeUndefined();
    expect(target.addEventListener('x', null, true)).toBeUndefined();
    expect(target.addEventListener('x', null)).toBeUndefined();
    expect(target.addEventListener('x', undefined)).toBeUndefined();
  });

  it('constructedEventTargetCanBeUsedAsExpected', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    const event = new Event('foo', { bubbles: true, cancelable: false });
    let callCount = 0;
    const listener = (e: BakeEvent) => {
      expect(e).toBe(event);
      ++callCount;
    };
    target.addEventListener('foo', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(1);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
    target.removeEventListener('foo', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
  });

  it('anEventTargetCanBeSubclassed', () => {
    const { Event, EventTarget } = createSandbox();
    class NicerEventTarget extends EventTarget {
      on(type: string, callback: any, options?: any) {
        this.addEventListener(type, callback, options);
      }
      off(type: string, callback: any, options?: any) {
        this.removeEventListener(type, callback, options);
      }
    }
    const target = new NicerEventTarget();
    const ev = new Event('foo', { bubbles: true, cancelable: false });
    let callCount = 0;
    const listener = () => {
      ++callCount;
    };
    target.on('foo', listener);
    expect(callCount).toBe(0);
    target.dispatchEvent(ev);
    expect(callCount).toBe(1);
    target.off('foo', listener);
    target.dispatchEvent(ev);
    expect(callCount).toBe(1);
  });

  it('removingNullEventListenerShouldSucceed', () => {
    const { EventTarget } = createSandbox();
    const target = new EventTarget();
    expect(target.removeEventListener('x', null, false)).toBeUndefined();
    expect(target.removeEventListener('x', null, true)).toBeUndefined();
    expect(target.removeEventListener('x', null)).toBeUndefined();
  });

  it('constructedEventTargetUseObjectPrototype ("toString" and "hasOwnProperty" event types)', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    const event = new Event('toString', { bubbles: true, cancelable: false });
    let callCount = 0;
    const listener = (e: BakeEvent) => {
      expect(e).toBe(event);
      ++callCount;
    };
    target.addEventListener('toString', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(1);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
    target.removeEventListener('toString', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);

    const hasOwnEv = new Event('hasOwnProperty', { bubbles: true, cancelable: false });
    expect(() => {
      target.addEventListener('hasOwnProperty', () => {});
      target.dispatchEvent(hasOwnEv);
    }).not.toThrow();
  });

  it('toStringShouldBeWebCompatible', () => {
    const { EventTarget } = createSandbox();
    const target = new EventTarget();
    expect(target.toString()).toBe('[object EventTarget]');
  });

  it('eventTargetShouldAcceptEventListenerObject (and bind `this` to object)', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    const event = new Event('foo', { bubbles: true, cancelable: false });
    let callCount = 0;
    let thisSeen: any = null;
    const listener = {
      handleEvent(e: BakeEvent) {
        thisSeen = this;
        expect(e).toBe(event);
        ++callCount;
      },
    };
    target.addEventListener('foo', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(1);
    expect(thisSeen).toBe(listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
    target.removeEventListener('foo', listener);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
  });

  it('eventTargetShouldAcceptAsyncFunction and async handleEvent', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    const event = new Event('foo', { bubbles: true, cancelable: false });
    let callCount = 0;
    const asyncFn = async (e: BakeEvent) => {
      expect(e).toBe(event);
      ++callCount;
    };
    const asyncObj = {
      async handleEvent(e: BakeEvent) {
        expect(e).toBe(event);
        ++callCount;
      },
    };
    target.addEventListener('foo', asyncFn);
    target.addEventListener('foo', asyncObj);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
    target.removeEventListener('foo', asyncFn);
    target.removeEventListener('foo', asyncObj);
    target.dispatchEvent(event);
    expect(callCount).toBe(2);
  });

  it('eventTargetDispatchShouldSetTargetNoListener and InListener', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    const event1 = new Event('foo');
    expect(event1.target).toBeNull();
    target.dispatchEvent(event1);
    expect(event1.target).toBe(target);
    expect(event1.srcElement).toBe(target);
    expect(event1.currentTarget).toBeNull();
    expect(event1.eventPhase).toBe(Event.NONE);

    const event2 = new Event('foo');
    let called = false;
    target.addEventListener('foo', function (this: any, e: BakeEvent) {
      expect(this).toBe(target);
      expect(e.target).toBe(target);
      expect(e.currentTarget).toBe(target);
      expect(e.eventPhase).toBe(Event.AT_TARGET);
      expect(e.composedPath()).toEqual([target]);
      called = true;
    });
    target.dispatchEvent(event2);
    expect(called).toBe(true);
    expect(event2.currentTarget).toBeNull();
    expect(event2.eventPhase).toBe(Event.NONE);
    expect(event2.composedPath()).toEqual([]);
  });

  it('eventTargetAddEventListenerAbort removes listener via AbortSignal', () => {
    const { Event, EventTarget, AbortController } = createSandbox();
    const target = new EventTarget();
    const controller = new AbortController();
    const calls: string[] = [];

    target.addEventListener('test', () => calls.push('active'), { signal: controller.signal });
    target.dispatchEvent(new Event('test'));
    expect(calls).toEqual(['active']);

    controller.abort();
    target.dispatchEvent(new Event('test'));
    expect(calls).toEqual(['active']);

    // Adding with an already-aborted signal is a no-op
    target.addEventListener('test', () => calls.push('already-aborted'), { signal: controller.signal });
    target.dispatchEvent(new Event('test'));
    expect(calls).toEqual(['active']);
  });

  it('eventTargetBrandChecking and argument validation', () => {
    const { Event, EventTarget } = createSandbox();
    const self = {};
    expect(() => EventTarget.prototype.addEventListener.call(self, 'test', null)).toThrow(TypeError);
    expect(() => EventTarget.prototype.removeEventListener.call(self, 'test', null)).toThrow(TypeError);
    expect(() => EventTarget.prototype.dispatchEvent.call(self, new Event('test'))).toThrow(TypeError);

    const target = new EventTarget();
    expect(() => (target as any).addEventListener('test')).toThrow(TypeError);
    expect(() => (target as any).removeEventListener('test')).toThrow(TypeError);
    expect(() => (target as any).dispatchEvent()).toThrow(TypeError);
    expect(() => target.dispatchEvent({} as any)).toThrow(TypeError);
    expect(() => target.dispatchEvent(null as any)).toThrow(TypeError);
    expect(() => target.addEventListener('test', 'not-a-fn' as any)).toThrow(TypeError);
    expect(() => target.addEventListener('test', 123 as any)).toThrow(TypeError);
    expect(() => target.addEventListener('test', () => {}, { signal: {} as any })).toThrow(TypeError);
    expect(() => target.addEventListener('test', () => {}, { signal: null as any })).toThrow(TypeError);
  });

  it('deduplicates by (type, callback, capture) and matches capture on remove', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();
    let count = 0;
    const fn = () => {
      count++;
    };

    target.addEventListener('x', fn);
    target.addEventListener('x', fn, false);
    target.addEventListener('x', fn, { capture: false, once: true });
    target.addEventListener('x', fn, true);
    target.addEventListener('x', fn, { capture: true });

    target.dispatchEvent(new Event('x'));
    expect(count).toBe(2);

    // Removing capture: false leaves capture: true intact
    target.removeEventListener('x', fn, false);
    target.dispatchEvent(new Event('x'));
    expect(count).toBe(3);

    target.removeEventListener('x', fn, { capture: true });
    target.dispatchEvent(new Event('x'));
    expect(count).toBe(3);
  });

  it('supports once, passive, stopPropagation vs stopImmediatePropagation, and mid-dispatch mutations', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();

    // once: removed BEFORE invocation so re-adding inside works
    const order: string[] = [];
    const onceFn = () => {
      order.push('once');
    };
    target.addEventListener('a', onceFn, { once: true });
    target.dispatchEvent(new Event('a'));
    target.dispatchEvent(new Event('a'));
    expect(order).toEqual(['once']);

    // passive: preventDefault and returnValue = false are ignored
    const evPassive = new Event('p', { cancelable: true });
    target.addEventListener(
      'p',
      (e) => {
        e.preventDefault();
        e.returnValue = false;
      },
      { passive: true },
    );
    expect(target.dispatchEvent(evPassive)).toBe(true);
    expect(evPassive.defaultPrevented).toBe(false);

    // non-passive cancels event and dispatchEvent returns false
    const evCancel = new Event('c', { cancelable: true });
    target.addEventListener('c', (e) => {
      e.preventDefault();
    });
    expect(target.dispatchEvent(evCancel)).toBe(false);
    expect(evCancel.defaultPrevented).toBe(true);

    // stopPropagation does NOT stop sibling listeners on the same target
    const propCalls: string[] = [];
    target.addEventListener('sp', (e) => {
      propCalls.push('1');
      e.stopPropagation();
    });
    target.addEventListener('sp', () => propCalls.push('2'));
    target.dispatchEvent(new Event('sp'));
    expect(propCalls).toEqual(['1', '2']);

    // stopImmediatePropagation DOES stop remaining listeners on the same target
    const immCalls: string[] = [];
    target.addEventListener('sip', (e) => {
      immCalls.push('1');
      e.stopImmediatePropagation();
    });
    target.addEventListener('sip', () => immCalls.push('2'));
    target.dispatchEvent(new Event('sip'));
    expect(immCalls).toEqual(['1']);

    // Mid-dispatch add is not called; mid-dispatch remove skips removed listener
    const mutCalls: string[] = [];
    const late = () => mutCalls.push('late');
    const second = () => mutCalls.push('second');
    target.addEventListener('mut', () => {
      mutCalls.push('first');
      target.addEventListener('mut', late);
      target.removeEventListener('mut', second);
    });
    target.addEventListener('mut', second);
    target.dispatchEvent(new Event('mut'));
    expect(mutCalls).toEqual(['first']);
    target.dispatchEvent(new Event('mut'));
    expect(mutCalls).toEqual(['first', 'first', 'late']);
  });

  it('throws InvalidStateError on re-entrant dispatch of the same event, allows empty type, and isolates listener errors', () => {
    const { DOMException, Event, EventTarget } = createSandbox();
    const target = new EventTarget();

    // Empty string event type is valid in WHATWG DOM
    let emptyCalled = false;
    target.addEventListener('', () => {
      emptyCalled = true;
    });
    expect(target.dispatchEvent(new Event(''))).toBe(true);
    expect(emptyCalled).toBe(true);

    // Re-entrant dispatch of the same event throws DOMException(InvalidStateError)
    let caught: any = null;
    const reentrant = new Event('re');
    target.addEventListener('re', () => {
      try {
        target.dispatchEvent(reentrant);
      } catch (err) {
        caught = err;
      }
    });
    target.dispatchEvent(reentrant);
    expect(caught).toBeInstanceOf(DOMException);
    expect(caught.name).toBe('InvalidStateError');
    expect(caught.code).toBe(11);

    // Listener error is reported without aborting subsequent listeners
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const calls: string[] = [];
    target.addEventListener('err', () => {
      calls.push('before');
      throw new Error('listener boom');
    });
    target.addEventListener('err', () => {
      calls.push('after');
    });
    expect(() => target.dispatchEvent(new Event('err'))).not.toThrow();
    expect(calls).toEqual(['before', 'after']);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it('supports trusted events internally and clears isTrusted on user re-dispatch', () => {
    const { EventTarget } = createSandbox();
    const target = new EventTarget();
    const ev = createTrustedEvent('abort');
    expect(ev.isTrusted).toBe(true);

    const seen: boolean[] = [];
    target.addEventListener('abort', (e) => seen.push(e.isTrusted));
    dispatchTrustedEvent(target, ev);
    expect(seen).toEqual([true]);
    expect(ev.isTrusted).toBe(true);

    // User dispatchEvent resets isTrusted to false per WHATWG DOM spec
    target.dispatchEvent(ev);
    expect(seen).toEqual([true, false]);
    expect(ev.isTrusted).toBe(false);
  });

  it('installWebEvents preserves existing globals unless force is true', () => {
    const customEvent = class MyEvent {};
    const g: Record<string, any> = { Event: customEvent };
    installWebEvents(g);
    expect(g.Event).toBe(customEvent);
    expect(g.CustomEvent).toBe(BakeCustomEvent);
    expect(g.EventTarget.prototype).toBe(BakeEventTarget.prototype);
    expect(new g.EventTarget()).toBeInstanceOf(BakeEventTarget);

    installWebEvents(g, { force: true });
    expect(g.Event).toBe(BakeEvent);
  });

  it('enforces WeakMap brand checks against Object.create spoofing and leaks no own symbols', () => {
    const { CustomEvent, Event, EventTarget } = createSandbox();
    const ev = new Event('click');
    const customEv = new CustomEvent('custom', { detail: 42 });
    const target = new EventTarget();

    expect(Object.getOwnPropertySymbols(ev)).toEqual([]);
    expect(Object.getOwnPropertySymbols(customEv)).toEqual([]);
    expect(Object.getOwnPropertySymbols(target)).toEqual([]);

    const spoofedEvent = Object.create(ev);
    expect(() => spoofedEvent.type).toThrow(TypeError);
    expect(() => spoofedEvent.isTrusted).toThrow(TypeError);
    expect(() => spoofedEvent.preventDefault()).toThrow(TypeError);
    expect(() => target.dispatchEvent(spoofedEvent)).toThrow(TypeError);

    const spoofedCustom = Object.create(customEv);
    expect(() => spoofedCustom.detail).toThrow(TypeError);
    expect(() => spoofedCustom.initCustomEvent('x')).toThrow(TypeError);

    const noop = () => {};
    const spoofedTarget = Object.create(target);
    expect(() => spoofedTarget.addEventListener('a', noop)).toThrow(TypeError);
    expect(() => spoofedTarget.removeEventListener('a', noop)).toThrow(TypeError);
    expect(() => spoofedTarget.dispatchEvent(ev)).toThrow(TypeError);
    expect(() => getEventHandler(spoofedTarget, 'a')).toThrow(TypeError);
    expect(() => setEventHandler(spoofedTarget, 'a', null)).toThrow(TypeError);
  });

  it('converts Event and CustomEvent arguments and init-dict getters before reading new.target.prototype', () => {
    const { CustomEvent, Event } = createSandbox();

    expect(() => (Event as any)('click')).toThrow(TypeError);
    expect(() => (CustomEvent as any)('click')).toThrow(TypeError);

    const eventOrder: string[] = [];
    const evNewTarget = function () {}.bind(null);
    Object.defineProperty(evNewTarget, 'prototype', {
      get() {
        eventOrder.push('prototype');
        return Object.create(Event.prototype);
      },
    });
    const ev = Reflect.construct(
      Event,
      [
        {
          toString() {
            eventOrder.push('type');
            return 'ordered';
          },
        },
        {
          get composed() {
            eventOrder.push('composed');
            return true;
          },
          get cancelable() {
            eventOrder.push('cancelable');
            return true;
          },
          get bubbles() {
            eventOrder.push('bubbles');
            return true;
          },
        },
      ],
      evNewTarget,
    );
    expect(eventOrder).toEqual(['type', 'bubbles', 'cancelable', 'composed', 'prototype']);
    expect(ev.type).toBe('ordered');
    expect(ev.bubbles).toBe(true);
    expect(ev.cancelable).toBe(true);
    expect(ev.composed).toBe(true);

    const customOrder: string[] = [];
    const customNewTarget = function () {}.bind(null);
    Object.defineProperty(customNewTarget, 'prototype', {
      get() {
        customOrder.push('prototype');
        return Object.create(CustomEvent.prototype);
      },
    });
    const cev = Reflect.construct(
      CustomEvent,
      [
        {
          toString() {
            customOrder.push('type');
            return 'custom-ordered';
          },
        },
        {
          get detail() {
            customOrder.push('detail');
            return 'payload';
          },
          get composed() {
            customOrder.push('composed');
            return false;
          },
          get cancelable() {
            customOrder.push('cancelable');
            return true;
          },
          get bubbles() {
            customOrder.push('bubbles');
            return false;
          },
        },
      ],
      customNewTarget,
    );
    expect(customOrder).toEqual(['type', 'bubbles', 'cancelable', 'composed', 'detail', 'prototype']);
    expect(cev.type).toBe('custom-ordered');
    expect(cev.detail).toBe('payload');
  });

  it('initEvent and initCustomEvent convert type via ToString before the dispatching guard', () => {
    const { CustomEvent, Event, EventTarget } = createSandbox();
    const target = new EventTarget();

    let evSymbolErr: unknown;
    let evSideEffect = false;
    const ev = new Event('ev');
    target.addEventListener('ev', () => {
      try {
        ev.initEvent(Symbol('sym') as any);
      } catch (err) {
        evSymbolErr = err;
      }
      ev.initEvent({
        toString() {
          evSideEffect = true;
          return 'ignored';
        },
      } as any);
    });
    target.dispatchEvent(ev);
    expect(evSymbolErr).toBeInstanceOf(TypeError);
    expect(evSideEffect).toBe(true);
    expect(ev.type).toBe('ev');

    let customSymbolErr: unknown;
    let customSideEffect = false;
    const cev = new CustomEvent('cev', { detail: 'keep' });
    target.addEventListener('cev', () => {
      try {
        cev.initCustomEvent(Symbol('sym') as any);
      } catch (err) {
        customSymbolErr = err;
      }
      cev.initCustomEvent({
        toString() {
          customSideEffect = true;
          return 'ignored';
        },
      } as any);
    });
    target.dispatchEvent(cev);
    expect(customSymbolErr).toBeInstanceOf(TypeError);
    expect(customSideEffect).toBe(true);
    expect(cev.type).toBe('cev');
    expect(cev.detail).toBe('keep');
  });

  it('throws target global DOMException on re-entrant dispatchEvent', () => {
    // 1. Custom g.DOMException in a sandbox
    class CustomDOMException extends Error {
      constructor(message: string, name: string) {
        super(message);
        this.name = name;
      }
    }
    const g: Record<string, any> = { DOMException: CustomDOMException };
    installWebEvents(g, { force: true });
    const scopedTarget = new g.EventTarget();
    const scopedEv = new g.Event('re');
    let scopedCaught: unknown;
    scopedTarget.addEventListener('re', () => {
      try {
        scopedTarget.dispatchEvent(scopedEv);
      } catch (err) {
        scopedCaught = err;
      }
    });
    scopedTarget.dispatchEvent(scopedEv);
    expect(scopedCaught).toBeInstanceOf(CustomDOMException);
    expect((scopedCaught as Error).name).toBe('InvalidStateError');

    // 2. Direct BakeEventTarget uses globalThis.DOMException
    const directTarget = new BakeEventTarget();
    const directEv = new BakeEvent('re');
    let directCaught: unknown;
    directTarget.addEventListener('re', () => {
      try {
        directTarget.dispatchEvent(directEv);
      } catch (err) {
        directCaught = err;
      }
    });
    directTarget.dispatchEvent(directEv);
    expect(directCaught).toBeInstanceOf(globalThis.DOMException);
    expect((directCaught as Error).name).toBe('InvalidStateError');
  });

  it('getEventHandler and setEventHandler honor [LegacyTreatNonObjectAsNull] and slot order', () => {
    const { Event, EventTarget } = createSandbox();
    const target = new EventTarget();

    expect(getEventHandler(target, 'ping')).toBeNull();

    // Non-null object is stored and returned, but treated as a no-op when fired (no handleEvent call)
    let handleEventCalled = false;
    const objHandler = {
      handleEvent() {
        handleEventCalled = true;
      },
    };
    const log: string[] = [];
    target.addEventListener('ping', () => log.push('l1'));
    setEventHandler(target, 'ping', objHandler);
    target.addEventListener('ping', () => log.push('l2'));

    expect(getEventHandler(target, 'ping')).toBe(objHandler);
    target.dispatchEvent(new Event('ping'));
    expect(handleEventCalled).toBe(false);
    expect(log).toEqual(['l1', 'l2']);

    // Replacing object handler with function preserves its original registration slot
    log.length = 0;
    const fn = () => log.push('handler');
    setEventHandler(target, 'ping', fn);
    expect(getEventHandler(target, 'ping')).toBe(fn);
    target.dispatchEvent(new Event('ping'));
    expect(log).toEqual(['l1', 'handler', 'l2']);

    // Primitives, null, and undefined clear the handler
    for (const nonObject of [null, undefined, 'str', 123, false, Symbol('x')]) {
      setEventHandler(target, 'ping', fn);
      expect(getEventHandler(target, 'ping')).toBe(fn);
      setEventHandler(target, 'ping', nonObject);
      expect(getEventHandler(target, 'ping')).toBeNull();
    }
  });
});
