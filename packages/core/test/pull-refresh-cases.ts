import { afterEach, expect, test, vi } from 'vitest';
import { createMockHost } from '../src/signal/mock-host.js';
import { createSignalSession } from '../src/signal/signal-driver.js';

// `refreshing` and `onRefresh` from a renderer's scrollers to the host, and the answer to a pull
// (docs/design/pull-to-refresh/cases.json). Each renderer runs these cases with the same page of its own: one
// `ScrollView`, horizontal `ScrollView` or `List` with the two props, beside a `View` with the label `note <note>`.

export type Scroller = 'ScrollView' | 'horizontal' | 'List';

export interface PageState {
  refreshing?: boolean;
  onRefresh?: (...args: unknown[]) => void;
  note?: number;
  gone?: boolean;
}

export interface PageProps {
  scroller: Scroller;
  first: PageState;
  /** Gives the test the setter of the page's state. */
  ready(set: (next: (state: PageState) => PageState) => void): void;
}

export function refreshCases(renderer: any, App: unknown) {
  afterEach(() => vi.unstubAllGlobals());

  const settle = () => new Promise((done) => setTimeout(done, 5));

  const mount = async (scroller: Scroller, first: PageState) => {
    const bn: any = createMockHost();
    const writes: string[] = [];
    const { attr, commit } = bn;
    let target: any;
    bn.attr = (node: any, name: string, value: string | null) => {
      if (/^data-bake-(on-)?refresh/.test(name)) {
        target = node;
        writes.push(`${name.slice('data-bake-'.length)}=${value}`);
      }
      attr(node, name, value);
    };
    bn.commit = () => {
      writes.push('commit');
      return commit();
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
    let setState: (next: (state: PageState) => PageState) => void = () => {};
    root.render(App, { scroller, first, ready: (set) => void (setState = set) } satisfies PageProps);
    await settle();
    const set = (next: PageState) => setState((state) => ({ ...state, ...next }));
    return {
      set,
      /** What the host heard of the two props since the last look, with its commits. */
      heard: () => writes.splice(0),
      told: () => writes.splice(0).filter((write) => write !== 'commit'),
      pull: () => signal.dispatchFromNative(root, element, null, bn.key(target), 'refresh', 0, ''),
      close() {
        root.dispose?.();
        signal.dispose();
      },
    };
  };

  test.each(['ScrollView', 'List'] as const)(
    '%s: the host hears both props, and each change once',
    async (scroller) => {
      const page = await mount(scroller, { refreshing: false, onRefresh() {} });
      expect(page.told().sort()).toEqual(['on-refresh=true', 'refreshing=false']);
      page.set({ refreshing: true });
      await settle();
      expect(page.told()).toEqual(['refreshing=true']);
      page.set({ onRefresh() {}, note: 1 });
      await settle();
      expect(page.told()).toEqual([]);
      page.set({ onRefresh: undefined });
      await settle();
      expect(page.told()).toEqual(['on-refresh=null']);
      page.close();
    },
  );

  test.each(['ScrollView', 'List'] as const)('%s: without the props the host hears nothing', async (scroller) => {
    const page = await mount(scroller, {});
    expect(page.told()).toEqual([]);
    page.close();
  });

  test('a horizontal ScrollView has no pull', async () => {
    const page = await mount('horizontal', { refreshing: false, onRefresh() {} });
    expect(page.told()).toEqual([]);
    page.close();
  });

  test.each(['ScrollView', 'List'] as const)(
    '%s: `refreshing` set in the event is committed before the answer',
    async (scroller) => {
      const calls: unknown[][] = [];
      const page = await mount(scroller, {
        refreshing: false,
        onRefresh(...args) {
          calls.push(args);
          page.set({ refreshing: true });
        },
      });
      page.heard();
      page.pull();
      expect(page.heard()).toEqual(['refreshing=true', 'commit', 'refreshing=true']);
      await settle();
      expect(page.heard()).toEqual(['commit']);
      expect(calls).toEqual([[]]);
      page.close();
    },
  );

  test.each(['ScrollView', 'List'] as const)(
    '%s: an event that sets nothing is answered with false, once',
    async (scroller) => {
      const page = await mount(scroller, { refreshing: false, onRefresh() {} });
      page.heard();
      page.pull();
      await settle();
      expect(page.heard()).toEqual(['refreshing=false', 'commit']);
      page.close();
    },
  );

  test('`refreshing` set after an await comes after the answer', async () => {
    const page = await mount('ScrollView', {
      refreshing: false,
      async onRefresh() {
        await Promise.resolve();
        page.set({ refreshing: true });
      },
    });
    page.heard();
    page.pull();
    expect(page.told()).toEqual(['refreshing=false']);
    await settle();
    expect(page.told()).toEqual(['refreshing=true']);
    page.close();
  });

  // The spinner that waits for the answer must not go away for another change of the page.
  test('a commit of something else in the event is no answer', async () => {
    const page = await mount('ScrollView', {
      refreshing: false,
      onRefresh() {
        page.set({ note: 1 });
      },
    });
    page.heard();
    page.pull();
    expect(page.heard()).toEqual(['commit', 'refreshing=false']);
    page.close();
  });

  test('a scroller that the event removed is not answered', async () => {
    const page = await mount('ScrollView', {
      refreshing: false,
      onRefresh() {
        page.set({ gone: true });
      },
    });
    page.heard();
    page.pull();
    await settle();
    // Octane takes the listener away before it removes the node.
    expect(page.told().filter((write) => write !== 'on-refresh=null')).toEqual([]);
    page.close();
  });

  test('an event that sets `refreshing` true and false again leaves the answer false', async () => {
    const page = await mount('ScrollView', {
      refreshing: false,
      onRefresh() {
        page.set({ refreshing: true });
        page.set({ refreshing: false });
      },
    });
    page.heard();
    page.pull();
    await settle();
    expect(page.told()).toEqual(['refreshing=false']);
    page.close();
  });
}
