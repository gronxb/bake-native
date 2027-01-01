// The order of the listeners of one event, and what an error of one of them does to the others.
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { buildFlags } from '../../test/build-flags.ts';
import { createEventErrors, createFlow, createHostDispatch, runListeners, safeCheck } from './event-phases.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const element = (id: string) => ({ id });

/** An event at `c` in `b` in `a`. Each element has a prop and a listener of a handle, for both phases. */
function dispatch(act: (name: string, event: any) => void, isInactive?: (error: any) => boolean) {
  const seen: string[] = [];
  const errors = createEventErrors();
  const flow = createFlow();
  const event: any = {
    stop: () => void (flow.stopped = true),
    stopNow: () => void (event.__immediate = flow.stopped = flow.immediate = true),
  };
  const call = (name: string) => {
    seen.push(`${name} ${event.currentTarget.id}${event.eventPhase}`);
    act(name, event);
  };
  const path = ['c', 'b', 'a'].map((id) => ({
    id,
    listeners: new Map(['clickcapture', 'click'].map((type) => [type, new Set([`${type} ${id}`])])),
    refListeners: new Map(['clickcapture', 'click'].map((type) => [type, [() => call(`ref ${type} ${id}`)]])),
  }));
  const root = { dispatchEvent: call };
  const page = {
    runElementListeners: null,
    isInactive,
    errors,
  };
  errors.begin();
  runListeners(page, root, element, event, flow, path, ['click', 'press']);
  let thrown: unknown;
  try {
    errors.end();
  } catch (error) {
    thrown = error;
  }
  return { seen, thrown, flow };
}

const ALL = [
  'clickcapture a a1',
  'ref clickcapture a a1',
  'clickcapture b b1',
  'ref clickcapture b b1',
  'clickcapture c c2',
  'ref clickcapture c c2',
  'click c c2',
  'ref click c c2',
  'click b b3',
  'ref click b b3',
  'click a a3',
  'ref click a a3',
];

test('the listeners run in the order of the DOM, also when each one throws', () => {
  assert.deepEqual(dispatch(() => {}).seen, ALL);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { seen, thrown } = dispatch((name) => {
    throw name;
  });
  assert.deepEqual(seen, ALL);
  assert.equal(thrown, 'clickcapture a', 'the first error leaves');
  expect(log.mock.calls.flat()).toEqual(ALL.slice(1).map((line) => `Uncaught ${line.slice(0, -3)}`));
});

test.each(ALL.map((line) => line.slice(0, -3)))('a stop before a throw counts, in %s', (at) => {
  for (const how of ['stop', 'stopNow']) {
    for (const throws of [false, true]) {
      const { seen } = dispatch((name, event) => {
        if (name !== at) return;
        event[how]();
        if (throws) throw new Error('listener');
      });
      const index = ALL.findIndex((line) => line.startsWith(at));
      // `stopPropagation` lets the other listeners of the same element and phase run.
      const sameStep = (line = '') => line.replace('ref ', '') === ALL[index].replace('ref ', '');
      let end = index + 1;
      while (how === 'stop' && sameStep(ALL[end])) end++;
      assert.deepEqual(seen, ALL.slice(0, end), `${how}, throws: ${throws}`);
    }
  }
});

/** One element with listeners, or none. `change` gets the element in its capture listener of a handle. */
function changeTarget(listeners: Map<string, Set<string>> | undefined, change: (target: any) => void) {
  const ran: string[] = [];
  const errors = createEventErrors();
  const target: any = { id: 'a', listeners };
  const live = (id: string) => [...(target.listeners?.values() ?? [])].some((set) => set.has(id));
  const page = {
    runElementListeners(id: string, name: string) {
      if (id === 'a' && name === 'clickcapture') change(target);
    },
    isInactive: (error: unknown) => error === 'inactive',
    errors,
  };
  const root = {
    dispatchEvent(id: string) {
      if (!live(id)) throw 'inactive';
      ran.push(id);
      if (id === 'first') target.listeners.get('click').delete('second');
    },
  };
  errors.begin();
  runListeners(page, root, element, {}, createFlow(), [target], ['click']);
  errors.end();
  return ran;
}

test('a listener can add, remove and replace the later listeners of its element', () => {
  const click = (...ids: string[]) => new Map([['click', new Set(ids)]]);
  const set = (listeners: unknown) => (target: any) => void (target.listeners = listeners);
  assert.deepEqual(changeTarget(undefined, set(click('new'))), ['new'], 'the first one of the element');
  assert.deepEqual(changeTarget(new Map(), set(click('new'))), ['new']);
  assert.deepEqual(changeTarget(click('old'), set(click('new'))), ['new']);
  assert.deepEqual(changeTarget(click('old'), set(undefined)), []);
  assert.deepEqual(
    changeTarget(click('first', 'second', 'third'), () => {}),
    ['first', 'third'],
    'removed while they run',
  );
});

test('the error of a removed listener is no error', () => {
  const { seen, thrown } = dispatch(
    (name) => {
      if (name === 'click c') throw new Error('inactive');
      if (name === 'click b') throw new Error('real');
    },
    (error) => error.message === 'inactive',
  );
  assert.deepEqual(seen, ALL);
  assert.equal((thrown as Error).message, 'real');
});

test('a listener runs once for an event that has the same type twice or two of its types', () => {
  const ran: string[] = [];
  const page = {
    runElementListeners: (_: string, name: string) => ran.push(`handle ${name}`),
    isInactive: null,
    errors: createEventErrors(),
  };
  const target = {
    id: 'a',
    listeners: new Map(['click', 'press'].map((type) => [type, new Set(['prop'])])),
    refListeners: new Map([['click', [() => ran.push('ref')]]]),
  };
  const root = { dispatchEvent: (name: string) => ran.push(name) };
  runListeners(page, root, element, {}, createFlow(), [target], ['click', 'press', 'click']);
  const handles = ['handle clickcapture', 'handle presscapture'];
  assert.deepEqual(ran, [...handles, 'prop', 'ref', 'handle click', 'handle press']);
});

test('an error that the runner of the handles lets out does not stop the event', () => {
  const ran: string[] = [];
  const errors = createEventErrors();
  const page = {
    isInactive: undefined,
    errors,
    runElementListeners(id: string, name: string) {
      ran.push(`${name} ${id}`);
      throw new Error(ran[0]);
    },
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  errors.begin();
  runListeners(page, null, element, {}, createFlow(), [{ id: 'b' }, { id: 'a' }], ['click']);
  assert.throws(() => errors.end(), { message: 'clickcapture a' });
  assert.deepEqual(ran, ['clickcapture a', 'clickcapture b', 'click b', 'click a']);
});

test('an event in a listener of another one has its own first error, also undefined', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const errors = createEventErrors();
  errors.begin();
  errors.add('outer');
  errors.begin();
  assert.doesNotThrow(() => errors.end());
  errors.begin();
  errors.add(undefined);
  let caught: unknown[] = [];
  try {
    errors.end();
  } catch (error) {
    caught = [error];
  }
  assert.deepEqual(caught, [undefined]);
  assert.equal(errors.open, true);
  assert.throws(
    () => errors.end(),
    (error) => error === 'outer',
  );
  assert.equal(errors.open, false);
  expect(log).not.toHaveBeenCalled();
});

// What a listener can throw, and its line in the log.
const boom = new Error('boom');
const noText = (key: string) => Object.defineProperty({}, key, { get: () => assert.fail('read') });
const THROWN: [string, unknown, string][] = [
  ['an Error', boom, `Uncaught ${boom.stack}`],
  ['a string', 'text', 'Uncaught text'],
  ['undefined', undefined, 'Uncaught undefined'],
  ['an object', { code: 7 }, 'Uncaught [object Object]'],
  ['an object without a prototype', Object.create(null), 'Uncaught [object Object]'],
  ['a stack that throws', noText('stack'), 'Uncaught [object Object]'],
  ['a text that throws', noText('toString'), 'Uncaught [object Object]'],
];

test.each(THROWN)('%s: each error is logged once, and all listeners run', (_, error, line) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { seen, thrown } = dispatch(
    () => {
      throw error;
    },
    safeCheck((e) => String(e.message).includes('inactive')),
  );
  assert.deepEqual(seen, ALL);
  assert.ok(Object.is(thrown, error));
  expect(log.mock.calls).toEqual(ALL.slice(1).map(() => [line]));
  log.mockClear();
  const errors = createEventErrors();
  errors.begin();
  errors.add(error);
  errors.end(true);
  expect(log.mock.calls).toEqual([[line]]);
});

test('a log that throws stops no event', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {
    throw new Error('log');
  });
  const errors = createEventErrors();
  errors.begin();
  errors.add('first');
  errors.add('second');
  errors.end(true);
  assert.equal(errors.open, false);
});

test('the host hands each event to the session, which logs the errors', () => {
  const calls: unknown[] = [];
  const session = {
    logEventErrors: () => calls.push('logs'),
    dispatchFromNative: (...args: unknown[]) => calls.push(args),
  };
  assert.equal(createHostDispatch(session, 'root', 'element', 'media')(5, 'press', 1, 'x'), 2);
  assert.deepEqual(calls, ['logs', ['root', 'element', null, 5, 'press', 1, 'x', 'media']]);
});

test('a mounted app gives the host the answer and its log the error, but not that of a removed listener', async () => {
  const { createElement } = await import('react');
  const { reactRenderer } = await import('../../../react/src/native-reconciler.js');
  const { createMockHost } = await import('./mock-host.js');
  const bn: any = createMockHost();
  for (const [name, value] of Object.entries({ ...buildFlags(), __BAKE_DEV__: false, __bn: bn }))
    vi.stubGlobal(name, value);
  const { mountNative } = await import('../host-runtime.js');
  let error: any = boom;
  const onClick = (event: any) => {
    event.preventDefault();
    throw error;
  };
  const isInactiveListenerError = (e: Error) => String(e.message) === 'inactive';
  mountNative(() => createElement('bake-container', { onClick }), { ...reactRenderer, isInactiveListenerError });
  const press = () => (globalThis as any).__bnDispatch(bn.key(bn.root().children[0]), 'press', 1, '');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  assert.equal(press(), 3);
  expect(log.mock.calls).toEqual([[`Uncaught ${boom.stack}`]]);
  error = new Error('inactive');
  assert.equal(press(), 3);
  assert.equal(log.mock.calls.length, 1);
  error = { message: Object.create(null) };
  assert.equal(press(), 3);
  expect(log.mock.calls.slice(1)).toEqual([['Uncaught [object Object]']]);
});
