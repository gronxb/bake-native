// A Pressable inside a Pressable: one press is one event. It goes from the inner element to the
// outer one, as a click does in the DOM, and the inner handler can stop it. React and Octane, with
// the native host stub. web.test.ts presses the same screen in Chromium.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { afterEach, describe, test, vi } from 'vitest';
import { primitiveModule } from '../../packages/octane/test/native-templates.ts';

vi.hoisted(() => Object.assign(globalThis, { __BAKE_TARGET__: 'ios' }));
const { createMockHost, createSignalSession } = await import('@bake-native/core/host');
const { Pressable, View } = (await import('@bake-native/react')) as any;
const { reactRenderer } = await import('@bake-native/react/renderer');
const { octaneRenderer } = await import('../../packages/octane/src/octane-renderer.js');
const octane = await import(await primitiveModule('ios', '../test/nested-press'));

type Handlers = Record<'outer' | 'outerLong' | 'inner' | 'long' | 'click', ((event: any) => void) | undefined>;

const ReactApp = ({ outer, outerLong, inner, long, click }: Handlers) =>
  h(
    Pressable,
    { onPress: outer, onLongPress: outerLong },
    click ? h(View, { onClick: click }) : h(Pressable, { onPress: inner, onLongPress: long, delayLongPress: 500 }),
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
  root.render(App, handlers);
  const key = host.root().children[0].children[0]._key;
  const send = (type: string) => signal.dispatchFromNative(root, element, null, key, type, 0, '');
  return { down: () => send('pressin'), press: () => send('click') };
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
  });
}
