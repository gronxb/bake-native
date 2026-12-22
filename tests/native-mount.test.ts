import { expect, test, vi, beforeEach, afterEach, describe } from 'vitest';
import { createElement, useEffect, useLayoutEffect } from 'react';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createMockHost } from '../packages/core/src/signal/mock-host.js';

// pnpm may install a different peer instance at the workspace root. Hooks must
// use exactly the same universal runtime as the adapter under test.
const requireAdapter = createRequire(new URL('../packages/octane/src/octane-renderer.js', import.meta.url));
const {
  useEffect: octaneEffect,
  useLayoutEffect: octaneLayoutEffect,
  defineUniversalComponent,
  universalPlan,
  universalValue,
}: typeof import('octane/universal/native') = await import(
  pathToFileURL(requireAdapter.resolve('octane/universal/native')).href
);
const env = globalThis as any;
const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['onClick', 0]] });
const timers = new Map<number, () => void>();
let nextId = 0;

beforeEach(() => {
  vi.resetModules();
  for (const name of [
    'DIALOGS',

    'HOST_TEMPLATES',
    'CANVAS',
    'MEDIA',
    'PAGE_ELEMENTS',
    'PHASE_TIMINGS',
    'POPOVER',
    'VISIBILITY',
    'WEB_CRYPTO',
    'WEB_FETCH',
    'DIRECT',
  ])
    vi.stubGlobal('__BAKE_' + name + '__', false);
  vi.stubGlobal('__bakeElement', undefined);
  vi.stubGlobal('__bakeFinishReactCommit', vi.fn());
  vi.stubGlobal('__bnHostEvent', undefined);
  vi.stubGlobal('__bakeHostListeners', undefined);
  vi.stubGlobal('__BAKE_ELEMENT_API__', true);
  vi.stubGlobal('__BAKE_VIEW_REF__', true);
  vi.stubGlobal('__bn', { ...createMockHost(), translate: vi.fn(() => true) });
  for (const [set, clear] of [
    ['setTimeout', 'clearTimeout'],
    ['setInterval', 'clearInterval'],
    ['requestAnimationFrame', 'cancelAnimationFrame'],
  ]) {
    vi.stubGlobal(set, (fn: () => void) => {
      timers.set(++nextId, fn);
      return nextId;
    });
    vi.stubGlobal(clear, (id: number) => timers.delete(id));
  }
});
afterEach(() => {
  env.__bakeUnmount?.();
  timers.clear();
  vi.unstubAllGlobals();
});

for (const renderer of ['react', 'octane', 'vanilla'])
  describe(renderer, () => {
    async function start(effects = () => {}, cleanups: Array<() => void> = []) {
      let target: any;
      const hit = vi.fn((event: any) => {
        target = event.target;
      });
      const { mount } =
        renderer === 'vanilla'
          ? await import('../examples/vanilla/src/mount.native.js')
          : renderer === 'react'
            ? await import('../packages/react/src/renderer.js')
            : await import('../packages/octane/src/renderer.js');
      const app =
        renderer === 'vanilla'
          ? ({ add, onCleanup }: any) => {
              for (const cleanup of cleanups) onCleanup(cleanup);
              add(null, 'bake-container', {}, { click: hit });
            }
          : renderer === 'react'
            ? () => {
                effects();
                return createElement('bake-container', { onClick: hit });
              }
            : defineUniversalComponent('native', () => {
                effects();
                return universalValue(plan, [hit]);
              });
      const handle = mount(app);
      const root = env.__bakeRoot;
      const release = renderer === 'vanilla' ? null : vi.spyOn(root.lifetime, 'dispose');
      const node = env.__bn.root().children.at(-1);
      expect(node).toBeDefined();
      return {
        handle,
        release,
        node,
        hit,
        target: () => target,
        click: () => env.__bnDispatch(node._key, 'click', 0, '{}'),
      };
    }

    const layout = renderer === 'react' ? useLayoutEffect : octaneLayoutEffect;
    const passive = renderer === 'react' ? useEffect : octaneEffect;

    test('a throwing first cleanup does not prevent the second', async () => {
      const calls: string[] = [];
      const errors: string[] = [];
      vi.stubGlobal('__bakeReportError', ({ message }: any) => errors.push(message));
      const first = () => {
        calls.push('first');
        throw Error('first failure');
      };
      const second = () => {
        calls.push('second');
      };
      await start(() => {
        passive(() => first, []);
        passive(() => second, []);
      }, [first, second]);
      await new Promise((resolve) => setImmediate(resolve));
      try {
        env.__bakeUnmount();
      } catch (error) {
        errors.push((error as Error).message);
      }
      expect(calls).toEqual(['first', 'second']);
      expect(errors).toContain('first failure');
      expect(env.__bakeRoot).toBeNull();
    });

    if (renderer !== 'vanilla') {
      test('host teardown finishes layout and passive effects without a native write', async () => {
        const mounted = vi.fn();
        const widths: number[] = [];
        env.__bn.rect = () => ({ x: 5, y: 6, width: 107, height: 32 });
        const layoutCleanup = vi.fn();
        const passiveCleanup = vi.fn();
        let ref: any;
        const app = await start(() => {
          layout(() => {
            mounted('layout');
            return () => {
              widths.push(ref.getBoundingClientRect().width);
              layoutCleanup();
              writeRef(ref);
            };
          }, []);
          passive(() => {
            mounted('passive');
            return () => {
              passiveCleanup();
              writeRef(ref);
            };
          }, []);
        });
        await new Promise((resolve) => setImmediate(resolve));
        app.click();
        ref = app.target();
        expect(ref).toBeDefined();
        // Prime the cached fast path before the session closes.
        writeRef(ref);
        expect(app.node.focused).toBe(true);
        expect(app.node.scrollY).toBe(3);
        expect(app.node.directOpacity).toBe(0.25);
        expect(env.__bn.translate).toHaveBeenCalledTimes(1);
        expect(mounted.mock.calls).toEqual([['layout'], ['passive']]);
        expect(layoutCleanup).not.toHaveBeenCalled();
        expect(passiveCleanup).not.toHaveBeenCalled();
        const check = watchWrites();
        env.__bakeUnmount();
        expect(layoutCleanup).toHaveBeenCalledTimes(1);
        expect(widths).toEqual([107]);
        expect(passiveCleanup).toHaveBeenCalledTimes(1);
        check();
      });

      test('an effect releases its own timer and host subscription', async () => {
        const { host } = await import('../packages/core/src/native.js');
        const receive = vi.fn();
        const app = await start(() =>
          passive(() => {
            const off = host.on('message', receive);
            const id = setInterval(receive, 1000);
            return () => {
              off();
              clearInterval(id);
            };
          }, []),
        );
        await new Promise((resolve) => setImmediate(resolve));
        env.__bakeHostEvent('message', 42);
        expect(receive).toHaveBeenCalledWith(42);
        expect(timers.size).toBeGreaterThan(0);
        app.handle.unmount();
        env.__bakeHostEvent('message', 43);
        expect(timers.size).toBe(0);
        expect(receive).toHaveBeenCalledTimes(1);
      });
    }

    function writeRef(ref: any) {
      ref.focus();
      ref.scrollTo(2, 3);
      const view = env.__bakeViewRefs.ref(ref);
      view.setOpacity(0.25);
      view.setTransform(10, 20);
    }
    function watchWrites() {
      const spies = ['focus', 'scrollTo', 'translate', 'opacity', 'commit'].map((name) =>
        vi.spyOn(env.__bn, name).mockClear(),
      );
      return () => {
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      };
    }

    test.each(['twice', 'then host', 'host first'])('unmount %s', async (order) => {
      const { handle, release, node } = await start();
      const before = env.__bn._stats.commits;
      env.__bakeFinishReactCommit.mockClear();
      if (order === 'host first') env.__bakeUnmount();
      handle.unmount();
      if (order === 'then host') env.__bakeUnmount();
      else handle.unmount();
      if (release) expect(release).toHaveBeenCalledTimes(1);
      const hostFirst = order === 'host first';
      expect(env.__bakeRoot).toBeNull();
      expect(env.__bn._stats.commits - before).toBe(hostFirst ? 0 : 1);
      if (renderer === 'react') expect(env.__bakeFinishReactCommit).toHaveBeenCalledTimes(hostFirst ? 0 : 1);
      expect(env.__bn.root().children).toEqual(hostFirst ? [node] : []);
    });
    test('a reload leaves only the replacement live', async () => {
      const old = await start();
      const dispatch = env.__bnDispatch;
      env.__bakeUnmount();
      // The host discards both the document and its runtime.
      vi.resetModules();
      vi.stubGlobal('__bakeElement', undefined);
      vi.stubGlobal('__bn', createMockHost());
      const next = await start();
      old.handle.unmount();
      dispatch(old.node._key, 'click', 0, '{}');
      next.click();
      if (old.release) expect(old.release).toHaveBeenCalledTimes(1);
      expect(old.hit).not.toHaveBeenCalled();
      expect(next.hit).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toEqual([next.node]);
    });
    test('rejects a second mount without disturbing the live root', async () => {
      const first = await start();
      await expect(start()).rejects.toThrow(/already mounted/);
      first.click();
      expect(first.hit).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toEqual([first.node]);
    });
    test('a dev update rerenders through the existing handle', async () => {
      vi.stubGlobal('__BAKE_DEV__', true);
      const first = await start();
      const updated = await start();
      expect(updated.handle).toBe(first.handle);
      updated.click();
      expect(updated.hit).toHaveBeenCalledTimes(1);
      expect(first.hit).not.toHaveBeenCalled();
      expect(env.__bn.root().children).toEqual([updated.node]);
    });
    test('an old ref cannot write to a replacement with the same id', async () => {
      const old = await start();
      old.click();
      const ref = old.target();
      const id = ref.id;
      writeRef(ref);
      expect(env.__bn.translate).toHaveBeenCalledTimes(1);
      old.handle.unmount();
      const next = await start();
      next.click();
      expect(next.target().id).toBe(id);
      expect(next.target()).not.toBe(ref);
      next.target().focus();
      expect(next.target().ownerDocument.activeElement).toBe(next.target());
      const check = watchWrites();
      writeRef(ref);
      check();
      expect(next.target().ownerDocument.activeElement).toBe(next.target());
      writeRef(next.target());
      expect(env.__bn.translate).toHaveBeenCalledTimes(1);
      expect(next.node.focused).toBe(true);
      expect(next.node.scrollY).toBe(3);
      expect(next.node.directOpacity).toBe(0.25);
    });
    test('late dispatch and props are inert but an uncleared app timer still fires', async () => {
      vi.stubGlobal('__bakeInitialProps', { title: 'late' });
      const { handle, hit, node } = await start();
      const dispatch = env.__bnDispatch;
      const delayed = vi.fn();
      setTimeout(delayed, 1);
      handle.unmount();
      const check = watchWrites();
      dispatch(node._key, 'click', 0, '{}');
      for (const callback of [...timers.values()]) callback();
      check();
      expect(hit).not.toHaveBeenCalled();
      expect(delayed).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toHaveLength(0);
    });
  });

test('cleanup can stop a recorder, unsubscribe and start another subscription', async () => {
  const onLevel = vi.fn();
  const stop = vi.fn(async () => true);
  vi.stubGlobal('__bnModules', { Recorder: { onLevel, stop } });
  const { host, NativeModuleRegistry } = await import('../packages/core/src/native.js');
  const recorder = NativeModuleRegistry.getEnforcing('Recorder');
  const { mountNative } = await import('../packages/core/src/host-runtime.js');
  const off = recorder.onLevel(() => {});
  const createRoot = () => ({
    render() {},
    dispose() {
      off();
      recorder.stop().catch(() => {});
      recorder.onLevel(() => {})();
      const remove = host.on('late', () => {});
      expect(env.__bakeHostListeners.get('late').size).toBe(1);
      remove();
    },
  });
  mountNative(() => {}, { createRoot });
  env.__bakeUnmount();
  expect(onLevel.mock.calls).toEqual([[true], [false], [true], [false]]);
  expect(stop).toHaveBeenCalledTimes(1);
});

test('ordinary removal detaches listeners, containment and focus without unmounting', async () => {
  const { mount } = await import('../examples/vanilla/src/mount.native.js');
  let removed: any;
  let child: any;
  const listener = vi.fn();
  mount(({ add, remove }: any) => {
    const parent = add(
      null,
      'bake-container',
      {},
      {
        click: (event: any) => {
          removed = event.currentTarget;
          child = event.target;
          expect(removed.contains(child)).toBe(true);
          removed.addEventListener('click', listener);
          removed.focus();
          expect(removed.ownerDocument.activeElement).toBe(removed);
          remove(parent);
        },
      },
    );
    add(parent, 'bake-container', {});
    add(null, 'bake-container', {}, { click: (event: any) => event.target.focus() });
  });
  const [parent, other] = env.__bn.root().children;
  env.__bnDispatch(parent.children[0]._key, 'click', 0, '{}');
  expect(env.__bn.root().children).toEqual([other]);
  expect(removed.ownerDocument.activeElement).toBeNull();
  expect(removed.contains(child)).toBe(false);
  expect(removed.contains(removed)).toBe(false);
  env.__bnDispatch(other._key, 'click', 0, '{}');
  const active = removed.ownerDocument.activeElement;
  expect(active).toBeTruthy();
  expect(active).not.toBe(removed);
  expect(removed.contains(active)).toBe(false);
  removed.removeEventListener('click', listener);
  expect(removed.ownerDocument.activeElement).toBe(active);
});

test('a failing first render is reported before reentrant, throwing cleanup', async () => {
  const order: string[] = [];
  vi.stubGlobal('__bakeReportError', ({ message }: any) => order.push(message));
  const { mountNative } = await import('../packages/core/src/host-runtime.js');
  const original = Error('first render');
  const createRoot = () => ({
    render() {
      throw original;
    },
    dispose() {
      order.push('cleanup');
      env.__bakeUnmount();
      throw Error('secondary');
    },
  });
  expect(() => mountNative(() => {}, { createRoot })).toThrow(original);
  expect(order).toEqual(['first render', 'cleanup']);
  expect(env.__bakeRoot).toBeNull();
});
