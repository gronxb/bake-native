import { describe, expect, it, vi } from 'vitest';
import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import { BakeEvent, BakeEventTarget, installWebEvents } from './web-events.js';
import { BakeAbortController, BakeAbortSignal, installWebAbort } from './web-abort.js';

function createSandbox() {
  const g: Record<string, any> = {};
  installDOMException(g, { force: true });
  installWebEvents(g, { force: true });
  installWebAbort(g, { force: true });
  return g as {
    DOMException: typeof DOMExceptionPolyfill;
    Event: typeof BakeEvent;
    EventTarget: typeof BakeEventTarget;
    AbortController: typeof BakeAbortController;
    AbortSignal: typeof BakeAbortSignal;
  };
}

function fmt(value: any) {
  const res: Record<string, any> = {};
  for (const key in value) {
    if (key === 'column' || key === 'line' || key === 'sourceURL') continue;
    res[key] = value[key];
  }
  return res;
}

// Ported from Bun's deno/abort/abort-controller.test.ts
describe('BakeAbortController (Deno conformance)', () => {
  it('basicAbortController', () => {
    const { AbortController } = createSandbox();
    const controller = new AbortController();
    expect(controller).toBeTruthy();
    const { signal } = controller;
    expect(signal).toBeTruthy();
    expect(signal.aborted).toBe(false);
    expect(signal.reason).toBeUndefined();
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it('signalCallsOnabort', () => {
    const { AbortController, Event } = createSandbox();
    const controller = new AbortController();
    const { signal } = controller;
    let called = false;
    signal.onabort = (evt: BakeEvent) => {
      expect(evt).toBeInstanceOf(Event);
      expect(evt.type).toBe('abort');
      expect(evt.isTrusted).toBe(true);
      called = true;
    };
    controller.abort();
    expect(called).toBe(true);
  });

  it('signalEventListener', () => {
    const { AbortController } = createSandbox();
    const controller = new AbortController();
    const { signal } = controller;
    let called = false;
    signal.addEventListener('abort', function (this: any, ev: BakeEvent) {
      expect(this).toBe(signal);
      expect(ev.type).toBe('abort');
      expect(ev.target).toBe(signal);
      called = true;
    });
    controller.abort();
    expect(called).toBe(true);
  });

  it('onlyAbortsOnce', () => {
    const { AbortController } = createSandbox();
    const controller = new AbortController();
    const { signal } = controller;
    let called = 0;
    signal.addEventListener('abort', () => called++);
    signal.onabort = () => {
      called++;
    };
    controller.abort('first');
    expect(called).toBe(2);
    expect(signal.reason).toBe('first');
    controller.abort('second');
    expect(called).toBe(2);
    expect(signal.reason).toBe('first');
  });

  it('controllerHasProperToString and signalHasProperToString', () => {
    const { AbortController, AbortSignal } = createSandbox();
    expect(Object.prototype.toString.call(new AbortController())).toBe('[object AbortController]');
    expect(Object.prototype.toString.call(AbortSignal.abort())).toBe('[object AbortSignal]');
  });

  it('abortReason', () => {
    const { AbortSignal } = createSandbox();
    const signal = AbortSignal.abort('hey!');
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('hey!');
  });
});

// Ported from Bun's web/abort/abort.ts
describe('BakeAbortSignal & BakeAbortController (Bun web/abort/abort.ts conformance)', () => {
  it('AbortSignal constructor throws TypeError', () => {
    const { AbortSignal } = createSandbox();
    expect(() => new (AbortSignal as any)()).toThrow(TypeError);
  });

  describe('AbortSignal.abort()', () => {
    const reasons: Array<{ label: string; reason: any }> = [
      { label: 'undefined', reason: undefined },
      { label: 'null', reason: null },
      { label: 'string', reason: 'Aborted!' },
      { label: 'Error', reason: new Error('Aborted!') },
      { label: 'object', reason: { ok: false, error: 'Aborted!' } },
      { label: 'zero', reason: 0 },
      { label: 'empty string', reason: '' },
      { label: 'false', reason: false },
    ];

    for (const { label, reason } of reasons) {
      it(label, () => {
        const { AbortSignal, DOMException, EventTarget } = createSandbox();
        const signal = AbortSignal.abort(reason);
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(signal).toBeInstanceOf(EventTarget);
        expect(signal.aborted).toBe(true);
        if (reason === undefined) {
          expect(signal.reason).toBeInstanceOf(DOMException);
          expect(signal.reason.name).toBe('AbortError');
          expect(signal.reason.code).toBe(20);
        } else {
          expect(signal.reason).toBe(reason);
        }
      });
    }
  });

  describe('AbortSignal.timeout()', () => {
    const valid = [
      { label: '0', timeout: 0 },
      { label: '1', timeout: 1 },
      { label: 'Number.MAX_SAFE_INTEGER', timeout: Number.MAX_SAFE_INTEGER },
      { label: 'fractional 1.9 (truncates to 1)', timeout: 1.9 },
      { label: '-0.5 (truncates to 0)', timeout: -0.5 },
      { label: 'string "5"', timeout: '5' as any },
      { label: 'null (coerces to 0)', timeout: null as any },
    ];

    for (const { label, timeout } of valid) {
      it(`valid: ${label}`, () => {
        const { AbortSignal, EventTarget } = createSandbox();
        const signal = AbortSignal.timeout(timeout);
        expect(signal).toBeInstanceOf(AbortSignal);
        expect(signal).toBeInstanceOf(EventTarget);
        expect(signal.aborted).toBe(false);
        expect(signal.reason).toBeUndefined();
      });
    }

    const invalid = [
      { label: '-1', timeout: -1 },
      { label: 'NaN', timeout: NaN },
      { label: 'Infinity', timeout: Infinity },
      { label: '-Infinity', timeout: -Infinity },
      { label: 'Number.MAX_VALUE', timeout: Number.MAX_VALUE },
      { label: 'Number.MAX_SAFE_INTEGER + 1', timeout: Number.MAX_SAFE_INTEGER + 1 },
      { label: 'undefined', timeout: undefined as any },
      { label: 'Symbol', timeout: Symbol('t') as any },
      { label: 'BigInt', timeout: 10n as any },
    ];

    for (const { label, timeout } of invalid) {
      it(`invalid: ${label}`, () => {
        const { AbortSignal } = createSandbox();
        expect(() => AbortSignal.timeout(timeout)).toThrow(TypeError);
      });
    }

    it('rejects missing argument', () => {
      const { AbortSignal } = createSandbox();
      expect(() => (AbortSignal.timeout as any)()).toThrow(TypeError);
    });

    it('timeout works and fires abort event', async () => {
      const { AbortSignal, Event } = createSandbox();
      const abort = AbortSignal.timeout(1);
      const event = await new Promise<BakeEvent>((resolve) => {
        abort.addEventListener('abort', (e) => resolve(e), { once: true });
      });
      expect(event).toBeInstanceOf(Event);
      expect(event.type).toBe('abort');
      expect(abort.aborted).toBe(true);
    });
  });

  describe('AbortSignal.prototype', () => {
    it('aborted and reason', () => {
      const { AbortSignal } = createSandbox();
      expect(AbortSignal.abort().aborted).toBe(true);
      expect(AbortSignal.timeout(0).aborted).toBe(false);
      expect(AbortSignal.abort().reason).toBeDefined();
      expect(AbortSignal.timeout(0).reason).toBeUndefined();
    });

    it('onabort fires with Event', async () => {
      const { AbortSignal, Event } = createSandbox();
      const signal = AbortSignal.timeout(0);
      expect(signal.onabort).toBeNull();

      let resolveEvent!: (ev: BakeEvent) => void;
      const done = new Promise<BakeEvent>((r) => {
        resolveEvent = r;
      });
      const onabort = (event: BakeEvent) => {
        resolveEvent(event);
      };
      expect(() => {
        signal.onabort = onabort;
      }).not.toThrow();
      expect(signal.onabort).toBe(onabort);

      const ev = await done;
      expect(ev).toBeInstanceOf(Event);
      expect(ev.type).toBe('abort');
    });
  });

  describe('AbortController.prototype', () => {
    it('signal getter returns AbortSignal', () => {
      const { AbortController, AbortSignal } = createSandbox();
      const controller = new AbortController();
      expect(controller.signal).toBeInstanceOf(AbortSignal);
    });

    it('abort() with default and custom reasons', () => {
      const { AbortController, DOMException, Event } = createSandbox();

      const cDefault = new AbortController();
      let ev: BakeEvent | undefined;
      cDefault.signal.onabort = (data: BakeEvent) => {
        ev = data;
      };
      cDefault.abort();
      expect(ev).toBeInstanceOf(Event);
      expect(cDefault.signal.aborted).toBe(true);
      expect(cDefault.signal.reason).toBeInstanceOf(DOMException);
      expect(cDefault.signal.reason.name).toBe('AbortError');
      expect(cDefault.signal.reason.message).toBe('The operation was aborted.');
      expect(cDefault.signal.reason.code).toBe(20);

      const cStr = new AbortController();
      cStr.abort('custom reason');
      expect(cStr.signal.reason).toBe('custom reason');

      const customDomErr = new DOMException('custom dom', 'AbortError');
      const cDom = new AbortController();
      cDom.abort(customDomErr);
      expect(cDom.signal.reason).toBe(customDomErr);
    });
  });
});

// Ported from Bun's web/abort/abort.test.ts
describe('BakeAbortSignal (Bun web/abort/abort.test.ts & WPT conformance)', () => {
  it('AbortSignal.any() rejects non-AbortSignal element without wiring sources', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const c = new AbortController();
    expect(() => AbortSignal.any([c.signal, 1 as any])).toThrow(TypeError);
    expect(() => AbortSignal.any([AbortSignal.abort(), 1 as any])).toThrow(TypeError);
    expect(() => (AbortSignal.any as any)()).toThrow(TypeError);
    expect(() => AbortSignal.any(null as any)).toThrow(TypeError);
    expect(() => AbortSignal.any({} as any)).toThrow(TypeError);
    expect(() => AbortSignal.any(123 as any)).toThrow(TypeError);
  });

  it('AbortSignal.any() fires abort event for first aborted source', async () => {
    const { AbortController, AbortSignal } = createSandbox();

    async function testAny(signalToAbort: number) {
      const a = new AbortController();
      const b = new AbortController();
      const signal = AbortSignal.any([a.signal, b.signal]);

      let fired = false;
      signal.addEventListener('abort', () => {
        fired = true;
      });

      if (signalToAbort) {
        b.abort('from-b');
      } else {
        a.abort('from-a');
      }

      expect(fired).toBe(true);
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe(signalToAbort ? 'from-b' : 'from-a');
    }

    await testAny(0);
    await testAny(1);
  });

  it('.signal.reason is a DOMException matching fmt() for abort and timeout', async () => {
    const { AbortController, AbortSignal, DOMException } = createSandbox();
    const ac = new AbortController();
    ac.abort();
    expect(ac.signal.reason).toBeInstanceOf(DOMException);
    expect(fmt(ac.signal.reason)).toEqual(fmt(new DOMException('The operation was aborted.', 'AbortError')));
    expect(ac.signal.reason.code).toBe(20);

    const timed = AbortSignal.timeout(0);
    await new Promise((r) => setTimeout(r, 15));
    expect(timed.aborted).toBe(true);
    expect(timed.reason).toBeInstanceOf(DOMException);
    expect(fmt(timed.reason)).toEqual(fmt(new DOMException('The operation timed out.', 'TimeoutError')));
    expect(timed.reason.code).toBe(23);
  });

  it('AbortSignal.timeout with equal deadlines fires in creation order alongside setTimeout', async () => {
    const { AbortSignal } = createSandbox();
    const order: Array<number | string> = [];
    let remaining = 7;
    let doneResolve!: () => void;
    const done = new Promise<void>((r) => {
      doneResolve = r;
    });
    const tick = (v: number | string) => {
      order.push(v);
      if (--remaining === 0) doneResolve();
    };
    for (let i = 0; i < 6; i++) {
      const s = AbortSignal.timeout(5);
      s.onabort = () => tick(i);
    }
    setTimeout(() => tick('t'), 5);
    await done;
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 't']);
  });

  describe('AbortSignal.timeout() still fires after its observers go away', () => {
    function fence(AbortSignal: typeof BakeAbortSignal, ms: number): Promise<void> {
      const signal = AbortSignal.timeout(ms);
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    }

    function summarize(signal: BakeAbortSignal) {
      return { aborted: signal.aborted, reason: (signal.reason as any)?.name };
    }

    const cases: Array<[string, (signal: BakeAbortSignal, AbortController: typeof BakeAbortController) => void]> = [
      [
        'an abort listener was added and removed',
        (signal) => {
          const listener = () => {};
          signal.addEventListener('abort', listener);
          signal.removeEventListener('abort', listener);
        },
      ],
      [
        'onabort was set and cleared',
        (signal) => {
          signal.onabort = () => {};
          signal.onabort = null;
        },
      ],
      [
        "its abort listener was removed through the listener's { signal } option",
        (signal, AbortController) => {
          const controller = new AbortController();
          signal.addEventListener('abort', () => {}, { signal: controller.signal });
          controller.abort();
        },
      ],
      [
        'a listener for an unrelated event type was added',
        (signal) => {
          signal.addEventListener('unrelated', () => {});
        },
      ],
    ];

    for (const [label, apply] of cases) {
      it(`after ${label}`, async () => {
        const { AbortController, AbortSignal } = createSandbox();
        const signal = AbortSignal.timeout(1);
        apply(signal, AbortController);
        await fence(AbortSignal, 20);
        expect(summarize(signal)).toEqual({ aborted: true, reason: 'TimeoutError' });
      });
    }

    it('consumers attached after listener churn still see the abort and throwIfAborted throws exact reason', async () => {
      const { AbortSignal } = createSandbox();
      const signal = AbortSignal.timeout(1);
      const listener = () => {};
      signal.addEventListener('abort', listener);
      signal.removeEventListener('abort', listener);

      const events: string[] = [];
      signal.addEventListener('abort', (event) => events.push(event.type));
      const dependent = AbortSignal.any([signal]);
      await fence(AbortSignal, 20);

      let thrown: any;
      try {
        signal.throwIfAborted();
      } catch (error) {
        thrown = error;
      }
      expect({ events, dependent: summarize(dependent), thrown: thrown?.name }).toEqual({
        events: ['abort'],
        dependent: { aborted: true, reason: 'TimeoutError' },
        thrown: 'TimeoutError',
      });
      expect(thrown).toBe(signal.reason);
    });
  });

  it('a listener added to a dependent signal while its source is aborting is called', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const controller = new AbortController();
    const dependents = Array.from({ length: 10 }, () => AbortSignal.any([controller.signal]));
    let called = 0;

    controller.signal.onabort = () => {
      for (const dep of dependents) {
        expect(dep.aborted).toBe(true);
        expect(dep.reason).toBe(controller.signal.reason);
        dep.addEventListener('abort', () => called++);
      }
    };

    controller.abort('cascade');
    expect(called).toBe(10);
  });

  it('dependent signal still notifies its listeners when source abort listener throws', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const controller = new AbortController();
    const dependent = AbortSignal.any([controller.signal]);
    const log: string[] = [];

    controller.signal.addEventListener('abort', () => {
      log.push('source-1');
      throw new Error('source failure');
    });
    controller.signal.addEventListener('abort', () => log.push('source-2'));
    dependent.onabort = () => log.push('dependent');

    controller.abort();
    expect(log).toEqual(['source-1', 'source-2', 'dependent']);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });
});

describe('WHATWG AbortSignal & AbortController edge cases', () => {
  it('onabort preserves HTML EventHandler registration order', () => {
    const { AbortController } = createSandbox();

    // Register in order: listener1, onabort, listener2
    const c1 = new AbortController();
    const order1: string[] = [];
    c1.signal.addEventListener('abort', () => order1.push('l1'));
    c1.signal.onabort = () => order1.push('onabort-original');
    c1.signal.addEventListener('abort', () => order1.push('l2'));
    // Replacing an active onabort keeps its original slot
    c1.signal.onabort = () => order1.push('onabort-replaced');
    c1.abort();
    expect(order1).toEqual(['l1', 'onabort-replaced', 'l2']);

    // Clearing onabort (null) removes its slot; setting it again appends to end
    const c2 = new AbortController();
    const order2: string[] = [];
    c2.signal.addEventListener('abort', () => order2.push('l1'));
    c2.signal.onabort = () => order2.push('removed');
    c2.signal.addEventListener('abort', () => order2.push('l2'));
    c2.signal.onabort = null;
    c2.signal.onabort = () => order2.push('re-added');
    c2.abort();
    expect(order2).toEqual(['l1', 'l2', 're-added']);

    // Non-object primitives reset onabort to null; non-null objects are retained per [LegacyTreatNonObjectAsNull]
    const c3 = new AbortController();
    c3.signal.onabort = () => {};
    (c3.signal as any).onabort = 'not a function';
    expect(c3.signal.onabort).toBeNull();

    const c4 = new AbortController();
    const objHandler = { handleEvent: vi.fn() };
    const order4: string[] = [];
    c4.signal.addEventListener('abort', () => order4.push('l1'));
    (c4.signal as any).onabort = objHandler;
    c4.signal.addEventListener('abort', () => order4.push('l2'));
    expect(c4.signal.onabort).toBe(objHandler);
    c4.abort();
    expect(objHandler.handleEvent).not.toHaveBeenCalled();
    expect(order4).toEqual(['l1', 'l2']);
  });

  it('throwIfAborted handles non-aborted and falsy reasons', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const c = new AbortController();
    expect(() => c.signal.throwIfAborted()).not.toThrow();

    for (const reason of [null, 0, '', false, 'stop']) {
      const s = AbortSignal.abort(reason);
      let caught: any = Symbol('unset');
      try {
        s.throwIfAborted();
      } catch (e) {
        caught = e;
      }
      expect(caught).toBe(reason);
    }
  });

  it('AbortSignal.any handles empty, already-aborted, duplicates, generators, and nesting', () => {
    const { AbortController, AbortSignal } = createSandbox();

    // Empty iterable -> non-aborted
    const empty = AbortSignal.any([]);
    expect(empty.aborted).toBe(false);
    expect(empty.reason).toBeUndefined();

    // Picks FIRST already-aborted reason
    const pre = AbortSignal.any([
      new AbortController().signal,
      AbortSignal.abort('first-aborted'),
      AbortSignal.abort('second-aborted'),
    ]);
    expect(pre.aborted).toBe(true);
    expect(pre.reason).toBe('first-aborted');

    // Duplicate signals fire only once
    const dupCtrl = new AbortController();
    const dup = AbortSignal.any([dupCtrl.signal, dupCtrl.signal]);
    let dupCount = 0;
    dup.addEventListener('abort', () => dupCount++);
    dupCtrl.abort('once');
    expect(dupCount).toBe(1);
    expect(dup.reason).toBe('once');

    // Custom generator & nested AbortSignal.any()
    const a = new AbortController();
    const b = new AbortController();
    const c = new AbortController();
    const inner = AbortSignal.any(new Set([a.signal, b.signal]));
    function* gen() {
      yield inner;
      yield c.signal;
    }
    const outer = AbortSignal.any(gen());
    const events: string[] = [];
    a.signal.addEventListener('abort', () => events.push('a'));
    inner.addEventListener('abort', () => events.push('inner'));
    outer.addEventListener('abort', () => events.push('outer'));

    a.abort('root');
    b.abort('ignored-b');
    c.abort('ignored-c');

    expect(events).toEqual(['a', 'inner', 'outer']);
    expect(inner.aborted).toBe(true);
    expect(inner.reason).toBe('root');
    expect(outer.aborted).toBe(true);
    expect(outer.reason).toBe('root');
  });

  it('enforces WeakMap brand checking on AbortController and AbortSignal prototypes and Object.create spoofs', () => {
    const { AbortController, AbortSignal, EventTarget } = createSandbox();
    const controller = new AbortController();
    const signal = controller.signal;

    expect(Object.getOwnPropertySymbols(controller)).toEqual([]);
    expect(Object.getOwnPropertySymbols(signal)).toEqual([]);

    for (const fake of [{}, Object.create(controller), Object.create(signal)]) {
      expect(() => Object.getOwnPropertyDescriptor(AbortController.prototype, 'signal')!.get!.call(fake)).toThrow(
        TypeError,
      );
      expect(() => AbortController.prototype.abort.call(fake)).toThrow(TypeError);
      expect(() => Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')!.get!.call(fake)).toThrow(
        TypeError,
      );
      expect(() => Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')!.get!.call(fake)).toThrow(
        TypeError,
      );
      expect(() => Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'onabort')!.get!.call(fake)).toThrow(
        TypeError,
      );
      expect(() => Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'onabort')!.set!.call(fake, null)).toThrow(
        TypeError,
      );
      expect(() => AbortSignal.prototype.throwIfAborted.call(fake)).toThrow(TypeError);
    }

    const spoofedSignal = Object.create(signal);
    expect(() => AbortSignal.any([spoofedSignal])).toThrow(TypeError);
    const target = new EventTarget();
    expect(() => target.addEventListener('x', null, { signal: spoofedSignal })).toThrow(TypeError);
  });

  it('AbortSignal.any rejects primitive strings/values and stays atomic on mid-sequence failure', () => {
    const { AbortController, AbortSignal } = createSandbox();

    // Primitives including empty/non-empty strings must throw TypeError before iterating
    for (const primitive of ['', 'abc', 0, 42, true, false, Symbol('s'), null, undefined]) {
      expect(() => AbortSignal.any(primitive as any)).toThrow(TypeError);
    }

    // Atomicity: throwing mid-sequence leaves earlier valid signal with zero wired dependents
    const c = new AbortController();
    expect(() => AbortSignal.any([c.signal, 1 as any])).toThrow(TypeError);

    function* throwingIterable() {
      yield c.signal;
      throw new RangeError('boom');
    }
    expect(() => AbortSignal.any(throwingIterable() as any)).toThrow(RangeError);

    // Aborting c still works cleanly with no stray listeners or errors
    const onAbort = vi.fn();
    c.signal.addEventListener('abort', onAbort);
    c.abort('clean');
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(c.signal.reason).toBe('clean');
  });

  it('dependent listener throwing still aborts sibling dependents', () => {
    const { AbortController, AbortSignal } = createSandbox();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = new AbortController();
    const dep1 = AbortSignal.any([c.signal]);
    const dep2 = AbortSignal.any([c.signal]);
    const calls: string[] = [];

    dep1.addEventListener('abort', () => {
      calls.push('dep1');
      throw new Error('dep1 failure');
    });
    dep2.addEventListener('abort', () => {
      calls.push('dep2');
    });

    c.abort('shared');
    expect(calls).toEqual(['dep1', 'dep2']);
    expect(dep1.aborted).toBe(true);
    expect(dep2.aborted).toBe(true);
    expect(dep2.reason).toBe('shared');
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it('static abort(), timeout(), and any() ignore subclass `this` and work when detached', () => {
    const { AbortSignal } = createSandbox();
    class SubSignal extends (AbortSignal as any) {}

    const sAbort = SubSignal.abort('r');
    expect(sAbort).toBeInstanceOf(AbortSignal);
    expect(sAbort).not.toBeInstanceOf(SubSignal);

    const sTimeout = SubSignal.timeout(50);
    expect(sTimeout).toBeInstanceOf(AbortSignal);
    expect(sTimeout).not.toBeInstanceOf(SubSignal);

    const sAny = SubSignal.any([]);
    expect(sAny).toBeInstanceOf(AbortSignal);
    expect(sAny).not.toBeInstanceOf(SubSignal);

    // Detached static methods on a custom sandbox retain g.DOMException and g.setTimeout
    class CustomDOMException extends Error {
      constructor(message: string, name: string) {
        super(message);
        this.name = name;
      }
    }
    let scheduledFn: (() => void) | null = null;
    const g: Record<string, any> = {
      DOMException: CustomDOMException,
      setTimeout: (fn: () => void) => {
        scheduledFn = fn;
        return { ref: vi.fn(), unref: vi.fn() };
      },
      clearTimeout: vi.fn(),
    };
    installWebAbort(g, { force: true });
    const { abort, timeout, any } = g.AbortSignal;

    const detachedAbort = abort();
    expect(detachedAbort).toBeInstanceOf(g.AbortSignal);
    expect(detachedAbort.reason).toBeInstanceOf(CustomDOMException);
    expect(detachedAbort.reason.name).toBe('AbortError');

    const detachedTimeout = timeout(25);
    expect(detachedTimeout).toBeInstanceOf(g.AbortSignal);
    expect(detachedTimeout.aborted).toBe(false);
    expect(scheduledFn).toBeTypeOf('function');
    scheduledFn!();
    expect(detachedTimeout.aborted).toBe(true);
    expect(detachedTimeout.reason).toBeInstanceOf(CustomDOMException);
    expect(detachedTimeout.reason.name).toBe('TimeoutError');

    const detachedAny = any([detachedAbort]);
    expect(detachedAny).toBeInstanceOf(g.AbortSignal);
    expect(detachedAny.aborted).toBe(true);
    expect(detachedAny.reason).toBe(detachedAbort.reason);
  });

  it('AbortSignal.timeout() unrefs unobserved timers and refs them while observed', () => {
    const handles: Array<{ ref: ReturnType<typeof vi.fn>; unref: ReturnType<typeof vi.fn>; cb: () => void }> = [];
    const g: Record<string, any> = {
      setTimeout: (cb: () => void) => {
        const handle = { ref: vi.fn(), unref: vi.fn(), cb };
        handles.push(handle);
        return handle;
      },
      clearTimeout: vi.fn(),
    };
    installDOMException(g, { force: true });
    installWebEvents(g, { force: true });
    installWebAbort(g, { force: true });

    // 1. Unobserved timeout immediately calls unref()
    const s1 = g.AbortSignal.timeout(60_000);
    expect(handles.length).toBe(1);
    const h1 = handles[0];
    expect(h1.unref).toHaveBeenCalledTimes(1);
    expect(h1.ref).toHaveBeenCalledTimes(0);

    // Unrelated event listener does NOT ref the timer
    s1.addEventListener('unrelated', () => {});
    expect(h1.ref).toHaveBeenCalledTimes(0);

    // Adding an abort listener refs the timer; removing it unrefs again
    const listener = () => {};
    s1.addEventListener('abort', listener);
    expect(h1.ref).toHaveBeenCalledTimes(1);
    s1.removeEventListener('abort', listener);
    expect(h1.unref).toHaveBeenCalledTimes(2);

    // Setting onabort refs the timer; clearing unrefs again
    s1.onabort = () => {};
    expect(h1.ref).toHaveBeenCalledTimes(2);
    s1.onabort = null;
    expect(h1.unref).toHaveBeenCalledTimes(3);

    // Internal abort algorithm (EventTarget addEventListener { signal }) refs and unrefs
    const target = new g.EventTarget();
    const tFn = () => {};
    target.addEventListener('ping', tFn, { signal: s1 });
    expect(h1.ref).toHaveBeenCalledTimes(3);
    target.removeEventListener('ping', tFn);
    expect(h1.unref).toHaveBeenCalledTimes(4);

    // Dependent AbortSignal.any([s1, c.signal]) propagates ref/unref and unrefs when sibling aborts
    const c = new g.AbortController();
    const dep = g.AbortSignal.any([s1, c.signal]);
    expect(h1.ref).toHaveBeenCalledTimes(3);
    dep.addEventListener('abort', () => {});
    expect(h1.ref).toHaveBeenCalledTimes(4);
    c.abort('sibling');
    expect(h1.unref).toHaveBeenCalledTimes(5);
  });

  it('installWebAbort preserves existing globals including DOMException and EventTarget even with force: true', () => {
    class ExistingDOMException extends Error {
      constructor(message: string, name: string) {
        super(message);
        this.name = name;
      }
    }
    const existingController = class MyAbortController {};
    const existingEvent = class MyEvent {};
    const existingTarget = class MyEventTarget {};
    const g: Record<string, any> = {
      DOMException: ExistingDOMException,
      Event: existingEvent,
      EventTarget: existingTarget,
      AbortController: existingController,
    };

    installWebAbort(g);
    expect(g.AbortController).toBe(existingController);
    expect(g.AbortSignal.prototype).toBe(BakeAbortSignal.prototype);
    expect(g.DOMException).toBe(ExistingDOMException);
    expect(g.Event).toBe(existingEvent);
    expect(g.EventTarget).toBe(existingTarget);

    // force: true replaces AbortController/AbortSignal but does NOT clobber DOMException/Event/EventTarget
    installWebAbort(g, { force: true });
    expect(g.AbortController.prototype).toBe(BakeAbortController.prototype);
    expect(g.DOMException).toBe(ExistingDOMException);
    expect(g.Event).toBe(existingEvent);
    expect(g.EventTarget).toBe(existingTarget);

    // Errors created by the installed AbortController use ExistingDOMException
    const ac = new g.AbortController();
    ac.abort();
    expect(ac.signal.reason).toBeInstanceOf(ExistingDOMException);
    expect(ac.signal.reason.name).toBe('AbortError');

    // Empty global still gets missing prerequisites installed
    const empty: Record<string, any> = {};
    installWebAbort(empty);
    expect(empty.DOMException).toBe(DOMExceptionPolyfill);
    expect(empty.EventTarget.prototype).toBe(BakeEventTarget.prototype);
    expect(empty.AbortSignal.prototype).toBe(BakeAbortSignal.prototype);
    expect(empty.AbortController.prototype).toBe(BakeAbortController.prototype);
  });
});
