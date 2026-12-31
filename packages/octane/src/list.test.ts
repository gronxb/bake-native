import assert from 'node:assert/strict';
import { flushUniversalSync } from 'octane/universal/native';
import { test, vi } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { compileNative, loadPrimitives, primitiveModule } from '../test/native-templates.ts';

import {
  appLayoutPlacement,
  checkAppLayoutEvent,
  checkListRootCase,
  listRootCases,
  sendLayout,
} from '../../core/test/list-root-cases.ts';

test('a native Octane List drops old bindings on empty and binds fresh slots after growing again', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  const show = (data) =>
    root.render(List, { data, itemHeight: 40, initialCount: 2, style: { height: 80 }, renderItem });
  try {
    show(['a', 'b', 'c', 'd']);
    assert.deepEqual(shown.splice(0), ['a', 'b']);
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 0, position: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown.splice(0), ['d']);
    show([]);
    assert.deepEqual(shown, []);
    show(['e', 'f', 'g', 'h']);
    assert.deepEqual(shown.splice(0), ['e', 'f']);
    root.dispatchEvent(bind, { slot: 0, position: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown, ['g']);
  } finally {
    root.unmount();
  }
});

test('a native Octane List sends the style of the app and no flex-shrink of its own', async () => {
  // The layout of these styles is in bake-core/tests/list_shrinks.rs, the web's in tests/style-order/list-height.test.ts.
  const { List } = await loadPrimitives('ios', 'list');
  for (const style of [{ height: 108 }, { height: 108, flexShrink: 0 }]) {
    const { root, commands } = createTestRoot();
    root.render(List, {
      data: ['a', 'b', 'c'],
      itemHeight: 36,
      initialCount: 3,
      style,
      renderItem: ({ item }) => item,
    });
    const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
    assert.deepEqual(list.props.style, style);
    root.unmount();
  }
});

test('a suspended Octane sibling cannot discard the active List window or its bindings', async () => {
  const source = `
    import { use } from 'bake:renderer';
    import { List } from 'test:list';
    function Hold(props) @{
      if (props.wait) use(props.wait);
      <bake-text>ready</bake-text>
    }
    export function App(props) @{
      <>
      <List data={props.data} itemHeight={40} initialCount={2} style={{ height: 80 }} renderItem={props.renderItem} />
      @try {
        <Hold wait={props.wait} />
      } @pending {
        <bake-text>pending</bake-text>
      }
      </>
    }`;
  const code = compileNative(source, 'suspended-list.tsrx')
    .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  try {
    root.render(App, { data: ['a', 'b', 'c', 'd', 'e'], renderItem });
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 1, position: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown.splice(0), ['a', 'b', 'd']);
    commands.length = 0;
    const abandoned = root.prepare(App, { data: [], renderItem, wait: new Promise(() => {}) });
    assert.equal(abandoned.status, 'prepared');
    assert.equal(commands.length, 0);
    root.render(App, { data: ['a', 'b', 'c', 'd'], renderItem });
    assert.deepEqual(shown.splice(0), ['a', 'd']);
    root.dispatchEvent(bind, { slot: 1, position: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown, ['c']);
  } finally {
    root.unmount();
  }
});

test('Octane scrollToIndex counts in the rows that the list shows at the call', async () => {
  const source = `
    import { useLayoutEffect, useRef } from 'bake:renderer';
    import { List } from 'test:list';
    export function App(props) @{
      const list = useRef(null);
      props.handle(list);
      useLayoutEffect(() => {
        if (props.inEffect && props.data.length === 12) list.current.scrollToIndex({ index: 11 });
      }, [props.data, props.inEffect]);
      <List ref={list} data={props.data} itemHeight={40} initialCount={2} style={{ height: 80 }}
        keyExtractor={(item) => item} renderItem={({ item }) => item} />
    }`;
  const code = compileNative(source, 'scroll-in-effect.tsrx')
    .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
  const old = [...'abcdefghij'];
  for (const [inEffect, command] of [
    [true, '1:11:0:1'],
    [false, '1:9:0:0'],
  ]) {
    const { root, commands } = createTestRoot();
    let list;
    const show = (data) => root.render(App, { data, inEffect, handle: (ref) => (list = ref) });
    const sent = (name) => commands.findLast((c) => c.props?.[name] !== undefined)?.props[name];
    try {
      show(old);
      if (!inEffect) flushUniversalSync(() => list.current.scrollToIndex({ index: 11 }));
      flushUniversalSync(() => show(['older', ...old, 'newer']));
      assert.equal(sent('data-bake-list-rows'), '1:0:0:1');
      assert.equal(sent('data-bake-scroll-index'), command);
    } finally {
      root.unmount();
    }
  }
});

test('Octane scrollToEnd goes to the end behind the rows that the same event adds', async () => {
  const source = `
    import { useRef, useState } from 'bake:renderer';
    import { List } from 'test:list';
    export function App(props) @{
      const list = useRef(null);
      const [data, setData] = useState(['a', 'b', 'c']);
      props.handle(() => {
        setData([...data, 'd']);
        list.current.scrollToEnd();
      });
      <List ref={list} data={data} itemHeight={40} initialCount={2} style={{ height: 80 }}
        keyExtractor={(item) => item} renderItem={({ item }) => item} />
    }`;
  const code = compileNative(source, 'end-of-new-rows.tsrx')
    .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
  const { root, commands } = createTestRoot();
  let send;
  try {
    root.render(App, { handle: (call) => (send = call) });
    const before = commands.length;
    flushUniversalSync(() => send());
    const updates = commands.slice(before).filter((c) => c.props && 'data-bake-scroll-index' in c.props);
    assert.deepEqual(
      updates.map((c) => [c.props.listItemCount, c.props['data-bake-scroll-index']]),
      [[4, '1:end:0:0']],
      'one update has the new number of rows and the command',
    );
  } finally {
    root.unmount();
  }
});

test('a discarded renderSlot binder cannot replace the committed binder', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const seen = [];
  const props = (name) => ({
    data: ['a', 'b', 'c'],
    itemHeight: 40,
    initialCount: 1,
    style: { height: 40 },
    renderItem: ({ item }) => item,
    renderSlot(initial, register) {
      register((row) => seen.push([name, row]));
      return String(initial);
    },
  });
  try {
    root.render(List, props('live'));
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    const attempt = root.prepare(List, props('discarded'));
    assert.equal(attempt.status, 'prepared');
    attempt.abort();
    root.dispatchEvent(bind, { slot: 0, position: 2 });
    assert.deepEqual(seen, [['live', 2]]);
  } finally {
    root.unmount();
  }
});

test.each([false, true])(
  'a renderSlot child registers once and detaches across updates (inline %s)',
  async (inline) => {
    const source = `
    import { useLayoutEffect } from 'bake:renderer';
    import { List } from 'test:list';
    function Child(props) @{
      props.probe.callback(props.register);
      useLayoutEffect(() => {
        const unregister = props.register(props.probe.bind);
        props.probe.mounted(unregister);
        return unregister;
      }, []);
      <bake-text>{props.initial}</bake-text>
    }
    export function App(props) @{
      const stable = (initial, register) => <Child initial={initial} register={register} probe={props.probe} />;
      <List data={props.data} itemHeight={40} initialCount={1} style={{ height: 40 }}
        renderItem={props.renderItem} renderSlot={props.inline
          ? (initial, register) => <Child initial={initial} register={register} probe={props.probe} />
          : props.probe.stable(stable)} />
    }`;
    const code = compileNative(source, 'once-list.tsrx')
      .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
      .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')));
    const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
    {
      const { root, commands } = createTestRoot();
      const seen = [];
      const registrations = [];
      const callbacks = [];
      let stable;
      const probe = {
        callback: (register) => callbacks.push(register),
        stable: (callback) => (stable ??= callback),
        mounted: (unregister) => registrations.push(unregister),
        bind: (row) => seen.push(row),
      };
      const data = ['a', 'b', 'c'];
      const renderItem = ({ item }) => item;
      try {
        root.render(App, { data, probe, inline, renderItem });
        const listener = commands.find((c) => c.type === 'onBind').listener.id;
        root.render(App, { data: inline ? data : data.slice(), probe, inline, renderItem });
        assert.equal(registrations.length, 1);
        assert.equal(new Set(callbacks).size, 1);
        root.dispatchEvent(listener, { slot: 0, position: 2 });
        assert.deepEqual(seen, [2], inline ? 'inline renderSlot' : 'new data');
        const shorter = { data: ['a', 'b'], probe, inline, renderItem };
        const attempt = root.prepare(App, shorter);
        assert.deepEqual(seen, [2]);
        attempt.abort();
        root.render(App, shorter);
        assert.deepEqual(seen.splice(0), [2, 0]);
        root.dispatchEvent(listener, { slot: 0, position: 0 });
        root.render(App, { ...shorter, data: ['x', 'y'] });
        root.render(App, { ...shorter, data: ['x'] });
        assert.deepEqual(seen, []);
        assert.equal(registrations.length, 1);
        root.render(App, { data, probe, inline, renderItem });
        root.dispatchEvent(listener, { slot: 0, position: 2 });
        registrations[0]();
        root.dispatchEvent(listener, { slot: 0, position: 1 });
        assert.deepEqual(seen, [2]);

        // The original callback must use the latest committed row (1), not
        // spuriously replay it as a change from the first render (0).
        root.render(App, { data: data.slice(0, 2), probe, inline, renderItem });
        assert.equal(new Set(callbacks).size, 1);
        const late = callbacks[0](probe.bind);
        assert.deepEqual(seen, [2]);
        root.dispatchEvent(listener, { slot: 0, position: 0 });
        assert.deepEqual(seen, [2, 0]);
        late();
      } finally {
        root.unmount();
      }
    }
  },
);

test('unmount detaches a renderSlot listener even without a child cleanup', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  // Use the same native ESM instance as the compiled template.
  const { createListSlotPool } = await import(
    'data:text/javascript,' +
      encodeURIComponent(
        'export { createListSlotPool } from ' + JSON.stringify(import.meta.resolve('@bake-native/core/host')),
      )
  );
  const prototype = Object.getPrototypeOf(createListSlotPool(1).update(['a']).slots[0]);
  const subscribe = vi.spyOn(prototype, 'subscribe');
  const { root } = createTestRoot();
  try {
    root.render(List, {
      data: ['a', 'b'],
      itemHeight: 40,
      initialCount: 1,
      style: { height: 40 },
      renderItem: ({ item }) => item,
      renderSlot(initial, register) {
        register(() => {});
        return String(initial);
      },
    });
    const slot = subscribe.mock.contexts[0];
    assert.equal(typeof slot.listener, 'function');
    root.unmount();
    assert.equal(slot.listener, undefined);
  } finally {
    subscribe.mockRestore();
  }
});

test('a retained renderItem slot renders once per shrink or data replacement', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const calls = [];
  const renderItem = ({ item }) => {
    calls.push(item);
    return item;
  };
  const show = (data) =>
    root.render(List, { data, itemHeight: 40, initialCount: 1, style: { height: 40 }, renderItem });
  try {
    show(['a', 'b', 'c']);
    const listener = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(listener, { slot: 0, position: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls.splice(0), ['a', 'c']);
    show(['a', 'b']);
    root.dispatchEvent(listener, { slot: 0, position: 0 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls.splice(0), ['a']);
    show(['x', 'y']);
    show(['x']);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['x', 'x']);
  } finally {
    root.unmount();
  }
});

// The compiled List imports core through native ESM. Load layout events from
// the same module instance so the private coordinate symbol matches.
function loadLayoutEvents() {
  const url = new URL('../../core/src/signal/layout-events.js', import.meta.url).href;
  return import(
    'data:text/javascript,' + encodeURIComponent('export { flushNodeLayoutListeners } from ' + JSON.stringify(url))
  );
}

for (const listCase of listRootCases) {
  test('a page-scrolled Octane List shows the rows at the scroll position: ' + listCase.name, async () => {
    const { List: BakeList } = await loadPrimitives('ios', 'list');
    const { flushNodeLayoutListeners } = await loadLayoutEvents();
    const hostListeners = new Map<string, Set<(viewport: unknown) => void>>();
    vi.stubGlobal('__bakeHostListeners', hostListeners);
    const { root, commands } = createTestRoot();
    const seen = new Set<number>();
    try {
      root.render(BakeList, {
        data: Array.from({ length: 100 }, (_, index) => ({ id: 'row-' + index })),
        itemHeight: 40,
        initialCount: 4,
        overscan: 0,
        renderItem({ index }: { index: number }) {
          seen.add(index);
          return null;
        },
      });
      await new Promise((r) => setImmediate(r));
      const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'onLayout').listener.id;
      checkListRootCase(listCase, {
        seen,
        layoutListener,
        flush: flushNodeLayoutListeners,
        dispatchEvent: (id, e) => flushUniversalSync(() => root.dispatchEvent(id, e)),
        scroll: (viewport) => flushUniversalSync(() => hostListeners.get('scroll').forEach((fn) => fn(viewport))),
      });
    } finally {
      root.unmount();
      vi.unstubAllGlobals();
    }
  });
}

test('an Octane onLayout handler under an offset root receives only the documented keys', async () => {
  const { flushNodeLayoutListeners } = await loadLayoutEvents();
  const code = compileNative(
    'export function App(props) @{ <bake-container onLayout={props.onLayout} /> }',
    'layout-app.tsrx',
  ).code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
  const { root, commands } = createTestRoot();
  const events = [];
  try {
    root.render(App, { onLayout: (e) => events.push(e) });
    const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'onLayout').listener.id;
    sendLayout(appLayoutPlacement, layoutListener, (id, e) => root.dispatchEvent(id, e), flushNodeLayoutListeners);
    assert.equal(events.length, 1);
    checkAppLayoutEvent(events[0]);
  } finally {
    root.unmount();
  }
});

test('the last scroll call of an event wins in a native Octane List, and an offset alone renders nothing', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const offsets = [];
  const { root, commands } = createTestRoot((id) => ({ id, scrollTo: (to) => offsets.push(to.top) }));
  const ref = { current: null };
  let renders = 0;
  const data = new Proxy(['a', 'b', 'c', 'd'], {
    get(target, key) {
      if (key === 'length') renders += 1;
      return Reflect.get(target, key);
    },
  });
  root.render(List, {
    ref,
    data,
    itemHeight: 40,
    style: { height: 80 },
    renderItem: ({ item }) => item,
  });
  const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
  const index = () => commands.findLast((c) => c.id === list.id && c.props).props['data-bake-scroll-index'];
  try {
    flushUniversalSync(() => {
      ref.current.scrollToIndex({ index: 3 });
      ref.current.scrollToOffset({ offset: 30 });
    });
    assert.deepEqual([index(), offsets], [undefined, [30]]);
    flushUniversalSync(() => {
      ref.current.scrollToIndex({ index: 3 });
      ref.current.scrollToEnd();
    });
    assert.deepEqual([index(), offsets], ['3:end:0:0', [30]]);
    flushUniversalSync(() => {
      ref.current.scrollToOffset({ offset: 30 });
      ref.current.scrollToIndex({ index: 3 });
    });
    assert.deepEqual([index(), offsets], ['4:3:0:0', [30, 30]]);
    renders = 0;
    for (let i = 0; i < 3; i++) flushUniversalSync(() => ref.current.scrollToOffset({ offset: 30 }));
    assert.deepEqual([renders, offsets.length], [0, 5], 'no index waits any more');
    flushUniversalSync(() => {
      ref.current.scrollToEnd({ animated: true });
      ref.current.scrollToOffset({ offset: 30 });
    });
    assert.deepEqual([index(), offsets.length], [undefined, 6], 'the end waits no more');
    flushUniversalSync(() => {
      ref.current.scrollToOffset({ offset: 30 });
      ref.current.scrollToEnd();
    });
    assert.deepEqual([index(), offsets.length], ['6:end:0:0', 7], 'the end is the last');
  } finally {
    root.unmount();
  }
});

test('a native Octane List with layout="masonry" encodes masonry flags, column count, and CSS gaps', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  try {
    root.render(List, {
      data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      estimatedItemHeight: 160,
      layout: 'masonry',
      numColumns: 3,
      style: { flex: 1, columnGap: 8, rowGap: 12 },
      renderItem: ({ item }) => item.id,
    });
    const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
    assert.ok(list, 'expected native bake-list element');
    assert.equal((list.props.listFlags & (1 << 4)) !== 0, true);
    assert.equal(((list.props.listFlags >>> 5) & 0x3f) + 1, 3);
    assert.equal(list.props.style.columnGap, 8);
    assert.equal(list.props.style.rowGap, 12);
  } finally {
    root.unmount();
  }
});

test('a native masonry list respects an explicit bake count', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root } = createTestRoot();
  const shown: string[] = [];
  try {
    root.render(List, {
      data: ['a', 'b', 'c', 'd'],
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 80,
      initialCount: 2,
      style: { height: 160 },
      renderItem({ item }) {
        shown.push(item);
        return item;
      },
    });
    assert.deepEqual(shown, ['a', 'b']);
  } finally {
    root.unmount();
  }
});

test('web Octane List re-measures mounted rows across list -> masonry(1 col) -> list without ResizeObserver callbacks', async () => {
  let resize: (() => void) | undefined;
  class PassiveResizeObserver {
    callback: () => void;
    constructor(callback: () => void) { this.callback = callback; }
    observe(node: any) {
      if (node.clientHeight === containerHeight && 'scrollTop' in node) resize = this.callback;
    }
    unobserve() {}
    disconnect() { if (resize === this.callback) resize = undefined; }
  }
  vi.stubGlobal('window', { scrollY: 0, innerHeight: 844, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('ResizeObserver', PassiveResizeObserver);
  vi.stubGlobal('getComputedStyle', () => ({ columnGap: '0px', rowGap: '0px', gap: '0px' }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { octaneRenderer } = await import('./octane-renderer.js');
  const { List: WebList } = await loadPrimitives('web', 'list');

  const rowHeights = new Map<number, number>([
    [0, 95],
    [1, 110],
    [2, 85],
    [3, 70],
  ]);
  const nodes = new Map<number, { type: string; props: Record<string, any> }>();
  const handles = new Map<number, any>();
  let containerHeight = 400;
  let containerWidth = 320;
  const seen: number[][] = [];
  const onVisibleItemsChange = ({ indices }: { indices: number[] }) => seen.push(indices);
  let scroll: (offset: number) => void = () => assert.fail('missing scroll listener');
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      events: { classify: (type: string) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
      updates: { classify: () => 'update' },
      getPublicInstance(_type: string, id: number) {
        let handle = handles.get(id);
        if (!handle) {
          handle = {
            id,
            get clientHeight() { return containerHeight; },
            get clientWidth() { return containerWidth; },
            scrollTop: 0,
            addEventListener(name: string, listener: () => void) {
              if (name === 'scroll') scroll = (offset) => { handle.scrollTop = offset; listener(); };
            },
            removeEventListener() {},
            scrollTo({ top }: { top: number }) {
              handle.scrollTop = top;
            },
            getBoundingClientRect() {
              const slot = nodes.get(id)?.props?.['data-bake-slot'];
              return { height: rowHeights.get(slot) ?? 60 };
            },
            getClientRects() {
              return [{}];
            },
          };
          handles.set(id, handle);
        }
        return handle;
      },
      prepareBatch(_root: any, batch: any) {
        return {
          apply() {
            for (const c of batch.commands) {
              if (c.op === 'create') nodes.set(c.id, { type: c.type, props: c.props });
              else if (c.op === 'update') {
                const node = nodes.get(c.id);
                if (node) node.props = c.props;
              } else if (c.op === 'destroy') {
                nodes.delete(c.id);
                handles.delete(c.id);
              }
            }
          },
          abort() {},
        };
      },
    },
    { scheduleMicrotask: queueMicrotask },
  );

  const findSpacerNode = () => [...nodes.values()].find((n) => n.props?.['aria-hidden'] === 'true')!;
  const findSlotNode = (slot: number) => [...nodes.values()].find((n) => n.props?.['data-bake-slot'] === slot)!;
  const assertMeasuredLayout = (phase: string, masonry: boolean) => {
    const expectedTops = ['0px', '95px', '205px', '290px'];
    for (let i = 0; i < expectedTops.length; i++) {
      const slotNode = findSlotNode(i);
      assert.ok(slotNode, `${phase}: missing slot ${i}`);
      assert.equal(slotNode.props.style.top, expectedTops[i], `${phase}: slot ${i} top`);
      assert.equal(slotNode.props.style.width, masonry ? '320px' : undefined, `${phase}: slot ${i} width`);
      assert.equal(slotNode.props.style.right, masonry ? undefined : '0px', `${phase}: slot ${i} right`);
      assert.equal('layout' in slotNode.props, false, `${phase}: layout prop must not be forwarded to DOM`);
      assert.equal('layoutMode' in slotNode.props, false, `${phase}: layoutMode prop must not be forwarded to DOM`);
    }
    assert.equal(findSpacerNode().props.style.height, '360px', `${phase}: spacer height`);
  };

  const sample = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const keyExtractor = (item: any) => item.id;
  const renderItem = ({ item }: any) => item.id;
  const style = { height: containerHeight };
  const renderList = (extra: Record<string, any>) =>
    flushUniversalSync(() =>
      root.render(WebList, {
        data: sample,
        estimatedItemHeight: 60,
        keyExtractor,
        style,
        renderItem,
        ...extra,
      }),
    );

  try {
    // 1. Mount in list mode with actual heights != estimatedItemHeight (60).
    renderList({ layout: 'list' });
    assertMeasuredLayout('initial list', false);

    // 2. Switch list -> masonry (1 column, identical items & box sizes, no ResizeObserver callback).
    renderList({ layout: 'masonry', numColumns: 1 });
    assertMeasuredLayout('masonry 1 col', true);

    renderList({ layout: 'masonry', numColumns: 1, estimatedItemHeight: 75 });
    assertMeasuredLayout('changed masonry estimate', true);

    // 3. Switch masonry (1 column) -> list (identical items & box sizes, no ResizeObserver callback).
    renderList({ layout: 'list' });
    assertMeasuredLayout('returned list', false);

    containerHeight = 120;
    containerWidth = 0;
    renderList({ layout: 'list', onVisibleItemsChange });
    assert.deepEqual(seen, []);
    containerWidth = 320;
    renderList({ layout: 'list', onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1]]);
    scroll(10);
    renderList({ layout: 'list', onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1]]);
    scroll(95);
    renderList({ layout: 'list', onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1], [1, 2]]);
    renderList({ layout: 'list', data: [], onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1], [1, 2], []]);
    renderList({ layout: 'list', data: [] });
    renderList({ layout: 'list', data: [], onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1], [1, 2], [], []]);

    seen.length = 0;
    const fixed = { itemHeight: 60, estimatedItemHeight: undefined };
    renderList({ ...fixed, onVisibleItemsChange });
    renderList(fixed);
    renderList({ ...fixed, onVisibleItemsChange });
    assert.deepEqual(seen, [[0, 1], [0, 1]]);
    assert.ok(resize);
    containerHeight = 180;
    resize();
    renderList({ ...fixed, onVisibleItemsChange });
    assert.deepEqual(seen.at(-1), [0, 1, 2]);

    const ref = { current: null as any };
    const redirect = ({ indices }: { indices: number[] }) => {
      if (indices[0] === 1) ref.current.scrollToOffset({ offset: 0, animated: false });
    };
    renderList({ ...fixed, ref, onVisibleItemsChange: redirect });
    scroll(60);
    renderList({ ...fixed, ref, onVisibleItemsChange });
    assert.deepEqual(seen.at(-1), [0, 1, 2]);
    assert.equal(seen.length, 4);

    const observed = { ...fixed, ref, onVisibleItemsChange };
    renderList({ ...observed, layout: 'masonry', numColumns: 1 });
    renderList(observed);
    assert.equal(seen.length, 4, 'changing layout alone does not change the visible rows');
    renderList({ ...fixed, ref: null });
    const newRef = { current: null as any };
    let ready = false;
    renderList({ ...fixed, ref: newRef, onVisibleItemsChange: () => { ready = !!newRef.current; } });
    assert.ok(ready, 'the ref is ready inside the first visibility event');
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});

test('native Octane List requests exact visible rows without subscribing to scroll', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const events: unknown[] = [];
  try {
    root.render(List, {
      data: ['a', 'b', 'c', 'd'], itemHeight: 40, style: { height: 80 },
      layout: 'masonry', numColumns: 2,
      renderItem: ({ item }) => item,
      onVisibleItemsChange: (event) => events.push(event),
    });
    const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
    assert.equal(list.props.listFlags, (1 << 11) | (1 << 5) | (1 << 4));
    assert.equal(commands.some((c) => c.type === 'onScroll' && c.listener), false);
    const change = commands.find((c) => c.type === 'onVisibleItemsChange');
    root.dispatchEvent(change.listener.id, { type: 'visibleitemschange', indices: [0, 1, 3] });
    assert.deepEqual(events, [{ indices: [0, 1, 3] }]);
  } finally {
    root.unmount();
  }
});

test('a native Octane masonry List emits data-bake-list-full-width alongside row edits and clears cleanly', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  type FeedItem = { id: string; full: boolean };
  const renderItem = ({ item }: { item: FeedItem }) => item.id;
  const keyExtractor = (item: FeedItem) => item.id;
  const latestProps = () => {
    const listCreate = commands.find((c) => c.op === 'create' && c.type === 'bake-list')!;
    const last = commands.findLast((c) => c.id === listCreate.id && c.props);
    return last.props;
  };

  try {
    const feed: FeedItem[] = [
      { id: 'h0', full: true },
      { id: 'c0', full: false },
      { id: 'c1', full: false },
      { id: 's0', full: true },
      { id: 'c2', full: false },
    ];
    root.render(List, {
      data: feed,
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 140,
      initialCount: 5,
      keyExtractor,
      isFullWidth: (item: FeedItem) => item.full,
      style: { flex: 1, gap: 8 },
      renderItem,
    });
    assert.equal(latestProps()['data-bake-list-full-width'], '0:3');
    assert.equal('isFullWidth' in latestProps(), false);

    // Prepend 1 card -> row edits and full-width snapshot update together
    const prepended: FeedItem[] = [{ id: 'p0', full: false }, ...feed];
    root.render(List, {
      data: prepended,
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 140,
      initialCount: 5,
      keyExtractor,
      isFullWidth: (item: FeedItem) => item.full,
      style: { flex: 1, gap: 8 },
      renderItem,
    });
    assert.equal(latestProps()['data-bake-list-rows'], '1:0:0:1');
    assert.equal(latestProps()['data-bake-list-full-width'], '1:4');

    // Empty string clears when predicate matches nothing
    root.render(List, {
      data: prepended,
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 140,
      initialCount: 5,
      keyExtractor,
      isFullWidth: () => false,
      style: { flex: 1, gap: 8 },
      renderItem,
    });
    assert.equal(latestProps()['data-bake-list-full-width'], '');

    // Absent clears when isFullWidth is omitted
    root.render(List, {
      data: prepended,
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 140,
      initialCount: 5,
      keyExtractor,
      style: { flex: 1, gap: 8 },
      renderItem,
    });
    assert.equal(latestProps()['data-bake-list-full-width'], undefined);
  } finally {
    root.unmount();
  }
});

test('web Octane masonry List renders full-width rows, remeasures stable keys, and handles column changes', async () => {
  class PassiveResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('window', { scrollY: 0, innerHeight: 844, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('ResizeObserver', PassiveResizeObserver);
  vi.stubGlobal('getComputedStyle', () => ({ columnGap: '8px', rowGap: '8px', gap: '8px' }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { octaneRenderer } = await import('./octane-renderer.js');
  const { List: WebList } = await loadPrimitives('web', 'list');

  const rowHeights = new Map<number, number>([
    [0, 90],
    [1, 100],
    [2, 150],
    [3, 70],
    [4, 100],
  ]);
  const nodes = new Map<number, { type: string; props: Record<string, any> }>();
  const handles = new Map<number, any>();
  const containerHeight = 500;
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      events: { classify: (type: string) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
      updates: { classify: () => 'update' },
      getPublicInstance(_type: string, id: number) {
        let handle = handles.get(id);
        if (!handle) {
          handle = {
            id,
            clientHeight: containerHeight,
            clientWidth: 408,
            scrollTop: 0,
            addEventListener() {},
            removeEventListener() {},
            scrollTo({ top }: { top: number }) {
              handle.scrollTop = top;
            },
            getBoundingClientRect() {
              const slot = nodes.get(id)?.props?.['data-bake-slot'];
              return { height: rowHeights.get(slot) ?? 100 };
            },
            getClientRects() {
              return [{}];
            },
          };
          handles.set(id, handle);
        }
        return handle;
      },
      prepareBatch(_root: any, batch: any) {
        return {
          apply() {
            for (const c of batch.commands) {
              if (c.op === 'create') nodes.set(c.id, { type: c.type, props: c.props });
              else if (c.op === 'update') {
                const node = nodes.get(c.id);
                if (node) node.props = c.props;
              } else if (c.op === 'destroy') {
                nodes.delete(c.id);
                handles.delete(c.id);
              }
            }
          },
          abort() {},
        };
      },
    },
    { scheduleMicrotask: queueMicrotask },
  );

  const findSpacerNode = () => [...nodes.values()].find((n) => n.props?.['aria-hidden'] === 'true')!;
  const findSlotNode = (slot: number) => [...nodes.values()].find((n) => n.props?.['data-bake-slot'] === slot)!;

  type Row = { id: string; full: boolean };
  const feed: Row[] = [
    { id: 'header', full: true },
    { id: 'c0', full: false },
    { id: 'c1', full: false },
    { id: 'sec0', full: true },
    { id: 'c2', full: false },
  ];
  const renderList = (extra: Record<string, any> = {}) =>
    flushUniversalSync(() =>
      root.render(WebList, {
        data: feed,
        layout: 'masonry',
        numColumns: 2,
        estimatedItemHeight: 100,
        keyExtractor: (item: Row) => item.id,
        isFullWidth: (item: Row) => item.full,
        style: { height: containerHeight, gap: 8 },
        renderItem: ({ item }: { item: Row }) => item.id,
        ...extra,
      }),
    );

  try {
    renderList();
    assert.equal(findSlotNode(0).props.style.top, '0px');
    assert.equal(findSlotNode(0).props.style.width, '408px');
    assert.equal(findSlotNode(1).props.style.top, '98px');
    assert.equal(findSlotNode(1).props.style.width, '200px');
    assert.equal(findSlotNode(2).props.style.left, '208px');
    assert.equal(findSlotNode(3).props.style.top, '256px');
    assert.equal(findSlotNode(3).props.style.width, '408px');
    assert.equal(findSlotNode(4).props.style.top, '334px');
    assert.equal(findSpacerNode().props.style.height, '434px');

    // Stable key card -> full-width section remeasures without ResizeObserver
    rowHeights.set(1, 50);
    renderList({ isFullWidth: (item: Row) => item.full || item.id === 'c0' });
    assert.equal(findSlotNode(1).props.style.width, '408px');
    assert.equal(findSlotNode(2).props.style.top, '156px');

    // Column count down to 1 keeps every row full viewport width
    renderList({ numColumns: 1 });
    for (let i = 0; i < feed.length; i++) {
      assert.equal(findSlotNode(i).props.style.width, '408px');
      assert.equal(findSlotNode(i).props.style.left, '0px');
    }
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});
