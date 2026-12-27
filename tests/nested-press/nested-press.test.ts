// A Pressable inside a Pressable: one press is one event. It goes from the inner element to the
// outer one, as a click does in the DOM, and the inner handler can stop it. React and Octane, with
// the native host stub. web.test.ts presses the same screen in Chromium.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { afterEach, describe, test, vi } from 'vitest';
import { primitiveModule } from '../../packages/octane/test/native-templates.ts';

vi.hoisted(() => Object.assign(globalThis, { __BAKE_TARGET__: 'ios' }));
const { createMockHost, createSignalSession, HANDLER_PRESS, HANDLER_PRESS_STATE } =
  await import('@bake-native/core/host');
const { Pressable, View } = (await import('@bake-native/react')) as any;
const { reactRenderer } = await import('@bake-native/react/renderer');
const { octaneRenderer } = await import('../../packages/octane/src/octane-renderer.js');
const octane = await import(await primitiveModule('ios', '../test/nested-press'));

type Handlers = Record<'outer' | 'outerLong' | 'inner' | 'long' | 'click', ((event: any) => void) | undefined> & {
  /** Disables the inner element. */
  off?: boolean;
  /** Disables the outer element. */
  outerOff?: boolean;
  badge?: boolean;
};

const ReactApp = ({ outer, outerLong, inner, long, click, off, outerOff, badge }: Handlers) =>
  h(
    Pressable,
    { onPress: outer, onLongPress: outerLong, disabled: outerOff },
    badge || click
      ? h(View, { onClick: click, style: { position: 'relative', zIndex: 1 } })
      : h(Pressable, { onPress: inner, onLongPress: long, delayLongPress: 500, disabled: off }),
  );

/** Mounts the screen; `press` sends what a host sends for a press on the inner element. */
function mount(renderer: any, App: any, handlers: Partial<Handlers>) {
  const host: any = createMockHost();
  vi.stubGlobal('__bn', host);
  const signal: any = createSignalSession(host);
  const element = (id: number) => ({ id });
  const classify = (name: string) =>
    /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null;
  const root = renderer.createRoot(
    {
      id: 'native',
      signal,
      events: { classify },
      updates: { classify: () => 'update' },
      getPublicInstance: (_: unknown, id: number) => element(id),
      hasPublicInstance: () => true,
      prepareBatch: (_: unknown, batch: object) => ({
        apply: () => signal.applyBatch(batch, root, element),
        abort() {},
      }),
    },
    { scheduleMicrotask: signal.scheduleAfterCommit },
  );
  signal.setHostContext(root, element);
  const masks = new Map<number, number>();
  const sendMask = host.handlers;
  host.handlers = (handle: number, mask: number) => {
    masks.set(host.key(handle), mask);
    return sendMask(handle, mask);
  };
  root.render(App, handlers);
  const key = () => host.root().children[0].children[0]._key;
  const send = (type: string) => signal.dispatchFromNative(root, element, null, key(), type, 0, '');
  return {
    down: () => send('pressin'),
    up: () => send('pressout'),
    press: () => send('click'),
    tap: () => send('press'),
    /** Whether a host sends a press on the inner element to it, and not to the outer one. */
    takes: (bit: number) => (masks.get(key())! & bit) !== 0,
    render: (next: Partial<Handlers>) => root.render(App, next),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const [name, renderer, App] of [
  ['React', reactRenderer, ReactApp],
  ['Octane', octaneRenderer, octane.App],
] as const) {
  describe(`${name}, a press on the inner element`, () => {
    test('from a badge without a listener reaches its enabled row once and stops at a disabled row', () => {
      const log: string[] = [];
      const props = { outer: () => log.push('outer'), badge: true };
      const screen = mount(renderer, App, props);
      assert.equal(screen.takes(HANDLER_PRESS), false);
      screen.tap();
      assert.deepEqual(log.splice(0), ['outer']);
      screen.render({ ...props, outerOff: true });
      screen.tap();
      assert.deepEqual(log, []);
    });

    test('runs both handlers, the inner one first', () => {
      const log: string[] = [];
      mount(renderer, App, { outer: () => log.push('outer'), inner: () => log.push('inner') }).press();
      assert.deepEqual(log, ['inner', 'outer']);
    });

    test('stays inside when onPress stops it', () => {
      const log: string[] = [];
      const inner = (event: any) => {
        log.push('inner');
        event.stopPropagation();
      };
      mount(renderer, App, { outer: () => log.push('outer'), inner }).press();
      assert.deepEqual(log, ['inner']);
    });

    test('stays inside when onClick stops it', () => {
      const log: string[] = [];
      const click = (event: any) => {
        log.push('click');
        event.stopPropagation();
      };
      mount(renderer, App, { outer: () => log.push('outer'), click }).press();
      assert.deepEqual(log, ['click']);
    });

    test('that became a long press does not press the outer one, and the next press does', () => {
      vi.useFakeTimers();
      const log: string[] = [];
      const long = (event: any) => {
        log.push('long');
        event.stopPropagation();
      };
      const screen = mount(renderer, App, { outer: () => log.push('outer'), inner: () => log.push('inner'), long });
      screen.down();
      vi.advanceTimersByTime(500);
      screen.press();
      assert.deepEqual(log, ['long']);
      screen.down();
      screen.press();
      assert.deepEqual(log, ['long', 'inner', 'outer']);
    });

    test('that became a long press takes only the click of its own lift', () => {
      vi.useFakeTimers();
      const log: string[] = [];
      const screen = mount(renderer, App, { inner: () => log.push('inner'), long: () => log.push('long') });
      const hold = () => {
        screen.down();
        vi.advanceTimersByTime(500);
        screen.up();
      };
      hold();
      vi.advanceTimersByTime(20);
      screen.press();
      assert.deepEqual(log.splice(0), ['long'], 'Android sends the click a little after the end');
      hold();
      vi.advanceTimersByTime(5000);
      screen.press();
      assert.deepEqual(log, ['long', 'inner'], 'lifted outside, then a click of a key or a screen reader');
    });

    test('that is disabled while it is held is no long press, for it and for the outer one', () => {
      vi.useFakeTimers();
      for (const off of [{ off: true }, { outerOff: true }]) {
        const log: string[] = [];
        const handlers = {
          outerLong: () => log.push('outer long'),
          inner: () => log.push('inner'),
          long: () => log.push('long'),
        };
        const screen = mount(renderer, App, handlers);
        screen.down();
        vi.advanceTimersByTime(200);
        screen.render({ ...handlers, ...off });
        vi.advanceTimersByTime(1000);
        screen.up();
        screen.press();
        assert.deepEqual(log, [], JSON.stringify(off));
      }
    });

    test('that became a long press runs both long presses, or only the inner one when it stops it', () => {
      vi.useFakeTimers();
      for (const stops of [false, true]) {
        const log: string[] = [];
        const long = (event: any) => {
          log.push('long');
          if (stops) event.stopPropagation();
        };
        const screen = mount(renderer, App, {
          outer: () => log.push('outer'),
          outerLong: () => log.push('outer long'),
          inner: () => log.push('inner'),
          long,
        });
        screen.down();
        vi.advanceTimersByTime(600);
        screen.press();
        assert.deepEqual(log, stops ? ['long'] : ['long', 'outer long']);
      }
    });

    // As in Chromium 159.0.8154.6: a click on a disabled <button> in a <button> reaches neither.
    test('that is disabled reaches no one, however long it is', () => {
      vi.useFakeTimers();
      const log: string[] = [];
      const handlers = {
        outer: () => log.push('outer'),
        outerLong: () => log.push('outer long'),
        inner: () => log.push('inner'),
        long: () => log.push('long'),
      };
      const screen = mount(renderer, App, { ...handlers, off: true });
      assert.ok(screen.takes(HANDLER_PRESS) && screen.takes(HANDLER_PRESS_STATE));
      screen.down();
      vi.advanceTimersByTime(600);
      screen.press();
      assert.deepEqual(log, []);
      screen.render({ ...handlers, off: false });
      screen.press();
      assert.deepEqual(log, ['inner', 'outer']);
      // One without a listener of its own, disabled after it was mounted.
      screen.render({ outer: handlers.outer, off: false });
      assert.ok(!screen.takes(HANDLER_PRESS));
      screen.render({ outer: handlers.outer, off: true });
      assert.ok(screen.takes(HANDLER_PRESS));
    });

    // On the web a click does not leave a disabled <button>, and React and Octane listen at the root.
    test('in a disabled one reaches no one, however long it is', () => {
      vi.useFakeTimers();
      const log: string[] = [];
      const handlers = { outer: () => log.push('outer'), inner: () => log.push('inner'), long: () => log.push('long') };
      const screen = mount(renderer, App, { ...handlers, outerOff: true });
      screen.press();
      screen.down();
      vi.advanceTimersByTime(600);
      screen.press();
      assert.deepEqual(log, []);
      screen.render({ ...handlers, outerOff: false });
      screen.press();
      assert.deepEqual(log, ['inner', 'outer']);
      const click = mount(renderer, App, { outerOff: true, click: () => log.push('click') });
      click.press();
      assert.deepEqual(log, ['inner', 'outer']);
    });
  });
}
