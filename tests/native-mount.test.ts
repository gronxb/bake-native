import { expect, test, vi, beforeEach, afterEach, describe } from 'vitest';
import { createElement } from 'react';
import { defineUniversalComponent, universalPlan, universalValue } from 'octane/universal/native';
import { createMockHost } from '../packages/core/src/signal/mock-host.js';

const env = globalThis as any;
const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['onClick', 0]] });
const timers = new Map<number, () => void>();
let nextId = 0;

beforeEach(() => {
  vi.resetModules();
  for (const name of [
    'DIALOGS',
    'ELEMENT_API',
    'HOST_TEMPLATES',
    'CANVAS',
    'MEDIA',
    'PAGE_ELEMENTS',
    'PHASE_TIMINGS',
    'POPOVER',
    'VIEW_REF',
    'VISIBILITY',
    'WEB_CRYPTO',
    'WEB_FETCH',
    'DIRECT',
  ])
    vi.stubGlobal('__BAKE_' + name + '__', false);
  vi.stubGlobal('__bn', createMockHost());
  vi.stubGlobal('setTimeout', (fn: () => void) => {
    timers.set(++nextId, fn);
    return nextId;
  });
  vi.stubGlobal('clearTimeout', (id: number) => timers.delete(id));
});
afterEach(() => {
  env.__bakeUnmount?.();
  timers.clear();
  vi.unstubAllGlobals();
});

for (const renderer of ['react', 'octane'])
  describe(renderer, () => {
    async function start() {
      const hit = vi.fn();
      const { mount } =
        renderer === 'react'
          ? await import('../packages/react/src/renderer.js')
          : await import('../packages/octane/src/renderer.js');
      const app =
        renderer === 'react'
          ? () => createElement('bake-container', { onClick: hit })
          : defineUniversalComponent('native', () => universalValue(plan, [hit]));
      const handle = mount(app);
      const root = env.__bakeRoot;
      const release = vi.spyOn(root.lifetime, 'dispose');
      const node = env.__bn.root().children.at(-1);
      expect(node).toBeDefined();
      return { handle, release, node, hit, click: () => env.__bnDispatch(node._key, 'click', 0, '{}') };
    }

    test.each(['twice', 'then host', 'host first'])('unmount %s', async (order) => {
      const { handle, release } = await start();
      if (order === 'host first') env.__bakeUnmount();
      handle.unmount();
      if (order === 'then host') env.__bakeUnmount();
      else handle.unmount();
      expect(release).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toHaveLength(0);
    });
    test('a reload leaves only the replacement live', async () => {
      const old = await start();
      env.__bakeUnmount();
      const next = await start();
      old.handle.unmount();
      old.click();
      next.click();
      expect(old.release).toHaveBeenCalledTimes(1);
      expect(old.hit).not.toHaveBeenCalled();
      expect(next.hit).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toEqual([next.node]);
    });
    test.each([0, 1])('retiring root %i leaves its sibling interactive', async (index) => {
      const roots = [await start(), await start()];
      const keep = roots[1 - index];
      roots[index].handle.unmount();
      keep.click();
      expect(keep.release).not.toHaveBeenCalled();
      expect(keep.hit).toHaveBeenCalledTimes(1);
      expect(env.__bn.root().children).toEqual([keep.node]);
      env.__bakeUnmount();
      for (const root of roots) expect(root.release).toHaveBeenCalledTimes(1);
    });
    test('host subscriptions end with their own root', async () => {
      const first = await start();
      const { host } = await import('../packages/core/src/native.js');
      host.on('message', first.hit);
      const second = await start();
      host.on('message', second.hit);
      first.handle.unmount();
      env.__bakeHostEvent('message', 42);
      expect(first.hit).not.toHaveBeenCalled();
      expect(second.hit).toHaveBeenCalledWith(42);
      second.handle.unmount();
      env.__bakeHostEvent('message', 43);
      expect(second.hit).toHaveBeenCalledTimes(1);
    });
    test('late native dispatch, props and timer callbacks cannot reach a retired root', async () => {
      vi.stubGlobal('__bakeInitialProps', { title: 'late' });
      const { handle, hit, node } = await start();
      const dispatch = env.__bnDispatch;
      const delayed = vi.fn();
      setTimeout(delayed, 1);
      const queued = [...timers.values()];
      handle.unmount();
      dispatch(node._key, 'click', 0, '{}');
      for (const callback of queued) callback();
      expect(hit).not.toHaveBeenCalled();
      expect(delayed).not.toHaveBeenCalled();
      expect(env.__bn.root().children).toHaveLength(0);
    });
  });
