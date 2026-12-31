import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

import { HANDLER_SCROLL } from '../src/signal/style-keys.js';

export function motionCases(renderer: any, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());
  test('drag offsets reach the mounted callback and snap alone keeps the scroll channel open', async () => {
    const bn: any = createMockHost();
    const attr = bn.attr;
    let target: any;
    bn.attr = (node: any, name: string, value: string | null) => {
      if (name === 'data-bake-scroll-drag') target = node;
      attr(node, name, value);
    };
    vi.stubGlobal('__bn', bn);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const signal: any = createSignalSession(bn);
    const element = (id: number) => ({ id });
    const root = renderer.createRoot(
      {
        id: 'native',
        signal,
        updates: { classify: () => 'update' },
        hasPublicInstance: () => true,
        events: {
          classify: (name: string) =>
            /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
        },
        getPublicInstance: (_: unknown, id: number) => element(id),
        prepareBatch: (_: unknown, batch: object) => ({
          apply: () => signal.applyBatch(batch, root, element),
          abort() {},
        }),
      },
      { scheduleMicrotask: signal.scheduleAfterCommit },
    );
    signal.setHostContext(root, element);

    const phases: string[] = [];
    const record = (phase: string) => (e: any) => phases.push(phase + e.nativeEvent.contentOffset.x);
    let set: (props: object) => void;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const dispatch = (type: string, x: number) =>
      signal.dispatchFromNative(root, element, null, bn.key(target), type, 0, JSON.stringify({ x, y: 0 }));
    root.render(App, {
      first: {
        horizontal: true,
        pagingEnabled: true,
        snapToInterval: 75,
        onScrollBeginDrag: record('start'),
        onScrollEndDrag: record('lift'),
        onMomentumScrollEnd: record('end'),
      },
      ready: (update: typeof set) => {
        set = update;
      },
    });
    await settle();
    expect(target.attrs.get('data-bake-paging')).toBe('true');
    expect(target.attrs.get('data-bake-snap-interval')).toBe('75');
    expect(target.attrs.get('data-bake-scroll-horizontal')).toBe('true');
    expect(target.attrs.get('data-bake-scroll-drag')).toBe('true');
    dispatch('scrollbegindrag', 3);
    dispatch('scrollenddrag', 54);
    dispatch('momentumscrollend', 75);
    expect(phases).toEqual(['start3', 'lift54', 'end75']);
    set!({ pagingEnabled: true });
    await settle();
    expect(target.attrs.has('data-bake-scroll-drag')).toBe(false);
    expect(target.attrs.has('data-bake-snap-interval')).toBe(false);
    expect(target.handlers & HANDLER_SCROLL).toBe(HANDLER_SCROLL);
    dispatch('momentumscrollend', 150);
    expect(phases).toHaveLength(3);
    set!({});
    await settle();
    expect(target.handlers & HANDLER_SCROLL).toBe(0);
    root.dispose?.();
    signal.dispose();
  });
}
