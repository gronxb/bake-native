// The refs of ScrollView, CustomView and a view of defineCustomView, as in React.
import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/component-refs');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => vi.unstubAllGlobals());

function mount(props: object) {
  const host: any = createMockHost();
  host.platform = 'ios';
  vi.stubGlobal('__bn', host);
  const session: any = createSignalSession(host);
  const calls: object[] = [];
  const elements = new Map<number, object>();
  const element = (id: number) => {
    if (!elements.has(id)) elements.set(id, { id, scrollTo: (options: object) => void calls.push(options) });
    return elements.get(id);
  };
  const root: any = octaneRenderer.createRoot(
    {
      id: 'native',
      signal: session,
      updates: { classify: () => 'update' },
      hasPublicInstance: () => true,
      events: { classify: () => null },
      getPublicInstance: (_: unknown, id: number) => element(id),
      prepareBatch: (_: unknown, batch: object) => ({
        apply: () => session.applyBatch(batch, root, element),
        abort() {},
      }),
    },
    { scheduleMicrotask: session.scheduleAfterCommit },
  );
  session.setHostContext(root, element);
  const all = { horizontal: false, shown: true, ...props };
  root.render(App, all);
  return {
    calls,
    render: (next: object) => root.render(App, { ...all, ...next }),
    end() {
      root.dispose?.();
      session.dispose();
    },
  };
}

test('the ref of a ScrollView scrolls it, also after `horizontal` changes', async () => {
  const scroller: { current: any } = { current: null };
  const page = mount({ scroller });
  try {
    await settle();
    expect(scroller.current, 'the ref is set').toBeTruthy();
    scroller.current.scrollTo({ y: 40 });
    scroller.current.scrollTo({ x: 5, y: 40, animated: false });
    scroller.current.scrollToEnd({ animated: false });
    page.render({ horizontal: true });
    await settle();
    scroller.current.scrollToEnd();
    expect(page.calls).toEqual([
      { left: 0, top: 40, behavior: 'smooth' },
      { left: 5, top: 40, behavior: 'auto' },
      { left: 0, top: 1e6, behavior: 'auto' },
      { left: 1e6, top: 0, behavior: 'smooth' },
    ]);
    expect(scroller.current.getScrollableNode()).toHaveProperty('id');
    page.render({ shown: false });
    await settle();
    expect(scroller.current).toBeNull();
  } finally {
    page.end();
  }
});

for (const name of ['custom', 'named'])
  test(`the ref of a ${name === 'custom' ? 'CustomView' : 'view of defineCustomView'} gives the element`, async () => {
    const ref: { current: any } = { current: null };
    const page = mount({ [name]: ref });
    try {
      await settle();
      expect(ref.current).toHaveProperty('id');
      page.render({ shown: false });
      await settle();
      expect(ref.current).toBeNull();
    } finally {
      page.end();
    }
  });

test('the handle of a ScrollView stays the same until `horizontal` changes', async () => {
  const given: any[] = [];
  const scroller = (handle: object | null) => void given.push(handle);
  const page = mount({ scroller });
  try {
    await settle();
    page.render({ named: { current: null } });
    await settle();
    expect(given).toHaveLength(1);
    page.render({ horizontal: true });
    await settle();
    expect(given.map(Boolean)).toEqual([true, false, true]);
    expect(given[2]).not.toBe(given[0]);
    page.render({ horizontal: true, shown: false });
    await settle();
    expect(given.map(Boolean)).toEqual([true, false, true, false]);
  } finally {
    page.end();
  }
});
