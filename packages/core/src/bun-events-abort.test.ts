import { describe, expect, it, vi } from 'vitest';
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import { BakeCustomEvent, BakeEvent, BakeEventTarget, installWebEvents } from './web-events.js';
import { BakeAbortController, BakeAbortSignal, installWebAbort } from './web-abort.js';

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
    AbortSignal: typeof BakeAbortSignal;
  };
}

// ---------------------------------------------------------------------------
// 1. Ported from Bun: test/js/node/test/parallel/test-domexception-cause.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-domexception-cause.js', () => {
  it('omits cause when second argument is a string', () => {
    const { DOMException } = createSandbox();
    const domException = new DOMException('no cause', 'abc');
    expect(domException.name).toBe('abc');
    expect('cause' in domException).toBe(false);
    expect((domException as any).cause).toBeUndefined();
  });

  it('defines cause when options object has explicit undefined cause', () => {
    const { DOMException } = createSandbox();
    const domException = new DOMException('with undefined cause', { name: 'abc', cause: undefined } as any);
    expect(domException.name).toBe('abc');
    expect('cause' in domException).toBe(true);
    expect((domException as any).cause).toBeUndefined();
  });

  it('defines string cause from options object', () => {
    const { DOMException } = createSandbox();
    const domException = new DOMException('with string cause', { name: 'abc', cause: 'foo' } as any);
    expect(domException.name).toBe('abc');
    expect('cause' in domException).toBe(true);
    expect((domException as any).cause).toBe('foo');
    expect(Object.getOwnPropertyDescriptor(domException, 'cause')).toEqual({
      value: 'foo',
      writable: true,
      enumerable: false,
      configurable: true,
    });
  });

  it('defines object cause from options object', () => {
    const { DOMException } = createSandbox();
    const object = { reason: 'foo' };
    const domException = new DOMException('with object cause', { name: 'abc', cause: object } as any);
    expect(domException.name).toBe('abc');
    expect('cause' in domException).toBe(true);
    expect((domException as any).cause).toEqual(object);
    expect((domException as any).cause).toBe(object);
  });

  it('defaults name to Error and maps known name codes with options object', () => {
    const { DOMException } = createSandbox();
    const withCauseOnly = new DOMException('msg', { cause: 'root' } as any);
    expect(withCauseOnly.name).toBe('Error');
    expect(withCauseOnly.code).toBe(0);
    expect('cause' in withCauseOnly).toBe(true);
    expect((withCauseOnly as any).cause).toBe('root');

    const withNameOnly = new DOMException('msg', { name: 'NotFoundError' } as any);
    expect(withNameOnly.name).toBe('NotFoundError');
    expect(withNameOnly.code).toBe(8);
    expect('cause' in withNameOnly).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Ported from Bun: test/js/node/test/parallel/test-global-domexception.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-global-domexception.js', () => {
  it('installs global DOMException constructor and throws instances of it', () => {
    const g = createSandbox();
    expect(typeof g.DOMException).toBe('function');
    expect(g.DOMException.name).toBe('DOMException');
    expect(g.DOMException.length).toBe(0);

    const target = new g.EventTarget();
    const ev = new g.Event('reenter');
    let caught: unknown;
    target.addEventListener('reenter', () => {
      try {
        target.dispatchEvent(ev);
      } catch (err) {
        caught = err;
      }
    });
    target.dispatchEvent(ev);
    expect(caught).toBeInstanceOf(g.DOMException);
  });
});

// ---------------------------------------------------------------------------
// 3. Ported from Bun: test/js/node/test/parallel/test-events-customevent.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-events-customevent.js', () => {
  it('CustomEvent exists and has [object CustomEvent] tag', () => {
    const { CustomEvent } = createSandbox();
    expect(CustomEvent).toBeTruthy();
    const tag = Object.prototype.toString.call(new CustomEvent('$'));
    expect(tag).toBe('[object CustomEvent]');
  });

  it('validates constructor arguments and ignores extra arguments', () => {
    const { CustomEvent } = createSandbox();
    expect(() => new (CustomEvent as any)()).toThrow(TypeError);
    expect(() => new CustomEvent(Symbol() as any)).toThrow(TypeError);

    const ev = new (CustomEvent as any)('foo', {}, {});
    expect(ev.type).toBe('foo');
  });

  it('initializes defaults and coerces type to string', () => {
    const { CustomEvent } = createSandbox();
    const ev = new CustomEvent('$');
    expect(ev.type).toBe('$');
    expect(ev.bubbles).toBe(false);
    expect(ev.cancelable).toBe(false);
    expect(ev.detail).toBeNull();

    expect(new CustomEvent(1 as any).type).toBe('1');
    expect(new CustomEvent(false as any).type).toBe('false');
    expect(new CustomEvent({} as any).type).toBe(String({}));
  });

  it('accepts detail and ignores unknown init fields', () => {
    const { CustomEvent, Event } = createSandbox();
    const ev = new CustomEvent('$', {
      detail: 56,
      sweet: 'x',
      cancelable: true,
    } as any);
    expect(ev.type).toBe('$');
    expect(ev.bubbles).toBe(false);
    expect(ev.cancelable).toBe(true);
    expect((ev as any).sweet).toBeUndefined();
    expect(ev.detail).toBe(56);

    for (const value of ['foo', 1, false, [], {}]) {
      const e = new CustomEvent('$', { detail: value });
      expect(e.detail).toBe(value);
    }

    // Readonly `detail` behavior in strict mode
    const ro = new CustomEvent('$', { detail: 56 });
    expect(ro.detail).toBe(56);
    expect(() => {
      (ro as any).detail = 96;
    }).toThrow(TypeError);
    expect(ro.detail).toBe(56);

    // Plain Event ignores detail
    const plain = new Event('$', { detail: 96 } as any);
    expect((plain as any).detail).toBeUndefined();
  });

  it('exposes DOM compatibility properties, statics, name, and length', () => {
    const { CustomEvent } = createSandbox();
    const ev = new CustomEvent('$');
    expect(ev.type).toBe('$');
    expect(ev.bubbles).toBe(false);
    expect(ev.cancelable).toBe(false);
    expect(ev.detail).toBeNull();
    expect(ev.defaultPrevented).toBe(false);
    expect(typeof ev.timeStamp).toBe('number');
    expect(ev.composedPath()).toEqual([]);
    expect(ev.returnValue).toBe(true);
    expect(ev.composed).toBe(false);
    expect(ev.isTrusted).toBe(false);
    expect(ev.eventPhase).toBe(0);
    expect(ev.cancelBubble).toBe(false);

    ev.preventDefault();
    expect(ev.defaultPrevented).toBe(false);

    // Invalid options
    for (const bad of ['foo', 1, false]) {
      expect(() => new CustomEvent('foo', bad as any)).toThrow(TypeError);
    }

    expect(ev.constructor.name).toBe('CustomEvent');
    expect((CustomEvent as any).NONE).toBe(0);
    expect((CustomEvent as any).CAPTURING_PHASE).toBe(1);
    expect((CustomEvent as any).AT_TARGET).toBe(2);
    expect((CustomEvent as any).BUBBLING_PHASE).toBe(3);
    expect(new CustomEvent('foo').eventPhase).toBe((CustomEvent as any).NONE);
    expect(CustomEvent.length).toBe(1);
  });

  it('handles cancelBubble, stopPropagation, preventDefault, and isTrusted', () => {
    const { CustomEvent } = createSandbox();

    const ev1 = new CustomEvent('foo');
    expect(ev1.cancelBubble).toBe(false);
    ev1.cancelBubble = true;
    expect(ev1.cancelBubble).toBe(true);

    const ev2 = new CustomEvent('foo');
    expect(ev2.cancelBubble).toBe(false);
    ev2.stopPropagation();
    expect(ev2.cancelBubble).toBe(true);

    const ev3 = new CustomEvent('foo');
    expect(ev3.cancelBubble).toBe(false);
    (ev3 as any).cancelBubble = 'some-truthy-value';
    expect(ev3.cancelBubble).toBe(true);

    const ev4 = new CustomEvent('foo', { cancelable: true });
    expect(ev4.type).toBe('foo');
    expect(ev4.cancelable).toBe(true);
    expect(ev4.defaultPrevented).toBe(false);
    ev4.preventDefault();
    expect(ev4.defaultPrevented).toBe(true);

    expect(new CustomEvent('foo').isTrusted).toBe(false);
  });

  it('works with EventTarget, re-dispatching, handleEvent, and subclassing', () => {
    const { CustomEvent, EventTarget } = createSandbox();

    {
      const obj = { sweet: 'x', memory: { x: 56, y: 96 } };
      const et = new EventTarget();
      const ev = new CustomEvent('$', { detail: obj });
      const fn = vi.fn((event: any) => {
        expect(event).toBe(ev);
        expect(event.detail).toEqual(obj);
      });
      et.addEventListener('$', fn);
      et.dispatchEvent(ev);
      expect(fn).toHaveBeenCalledTimes(1);
    }

    {
      const eventTarget = new EventTarget();
      const event = new CustomEvent('$');
      eventTarget.dispatchEvent(event);
      expect(event.target).toBe(eventTarget);
    }

    {
      const obj = { sweet: 'x' };
      const eventTarget = new EventTarget();
      let ev1Calls = 0;
      const ev1 = function (this: any, event: any) {
        expect(event.type).toBe('foo');
        expect(event.detail).toBe(obj);
        expect(this).toBe(eventTarget);
        expect(event.eventPhase).toBe(2);
        ev1Calls++;
      };
      let ev2Calls = 0;
      const ev2 = {
        handleEvent(event: any) {
          expect(event.type).toBe('foo');
          expect(event.detail).toBe(obj);
          expect(this).toBe(ev2);
          ev2Calls++;
        },
      };

      eventTarget.addEventListener('foo', ev1);
      eventTarget.addEventListener('foo', ev2, { once: true });
      expect(eventTarget.dispatchEvent(new CustomEvent('foo', { detail: obj }))).toBe(true);
      eventTarget.dispatchEvent(new CustomEvent('foo', { detail: obj }));
      eventTarget.removeEventListener('foo', ev1);
      eventTarget.dispatchEvent(new CustomEvent('foo'));

      expect(ev1Calls).toBe(2);
      expect(ev2Calls).toBe(1);
    }

    {
      // Same event dispatched multiple times
      const obj = { sweet: 'x' };
      const event = new CustomEvent('foo', { detail: obj });
      const eventTarget1 = new EventTarget();
      const eventTarget2 = new EventTarget();

      const fn1 = vi.fn((e: any) => {
        expect(e.eventPhase).toBe((CustomEvent as any).AT_TARGET);
        expect(e.target).toBe(eventTarget1);
        expect(e.detail).toBe(obj);
        expect(e.composedPath()).toEqual([eventTarget1]);
      });
      const fn2 = vi.fn((e: any) => {
        expect(e.eventPhase).toBe((CustomEvent as any).AT_TARGET);
        expect(e.target).toBe(eventTarget2);
        expect(e.detail).toBe(obj);
        expect(e.composedPath()).toEqual([eventTarget2]);
      });

      eventTarget1.addEventListener('foo', fn1);
      eventTarget2.addEventListener('foo', fn2);

      eventTarget1.dispatchEvent(event);
      expect(event.eventPhase).toBe((CustomEvent as any).NONE);
      expect(event.target).toBe(eventTarget1);
      expect(event.composedPath()).toEqual([]);

      eventTarget2.dispatchEvent(event);
      expect(event.eventPhase).toBe((CustomEvent as any).NONE);
      expect(event.target).toBe(eventTarget2);
      expect(event.composedPath()).toEqual([]);

      expect(fn1).toHaveBeenCalledTimes(1);
      expect(fn2).toHaveBeenCalledTimes(1);
    }

    {
      const obj = { sweet: 'x' };
      const target = new EventTarget();
      const event = new CustomEvent('foo', { detail: obj });
      expect(event.target).toBeNull();
      const fn = vi.fn((e: any) => {
        expect(e.target).toBe(target);
        expect(e.currentTarget).toBe(target);
        expect(e.srcElement).toBe(target);
        expect(e.detail).toBe(obj);
      });
      target.addEventListener('foo', fn);
      target.dispatchEvent(event);
      expect(fn).toHaveBeenCalledTimes(1);
    }

    {
      // Subclassing CustomEvent
      class SubEvent extends CustomEvent {}
      const ev = new SubEvent('foo', { detail: 56 });
      const eventTarget = new EventTarget();
      const fn = vi.fn((e: any) => {
        expect(e).toBe(ev);
        expect(e.detail).toBe(56);
      });
      eventTarget.addEventListener('foo', fn, { once: true });
      eventTarget.dispatchEvent(ev);
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Ported from Bun: test/js/node/test/parallel/test-eventtarget.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-eventtarget.js', () => {
  it('Event properties, options validation, cancelBubble, and Symbol rejection', () => {
    const { Event, EventTarget } = createSandbox();
    expect(Event).toBeTruthy();
    expect(EventTarget).toBeTruthy();

    const ev = new Event('foo');
    expect(ev.type).toBe('foo');
    expect(ev.cancelable).toBe(false);
    expect(ev.defaultPrevented).toBe(false);
    expect(typeof ev.timeStamp).toBe('number');
    expect(ev.composedPath()).toEqual([]);
    expect(ev.returnValue).toBe(true);
    expect(ev.bubbles).toBe(false);
    expect(ev.composed).toBe(false);
    expect(ev.isTrusted).toBe(false);
    expect(ev.eventPhase).toBe(0);
    expect(ev.cancelBubble).toBe(false);

    ev.preventDefault();
    expect(ev.defaultPrevented).toBe(false);

    for (const bad of ['foo', 1, false]) {
      expect(() => new Event('foo', bad as any)).toThrow(TypeError);
    }

    expect(() => new (Event as any)()).toThrow(TypeError);
    expect(new (Event as any)('foo', {}, {}).type).toBe('foo');

    const cb1 = new Event('foo');
    expect(cb1.cancelBubble).toBe(false);
    cb1.cancelBubble = true;
    expect(cb1.cancelBubble).toBe(true);

    const cb2 = new Event('foo');
    expect(cb2.cancelBubble).toBe(false);
    cb2.stopPropagation();
    expect(cb2.cancelBubble).toBe(true);

    const cb3 = new Event('foo');
    expect(cb3.cancelBubble).toBe(false);
    (cb3 as any).cancelBubble = 'some-truthy-value';
    expect(cb3.cancelBubble).toBe(true);

    const cancelableEv = new Event('foo', { cancelable: true });
    expect(cancelableEv.type).toBe('foo');
    expect(cancelableEv.cancelable).toBe(true);
    expect(cancelableEv.defaultPrevented).toBe(false);
    cancelableEv.preventDefault();
    expect(cancelableEv.defaultPrevented).toBe(true);
    expect(() => new Event(Symbol() as any)).toThrow(TypeError);

    // null and undefined eventInitDict do not throw
    expect(new Event('', null as any).type).toBe('');
    expect(new Event('', undefined).type).toBe('');
  });

  it('dispatching with function and object listeners, subclassing, and re-dispatch', () => {
    const { Event, EventTarget } = createSandbox();

    {
      const eventTarget = new EventTarget();
      let ev1Calls = 0;
      const ev1 = function (this: any, event: any) {
        expect(event.type).toBe('foo');
        expect(this).toBe(eventTarget);
        expect(event.eventPhase).toBe(2);
        ev1Calls++;
      };
      let ev2Calls = 0;
      const ev2 = {
        handleEvent(event: any) {
          expect(event.type).toBe('foo');
          expect(this).toBe(ev2);
          ev2Calls++;
        },
      };

      eventTarget.addEventListener('foo', ev1);
      eventTarget.addEventListener('foo', ev2, { once: true });
      expect(eventTarget.dispatchEvent(new Event('foo'))).toBe(true);
      eventTarget.dispatchEvent(new Event('foo'));
      eventTarget.removeEventListener('foo', ev1);
      eventTarget.dispatchEvent(new Event('foo'));

      expect(ev1Calls).toBe(2);
      expect(ev2Calls).toBe(1);
    }

    {
      class SubEvent extends Event {}
      const ev = new SubEvent('foo');
      const eventTarget = new EventTarget();
      const fn = vi.fn((event: any) => expect(event).toBe(ev));
      eventTarget.addEventListener('foo', fn, { once: true });
      eventTarget.dispatchEvent(ev);
      expect(fn).toHaveBeenCalledTimes(1);
    }

    {
      // Same event dispatched multiple times with listeners
      const event = new Event('foo');
      const eventTarget1 = new EventTarget();
      const eventTarget2 = new EventTarget();
      const fn1 = vi.fn((e: any) => {
        expect(e.eventPhase).toBe((Event as any).AT_TARGET);
        expect(e.target).toBe(eventTarget1);
        expect(e.composedPath()).toEqual([eventTarget1]);
      });
      const fn2 = vi.fn((e: any) => {
        expect(e.eventPhase).toBe((Event as any).AT_TARGET);
        expect(e.target).toBe(eventTarget2);
        expect(e.composedPath()).toEqual([eventTarget2]);
      });
      eventTarget1.addEventListener('foo', fn1);
      eventTarget2.addEventListener('foo', fn2);

      eventTarget1.dispatchEvent(event);
      expect(event.eventPhase).toBe((Event as any).NONE);
      expect(event.target).toBe(eventTarget1);
      expect(event.composedPath()).toEqual([]);

      eventTarget2.dispatchEvent(event);
      expect(event.eventPhase).toBe((Event as any).NONE);
      expect(event.target).toBe(eventTarget2);
      expect(event.composedPath()).toEqual([]);

      expect(fn1).toHaveBeenCalledTimes(1);
      expect(fn2).toHaveBeenCalledTimes(1);
    }

    {
      // Same event dispatched multiple times without listeners
      const event = new Event('foo');
      const eventTarget1 = new EventTarget();
      const eventTarget2 = new EventTarget();

      eventTarget1.dispatchEvent(event);
      expect(event.eventPhase).toBe((Event as any).NONE);
      expect(event.target).toBe(eventTarget1);
      expect(event.composedPath()).toEqual([]);

      eventTarget2.dispatchEvent(event);
      expect(event.eventPhase).toBe((Event as any).NONE);
      expect(event.target).toBe(eventTarget2);
      expect(event.composedPath()).toEqual([]);
    }

    {
      const eventTarget = new EventTarget();
      const event = new Event('foo', { cancelable: true });
      eventTarget.addEventListener('foo', (e) => e.preventDefault());
      expect(eventTarget.dispatchEvent(event)).toBe(false);
    }

    {
      // Boolean useCapture and null options
      const et1 = new EventTarget();
      const fn1 = vi.fn((e: any) => expect(e.type).toBe('foo'));
      et1.addEventListener('foo', fn1, false);
      et1.dispatchEvent(new Event('foo'));
      expect(fn1).toHaveBeenCalledTimes(1);

      const et2 = new EventTarget();
      const fn2 = vi.fn((e: any) => expect(e.type).toBe('foo'));
      et2.addEventListener('foo', fn2, null as any);
      et2.dispatchEvent(new Event('foo'));
      expect(fn2).toHaveBeenCalledTimes(1);
    }
  });

  it('defers handleEvent lookup until dispatch and supports removal before handleEvent exists', () => {
    const { Event, EventTarget } = createSandbox();

    {
      const target = new EventTarget();
      const listener: any = {};
      target.addEventListener('foo', listener);
      let called = 0;
      listener.handleEvent = function (this: any, event: any) {
        expect(event.type).toBe('foo');
        expect(this).toBe(listener);
        called++;
      };
      target.dispatchEvent(new Event('foo'));
      expect(called).toBe(1);
    }

    {
      const target = new EventTarget();
      const listener: any = {};
      target.removeEventListener('foo', listener);
      target.addEventListener('foo', listener);
      target.removeEventListener('foo', listener);
      listener.handleEvent = vi.fn();
      target.dispatchEvent(new Event('foo'));
      expect(listener.handleEvent).not.toHaveBeenCalled();
    }
  });

  it('isolates listener errors and supports recursive dispatch from once listener', () => {
    const { Event, EventTarget } = createSandbox();

    {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const eventTarget = new EventTarget();
      const called: string[] = [];

      const ev1 = () => {
        called.push('fn1');
        throw new Error('boom');
      };
      const ev2 = {
        handleEvent() {
          called.push('obj');
          throw new Error('boom');
        },
      };
      const ev3 = () => {
        called.push('fn2');
      };

      eventTarget.addEventListener('foo', ev1, { once: true });
      eventTarget.addEventListener('foo', ev2, { once: true });
      eventTarget.addEventListener('foo', ev3, { once: true });
      eventTarget.dispatchEvent(new Event('foo'));

      expect(called).toEqual(['fn1', 'obj', 'fn2']);
      expect(errSpy).toHaveBeenCalledTimes(2);
      errSpy.mockRestore();
    }

    {
      const eventTarget = new EventTarget();
      let count = 0;
      const ev = () => {
        count++;
        eventTarget.dispatchEvent(new Event('foo'));
      };
      eventTarget.addEventListener('foo', ev, { once: true });
      eventTarget.dispatchEvent(new Event('foo'));
      expect(count).toBe(1);
    }
  });

  it('handles pre-dispatch stopImmediatePropagation / stopPropagation and mid-dispatch stopImmediatePropagation', () => {
    const { Event, EventTarget } = createSandbox();

    // Calling stopImmediatePropagation() BEFORE dispatchEvent prevents listeners from running
    {
      const target = new EventTarget();
      const event = new Event('foo');
      expect(event.cancelBubble).toBe(false);
      event.stopImmediatePropagation();
      expect(event.cancelBubble).toBe(true);
      const listener = vi.fn();
      target.addEventListener('foo', listener);
      target.dispatchEvent(event);
      expect(listener).not.toHaveBeenCalled();
      // Flags are reset at the end of dispatch so subsequent dispatch works
      expect(event.cancelBubble).toBe(false);
      target.dispatchEvent(event);
      expect(listener).toHaveBeenCalledTimes(1);
    }

    // Calling stopPropagation() BEFORE dispatchEvent prevents listeners from running
    {
      const target = new EventTarget();
      const event = new Event('foo');
      event.stopPropagation();
      const listener = vi.fn();
      target.addEventListener('foo', listener);
      target.dispatchEvent(event);
      expect(listener).not.toHaveBeenCalled();
      expect(event.cancelBubble).toBe(false);
    }

    // Calling stopImmediatePropagation() INSIDE listener skips subsequent listeners
    {
      const target = new EventTarget();
      const event = new Event('foo');
      const first = vi.fn((e: any) => e.stopImmediatePropagation());
      const second = vi.fn();
      target.addEventListener('foo', first);
      target.addEventListener('foo', second);
      target.dispatchEvent(event);
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
    }
  });

  it('rejects re-entrant dispatch on another target, handles self-removal and capture matching', () => {
    const { DOMException, Event, EventTarget } = createSandbox();

    {
      const target = new EventTarget();
      const event = new Event('foo');
      expect(event.target).toBeNull();
      const fn = vi.fn((e: any) => {
        expect(e.target).toBe(target);
        expect(e.currentTarget).toBe(target);
        expect(e.srcElement).toBe(target);
      });
      target.addEventListener('foo', fn);
      target.dispatchEvent(event);
      expect(fn).toHaveBeenCalledTimes(1);
    }

    {
      const target1 = new EventTarget();
      const target2 = new EventTarget();
      const event = new Event('foo');
      let caught: any;
      target1.addEventListener('foo', (e) => {
        try {
          target2.dispatchEvent(e);
        } catch (err) {
          caught = err;
        }
      });
      target1.dispatchEvent(event);
      expect(caught).toBeInstanceOf(DOMException);
      expect(caught.name).toBe('InvalidStateError');
      expect(caught.code).toBe(11);
    }

    {
      const target = new EventTarget();
      const a = vi.fn(() => target.removeEventListener('foo', a));
      const b = vi.fn();
      target.addEventListener('foo', a);
      target.addEventListener('foo', b);
      target.dispatchEvent(new Event('foo'));
      target.dispatchEvent(new Event('foo'));
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(2);
    }

    {
      const target = new EventTarget();
      const a = vi.fn();
      target.addEventListener('foo', a, { capture: true });
      target.addEventListener('foo', a, { capture: false });
      target.dispatchEvent(new Event('foo'));
      target.removeEventListener('foo', a, { capture: true });
      target.dispatchEvent(new Event('foo'));
      target.removeEventListener('foo', a, { capture: false });
      target.dispatchEvent(new Event('foo'));
      expect(a).toHaveBeenCalledTimes(3);
    }

    {
      const et = new EventTarget();
      const listener = vi.fn();
      const remover = vi.fn(() => et.removeEventListener('foo', listener));
      et.addEventListener('foo', remover);
      et.addEventListener('foo', listener);
      et.dispatchEvent(new Event('foo'));
      expect(remover).toHaveBeenCalledTimes(1);
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('validates `this`, argument counts/types, Event statics, keys, constructor names, and signal abort with stopImmediatePropagation', () => {
    const { AbortController, Event, EventTarget } = createSandbox();

    // String coercion
    expect(new Event(1 as any).type).toBe('1');
    expect(new Event(false as any).type).toBe('false');
    expect(new Event({} as any).type).toBe(String({}));

    // Invalid dispatchEvent & addEventListener arguments
    const target = new EventTarget();
    for (const bad of ['foo', {}, undefined, 1, false]) {
      expect(() => target.dispatchEvent(bad as any)).toThrow(TypeError);
    }
    for (const bad of ['foo', 1, false, Symbol()]) {
      expect(() => target.addEventListener('foo', bad as any)).toThrow(TypeError);
    }

    // Missing arguments
    expect(() => (target as any).addEventListener()).toThrow(TypeError);
    expect(() => (target as any).addEventListener('foo')).toThrow(TypeError);
    expect(() => (target as any).removeEventListener()).toThrow(TypeError);
    expect(() => (target as any).removeEventListener('foo')).toThrow(TypeError);
    expect(() => (target as any).dispatchEvent()).toThrow(TypeError);

    // Symbol event types
    const noop = () => {};
    expect(() => target.addEventListener(Symbol('symbol') as any, noop)).toThrow(TypeError);
    expect(() => target.removeEventListener(Symbol('symbol') as any, noop)).toThrow(TypeError);

    // null / undefined listeners are no-ops
    expect(() => target.addEventListener('foo', null)).not.toThrow();
    expect(() => target.removeEventListener('foo', null)).not.toThrow();
    expect(() => target.addEventListener('foo', undefined)).not.toThrow();
    expect(() => target.removeEventListener('foo', undefined)).not.toThrow();

    // `this` value of dispatchEvent
    const target2 = new EventTarget();
    const ev = new Event('foo');
    expect(target.dispatchEvent.call(target2, ev)).toBe(true);
    for (const invalidThis of ['foo', {}, [], 1, null, undefined, false, Symbol(), /a/]) {
      expect(() => target.dispatchEvent.call(invalidThis as any, ev)).toThrow(TypeError);
    }

    // Event statics, length, toString, constructor names
    expect((Event as any).NONE).toBe(0);
    expect((Event as any).CAPTURING_PHASE).toBe(1);
    expect((Event as any).AT_TARGET).toBe(2);
    expect((Event as any).BUBBLING_PHASE).toBe(3);
    expect(new Event('foo').eventPhase).toBe((Event as any).NONE);
    expect(Event.length).toBe(1);
    expect(target.toString()).toBe('[object EventTarget]');
    expect(new Event('').toString()).toBe('[object Event]');
    expect(new Event('test').constructor.name).toBe('Event');
    expect(new EventTarget().constructor.name).toBe('EventTarget');

    // toString and __proto__ event types
    for (const specialType of ['toString', '__proto__']) {
      const t = new EventTarget();
      const fn = vi.fn((e: any) => expect(e.type).toBe(specialType));
      t.addEventListener(specialType, fn);
      t.dispatchEvent(new Event(specialType));
      expect(fn).toHaveBeenCalledTimes(1);
    }

    // Exported keys on EventTarget instance and prototype (WebIDL enumerability)
    const freshTarget = new EventTarget();
    expect(Object.keys(freshTarget)).toEqual([]);
    expect(Object.getOwnPropertyNames(freshTarget)).toEqual([]);
    const parentKeys = Object.keys(Object.getPrototypeOf(freshTarget)).sort();
    expect(parentKeys).toEqual(['addEventListener', 'dispatchEvent', 'removeEventListener']);

    // Subclassing EventTarget
    class SubTarget extends EventTarget {}
    const sub = new SubTarget();
    const subFn = vi.fn();
    sub.addEventListener('foo', subFn);
    sub.dispatchEvent(new Event('foo'));
    expect(subFn).toHaveBeenCalledTimes(1);

    // Event invocation order
    const orderTarget = new EventTarget();
    let state = 0;
    const f1 = vi.fn(() => {
      expect(state).toBe(0);
      state++;
    });
    const f2 = vi.fn(() => {
      expect(state).toBe(1);
    });
    orderTarget.addEventListener('foo', f1);
    orderTarget.addEventListener('foo', f2);
    orderTarget.dispatchEvent(new Event('foo'));
    expect(f1).toHaveBeenCalledTimes(1);
    expect(f2).toHaveBeenCalledTimes(1);

    // Listener removed by signal even when signal's abort event propagation stopped
    const controller = new AbortController();
    const { signal } = controller;
    signal.addEventListener('abort', (e) => e.stopImmediatePropagation(), { once: true });
    const et = new EventTarget();
    const neverCalled = vi.fn();
    et.addEventListener('foo', neverCalled, { signal });
    controller.abort();
    et.dispatchEvent(new Event('foo'));
    expect(neverCalled).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 5. Ported from Bun: test/js/node/test/parallel/test-eventtarget-once-twice.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-eventtarget-once-twice.js', () => {
  it('supports awaiting two sequential { once: true } listeners on the same EventTarget', async () => {
    const { Event, EventTarget } = createSandbox();
    const et = new EventTarget();
    const onceEvent = (target: BakeEventTarget, type: string) =>
      new Promise<BakeEvent>((resolve) => target.addEventListener(type, resolve, { once: true }));

    const received: BakeEvent[] = [];
    const sequence = (async () => {
      received.push(await onceEvent(et, 'foo'));
      received.push(await onceEvent(et, 'foo'));
    })();

    const first = new Event('foo');
    const second = new Event('foo');
    et.dispatchEvent(first);
    await new Promise((r) => setTimeout(r, 0));
    et.dispatchEvent(second);

    await sequence;
    expect(received).toEqual([first, second]);
  });
});

// ---------------------------------------------------------------------------
// 6. Ported from Bun: test/js/node/test/parallel/test-whatwg-events-customevent.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-whatwg-events-customevent.js', () => {
  it('dispatches event, rejects missing arg, and initializes default properties', () => {
    const { CustomEvent, Event, EventTarget } = createSandbox();

    const type = 'foo';
    const target = new EventTarget();
    const fn = vi.fn((evt: any) => {
      expect(evt.type).toBe(type);
    });
    target.addEventListener(type, fn);
    target.dispatchEvent(new Event(type));
    expect(fn).toHaveBeenCalledTimes(1);

    expect(() => new (Event as any)()).toThrow(TypeError);

    const event = new Event('foo');
    expect(event.type).toBe('foo');
    expect(event.bubbles).toBe(false);
    expect(event.cancelable).toBe(false);
    expect((event as any).detail == null).toBe(true);

    const custom = new CustomEvent('foo');
    expect(custom.type).toBe('foo');
    expect(custom.bubbles).toBe(false);
    expect(custom.cancelable).toBe(false);
    expect(custom.detail).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 7. Ported from Bun: test/js/node/test/parallel/test-whatwg-events-eventtarget-this-of-listener.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-whatwg-events-eventtarget-this-of-listener.js', () => {
  function createNodes(EventTarget: typeof BakeEventTarget) {
    return [new EventTarget(), new EventTarget(), new EventTarget(), new EventTarget(), new EventTarget()];
  }

  it('the this value inside the event listener callback should be the node', () => {
    const { Event, EventTarget } = createSandbox();
    const nodes = createNodes(EventTarget);

    let callCount = 0;
    for (const node of nodes) {
      node.addEventListener('someevent', function (this: any) {
        ++callCount;
        expect(this).toBe(node);
      });
      node.dispatchEvent(new Event('someevent'));
    }
    expect(callCount).toBe(nodes.length);
  });

  it('addEventListener should not require handleEvent to be defined on object listeners', () => {
    const { Event, EventTarget } = createSandbox();
    const nodes = createNodes(EventTarget);

    let callCount = 0;
    for (const node of nodes) {
      const handler: any = {};
      node.addEventListener('someevent', handler);
      handler.handleEvent = function (this: any) {
        ++callCount;
        expect(this).toBe(handler);
      };
      node.dispatchEvent(new Event('someevent'));
    }
    expect(callCount).toBe(nodes.length);
  });

  it('handleEvent properties added to a function before addEventListener are not reached', () => {
    const { Event, EventTarget } = createSandbox();
    const nodes = createNodes(EventTarget);

    let callCount = 0;
    for (const node of nodes) {
      function handler(this: any) {
        ++callCount;
        expect(this).toBe(node);
      }
      (handler as any).handleEvent = () => {
        throw new Error('should not call the handleEvent method on a function');
      };
      node.addEventListener('someevent', handler);
      node.dispatchEvent(new Event('someevent'));
    }
    expect(callCount).toBe(nodes.length);
  });

  it('handleEvent properties added to a function after addEventListener are not reached', () => {
    const { Event, EventTarget } = createSandbox();
    const nodes = createNodes(EventTarget);

    let callCount = 0;
    for (const node of nodes) {
      function handler(this: any) {
        ++callCount;
        expect(this).toBe(node);
      }
      node.addEventListener('someevent', handler);
      (handler as any).handleEvent = () => {
        throw new Error('should not call the handleEvent method on a function');
      };
      node.dispatchEvent(new Event('someevent'));
    }
    expect(callCount).toBe(nodes.length);
  });
});

// ---------------------------------------------------------------------------
// 8. Ported from Bun: test/js/node/test/parallel/test-abortsignal-any.mjs
// ---------------------------------------------------------------------------
describe('Bun parallel/test-abortsignal-any.mjs', () => {
  it('should throw when not receiving an array / iterable', () => {
    const { AbortSignal } = createSandbox();
    expect(() => (AbortSignal.any as any)()).toThrow(TypeError);
    expect(() => AbortSignal.any(null as any)).toThrow(TypeError);
    expect(() => AbortSignal.any(undefined as any)).toThrow(TypeError);
  });

  it('should throw when input contains non-signal values', () => {
    const { AbortSignal } = createSandbox();
    expect(() => AbortSignal.any([AbortSignal.abort(), undefined as any])).toThrow(TypeError);
  });

  it('creates a non-aborted signal for an empty input', () => {
    const { AbortSignal } = createSandbox();
    const signal = AbortSignal.any([]);
    expect(signal.aborted).toBe(false);
    const fn = vi.fn();
    signal.addEventListener('abort', fn);
    expect(fn).not.toHaveBeenCalled();
  });

  it('returns a new signal', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const originalSignal = new AbortController().signal;
    const signalAny = AbortSignal.any([originalSignal]);
    expect(signalAny).not.toBe(originalSignal);
  });

  it('returns an aborted signal if input has an aborted signal', () => {
    const { AbortSignal } = createSandbox();
    const signal = AbortSignal.any([AbortSignal.abort('some reason')]);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('some reason');
    const fn = vi.fn();
    signal.addEventListener('abort', fn);
    expect(fn).not.toHaveBeenCalled();
  });

  it('returns an aborted signal with the reason of first aborted signal input', () => {
    const { AbortSignal } = createSandbox();
    const signal = AbortSignal.any([AbortSignal.abort('some reason'), AbortSignal.abort('another reason')]);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('some reason');
    const fn = vi.fn();
    signal.addEventListener('abort', fn);
    expect(fn).not.toHaveBeenCalled();
  });

  it('returns the correct signal in the event target', async () => {
    const { AbortSignal } = createSandbox();
    const signal = AbortSignal.any([AbortSignal.timeout(5)]);
    const event = await new Promise<BakeEvent>((resolve) => {
      signal.addEventListener('abort', resolve, { once: true });
    });
    expect(event.target).toBe(signal);
    expect(signal.aborted).toBe(true);
    expect((signal.reason as any).name).toBe('TimeoutError');
  });

  it('aborts with reason of first aborted signal', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const controllers = Array.from({ length: 3 }, () => new AbortController());
    const combinedSignal = AbortSignal.any(controllers.map((c) => c.signal));
    controllers[1].abort(1);
    controllers[2].abort(2);
    expect(combinedSignal.aborted).toBe(true);
    expect(combinedSignal.reason).toBe(1);
  });

  it('can accept the same signal more than once', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, controller.signal]);
    expect(signal.aborted).toBe(false);
    controller.abort('reason');
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('reason');
  });

  it('handles deeply aborted signals', () => {
    const { AbortController, AbortSignal, DOMException } = createSandbox();
    const controllers = Array.from({ length: 2 }, () => new AbortController());
    const composedSignal1 = AbortSignal.any([controllers[0].signal]);
    const composedSignal2 = AbortSignal.any([composedSignal1, controllers[1].signal]);

    const onabort = vi.fn();
    composedSignal2.onabort = onabort;
    controllers[0].abort();
    expect(onabort).toHaveBeenCalledTimes(1);
    expect(composedSignal2.aborted).toBe(true);
    expect(composedSignal2.reason).toBeInstanceOf(DOMException);
    expect((composedSignal2.reason as any).name).toBe('AbortError');
  });

  it('executes abort handlers in correct order', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const controller = new AbortController();
    const signals: BakeAbortSignal[] = [];
    signals.push(controller.signal);
    signals.push(AbortSignal.any([controller.signal]));
    signals.push(AbortSignal.any([controller.signal]));
    signals.push(AbortSignal.any([signals[0]]));
    signals.push(AbortSignal.any([signals[1]]));

    let result = '';
    signals.forEach((signal, i) =>
      signal.addEventListener('abort', () => {
        result += i;
      }),
    );
    controller.abort();
    expect(result).toBe('01234');
  });

  it('must accept WebIDL sequence', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const controller = new AbortController();
    const iterable = {
      *[Symbol.iterator]() {
        yield controller.signal;
        yield new AbortController().signal;
        yield new AbortController().signal;
        yield new AbortController().signal;
      },
    };
    const signal = AbortSignal.any(iterable);
    let result = 0;
    signal.addEventListener('abort', () => {
      result += 1;
    });
    controller.abort();
    expect(result).toBe(1);
  });

  it('throws TypeError if any value does not implement AbortSignal', () => {
    const { AbortSignal } = createSandbox();
    expect(() => AbortSignal.any([null as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([undefined as any])).toThrow(TypeError);
    expect(() => AbortSignal.any(['123' as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([123 as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([{} as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([{ aborted: true } as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([{ aborted: true, reason: '', throwIfAborted: null } as any])).toThrow(TypeError);
  });
});

// ---------------------------------------------------------------------------
// 9. Ported from Bun: test/js/web/abort/abort-controller-gc-reason.test.ts
//    (non-GC-internal assertions)
// ---------------------------------------------------------------------------
describe('Bun web/abort/abort-controller-gc-reason.test.ts (semantic assertions)', () => {
  it('retains Error reason across 500 aborted controllers', () => {
    const { AbortController } = createSandbox();
    const controllers: BakeAbortController[] = [];
    for (let iter = 0; iter < 500; iter++) {
      const c = new AbortController();
      controllers.push(c);
      c.abort(new Error(`reason-${iter}`));
    }
    let lost = 0;
    for (let i = 0; i < controllers.length; i++) {
      const r = controllers[i].signal.reason as any;
      if (!(r instanceof Error) || r.message !== `reason-${i}`) lost++;
    }
    expect(lost).toBe(0);
  });

  it('retains signal.reason when only controller is returned', () => {
    const { AbortController } = createSandbox();
    function createAbortedController(message: string) {
      const controller = new AbortController();
      controller.abort(new Error(message));
      return controller;
    }
    const controller = createAbortedController('my potato');
    expect((controller.signal.reason as any)?.message).toBe('my potato');
  });

  it('AbortSignal.any() dependent signals remain valid with abort listeners attached', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const noop = () => {};
    const deps: BakeAbortSignal[] = [];
    for (let i = 0; i < 100; i++) {
      const a = new AbortController();
      const b = new AbortController();
      const c = new AbortController();
      const dep = AbortSignal.any([a.signal, b.signal, c.signal]);
      dep.addEventListener('abort', noop);
      deps.push(dep);
    }
    expect(deps.every((d) => d.aborted === false && d.reason === undefined)).toBe(true);
  });

  it('AbortSignal.abort() default reason identity holds for throwIfAborted and AbortSignal.any', () => {
    const { AbortSignal } = createSandbox();
    for (let i = 0; i < 200; i++) {
      const signal = AbortSignal.abort();
      let thrown: any;
      try {
        signal.throwIfAborted();
      } catch (e) {
        thrown = e;
      }
      expect(thrown?.name).toBe('AbortError');
      expect(thrown).toBe(signal.reason);

      const source = AbortSignal.abort();
      const any = AbortSignal.any([source]);
      expect((any.reason as any)?.name).toBe('AbortError');
      expect(any.reason).toBe(source.reason);
    }
  });

  it('retains object reasons across 100 controllers', () => {
    const { AbortController } = createSandbox();
    const controllers: BakeAbortController[] = [];
    for (let i = 0; i < 100; i++) {
      const c = new AbortController();
      c.abort({ index: i, data: 'x'.repeat(100) });
      controllers.push(c);
    }
    for (let i = 0; i < 100; i++) {
      expect((controllers[i].signal.reason as any)?.index).toBe(i);
    }
  });

  it('preserves abort listeners and expando properties on signal across abort and subsequent dispatchEvent', () => {
    const { AbortController, Event } = createSandbox();
    let fired = 0;
    const controllers: BakeAbortController[] = [];
    for (let i = 0; i < 200; i++) {
      const ac = new AbortController();
      ac.signal.addEventListener('abort', () => {
        fired++;
      });
      (ac.signal as any).tag = i;
      ac.abort();
      controllers.push(ac);
    }
    expect(fired).toBe(200);

    let lostTags = 0;
    for (let i = 0; i < controllers.length; i++) {
      if ((controllers[i].signal as any).tag !== i) lostTags++;
    }
    for (const ac of controllers) {
      ac.signal.dispatchEvent(new Event('abort'));
    }
    expect(lostTags).toBe(0);
    expect(fired).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 10. Ported from Bun: test/js/web/web-globals.test.js
//     (assertions for globals BakeNative owns here)
// ---------------------------------------------------------------------------
describe('Bun web/web-globals.test.js (BakeNative DOMException/Events/Abort globals)', () => {
  it('exists: installs DOMException, Event, EventTarget, AbortController, AbortSignal, CustomEvent', () => {
    const g = createSandbox();
    expect(typeof g.DOMException).toBe('function');
    expect(typeof g.Event).toBe('function');
    expect(typeof g.EventTarget).toBe('function');
    expect(typeof g.AbortController).toBe('function');
    expect(typeof g.AbortSignal).toBe('function');
    expect(typeof g.CustomEvent).toBe('function');

    expect(g.DOMException.name).toBe('DOMException');
    expect(g.Event.name).toBe('Event');
    expect(g.EventTarget.name).toBe('EventTarget');
    expect(g.AbortController.name).toBe('AbortController');
    expect(g.AbortSignal.name).toBe('AbortSignal');
    expect(g.CustomEvent.name).toBe('CustomEvent');
  });

  it('new Event() and new CustomEvent() without a type throw TypeError', () => {
    const { Event, CustomEvent } = createSandbox();
    for (const C of [Event, CustomEvent]) {
      expect(() => new (C as any)()).toThrow(TypeError);
    }
  });

  describe('new.target.prototype', () => {
    function unreadableNewTarget() {
      const newTarget = function () {}.bind(null);
      Object.defineProperty(newTarget, 'prototype', {
        get() {
          throw new Error('prototype getter');
        },
      });
      return newTarget;
    }

    it('reads new.target.prototype once and gives it to the constructed object', () => {
      const { AbortController, CustomEvent, DOMException, Event, EventTarget } = createSandbox();
      const cases: Array<[string, any, any[]]> = [
        ['AbortController', AbortController, []],
        ['CustomEvent', CustomEvent, ['custom']],
        ['DOMException', DOMException, ['message', 'NotFoundError']],
        ['Event', Event, ['event']],
        ['EventTarget', EventTarget, []],
      ];

      for (const [, Constructor, args] of cases) {
        let reads = 0;
        const prototype = Object.create(Constructor.prototype);
        const newTarget = function () {}.bind(null);
        Object.defineProperty(newTarget, 'prototype', {
          get() {
            reads++;
            return prototype;
          },
        });
        const object = Reflect.construct(Constructor, args, newTarget);
        expect({ reads, prototype: Object.getPrototypeOf(object) === prototype }).toEqual({
          reads: 1,
          prototype: true,
        });
      }
    });

    it('AbortController Reflect.construct works even with null-prototype new.target.prototype', () => {
      const { AbortController, AbortSignal } = createSandbox();
      const nullProto = Object.create(null);
      const newTarget = function () {}.bind(null);
      Object.defineProperty(newTarget, 'prototype', { value: nullProto });
      const controller = Reflect.construct(AbortController, [], newTarget);
      expect(Object.getPrototypeOf(controller)).toBe(nullProto);
      const sig = Object.getOwnPropertyDescriptor(AbortController.prototype, 'signal')!.get!.call(controller);
      expect(sig).toBeInstanceOf(AbortSignal);
    });

    it('converts arguments and init-dict getters before reading new.target.prototype on Event, CustomEvent, and DOMException', () => {
      const { CustomEvent, DOMException, Event } = createSandbox();
      const badToString = {
        toString() {
          throw new RangeError('toString');
        },
      };
      const badDict = (prop: string) => ({
        get [prop]() {
          throw new RangeError(prop);
        },
      });

      // Missing required args & bad type ToString throw before new.target.prototype is read
      expect(() => Reflect.construct(Event, [], unreadableNewTarget())).toThrow(TypeError);
      expect(() => Reflect.construct(Event, [badToString], unreadableNewTarget())).toThrow(RangeError);
      expect(() => Reflect.construct(Event, ['ok', 42], unreadableNewTarget())).toThrow(TypeError);
      expect(() => Reflect.construct(Event, ['ok', badDict('bubbles')], unreadableNewTarget())).toThrow(RangeError);
      expect(() => Reflect.construct(Event, ['ok', badDict('cancelable')], unreadableNewTarget())).toThrow(RangeError);
      expect(() => Reflect.construct(Event, ['ok', badDict('composed')], unreadableNewTarget())).toThrow(RangeError);

      expect(() => Reflect.construct(CustomEvent, [], unreadableNewTarget())).toThrow(TypeError);
      expect(() => Reflect.construct(CustomEvent, [badToString], unreadableNewTarget())).toThrow(RangeError);
      expect(() => Reflect.construct(CustomEvent, ['ok', 'bad'], unreadableNewTarget())).toThrow(TypeError);
      expect(() => Reflect.construct(CustomEvent, ['ok', badDict('bubbles')], unreadableNewTarget())).toThrow(
        RangeError,
      );
      expect(() => Reflect.construct(CustomEvent, ['ok', badDict('detail')], unreadableNewTarget())).toThrow(
        RangeError,
      );

      expect(() => Reflect.construct(DOMException, [badToString], unreadableNewTarget())).toThrow(RangeError);
      expect(() => Reflect.construct(DOMException, ['ok', Symbol('n')], unreadableNewTarget())).toThrow(TypeError);
      expect(() => Reflect.construct(DOMException, ['ok', { name: badToString }], unreadableNewTarget())).toThrow(
        RangeError,
      );
      expect(() => Reflect.construct(DOMException, ['ok', badDict('name')], unreadableNewTarget())).toThrow(RangeError);
    });
  });

  it('dispatchEvent skips a listener that is a WebAssembly GC struct object', () => {
    const { Event, EventTarget } = createSandbox();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // (module (type $s (struct (field (mut i32))))
    //   (func (export "mk") (result (ref null $s)) struct.new_default $s))
    const bytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x0a, 0x02, 0x5f, 0x01, 0x7f, 0x01, 0x60, 0x00, 0x01, 0x63,
      0x00, 0x03, 0x02, 0x01, 0x01, 0x07, 0x06, 0x01, 0x02, 0x6d, 0x6b, 0x00, 0x00, 0x0a, 0x07, 0x01, 0x05, 0x00, 0xfb,
      0x01, 0x00, 0x0b,
    ]);
    const listener = WebAssembly.validate(bytes)
      ? (new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as any).mk()
      : Object.create(null);
    const target = new EventTarget();
    let calls = 0;
    target.addEventListener('a', listener);
    target.addEventListener('a', () => calls++);
    target.dispatchEvent(new Event('a'));
    expect(calls).toBe(1);
    errSpy.mockRestore();
  });

  it('event.target is the subclass instance that dispatched the event', () => {
    const { Event, EventTarget } = createSandbox();
    class Target extends EventTarget {
      tag?: number;
    }
    const events = Array.from({ length: 50 }, (_, tag) => {
      const event = new Event('a');
      Object.assign(new Target(), { tag }).dispatchEvent(event);
      return event;
    });
    expect(events.map((it) => [(it.target as Target).tag, it.target instanceof Target])).toEqual(
      events.map((_, tag) => [tag, true]),
    );
  });

  it('reports a non-callable handleEvent as TypeError without throwing or reporting an earlier caught error', () => {
    const { Event, EventTarget } = createSandbox();
    const reported: unknown[] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((err) => {
      reported.push(err);
    });

    try {
      throw new Error('caught');
    } catch {
      // intentionally caught
    }

    const target = new EventTarget();
    target.addEventListener('a', { handleEvent: 1 } as any);
    expect(() => target.dispatchEvent(new Event('a'))).not.toThrow();

    expect(reported.length).toBe(1);
    expect(reported[0]).toBeInstanceOf(TypeError);
    expect((reported[0] as TypeError).message).not.toContain('caught');
    errSpy.mockRestore();
  });

  it('exposes enumerable WebIDL prototype and static methods on Event, CustomEvent, AbortSignal, and AbortController', () => {
    const { AbortController, AbortSignal, CustomEvent, Event } = createSandbox();
    expect(Object.keys(Event.prototype)).toEqual(
      expect.arrayContaining([
        'composedPath',
        'stopPropagation',
        'stopImmediatePropagation',
        'preventDefault',
        'initEvent',
      ]),
    );
    expect(Object.keys(CustomEvent.prototype)).toEqual(expect.arrayContaining(['detail', 'initCustomEvent']));
    expect(Object.keys(AbortSignal.prototype)).toEqual(
      expect.arrayContaining(['aborted', 'reason', 'onabort', 'throwIfAborted']),
    );
    expect(Object.keys(AbortSignal)).toEqual(expect.arrayContaining(['abort', 'timeout', 'any']));
    expect(Object.keys(AbortController.prototype)).toEqual(expect.arrayContaining(['signal', 'abort']));
    expect(AbortSignal.length).toBe(0);
    expect(AbortController.length).toBe(0);
    expect(AbortSignal.abort.length).toBe(0);
    expect(AbortSignal.timeout.length).toBe(1);
    expect(AbortSignal.any.length).toBe(1);
    expect(AbortController.prototype.abort.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 11. Ported from Bun: test/js/node/test/parallel/test-mock-timers-abortsignal-timeout.js
// ---------------------------------------------------------------------------
describe('Bun parallel/test-mock-timers-abortsignal-timeout.js', () => {
  it('AbortSignal.timeout(50) advances with fake timers (49ms false, +1ms true)', () => {
    const { AbortSignal, DOMException } = createSandbox();
    vi.useFakeTimers();
    try {
      const signal = AbortSignal.timeout(50);
      expect(signal.aborted).toBe(false);

      vi.advanceTimersByTime(49);
      expect(signal.aborted).toBe(false);

      vi.advanceTimersByTime(1);
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBeInstanceOf(DOMException);
      expect((signal.reason as any).name).toBe('TimeoutError');
    } finally {
      vi.useRealTimers();
    }
  });
});
