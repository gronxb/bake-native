import assert from 'node:assert/strict';
import { onTestFinished, test, vi } from 'vitest';
import { createElement as h, type ElementType, StrictMode, useLayoutEffect, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { host } from '@bake-native/core';
import { List } from './index.js';
import {
  LIST_FLAG_DYNAMIC_HEIGHT,
  LIST_FLAG_MASONRY,
  decodeListColumns,
  isMasonryListFlags,
} from '@bake-native/core/host';
import { reactRenderer } from './native-reconciler.js';
import {
  appLayoutPlacement,
  checkAppLayoutEvent,
  checkListRootCase,
  listRootCases,
  sendLayout,
} from '../../core/test/list-root-cases.ts';

const rows = Array.from({ length: 10_000 }, (_, index) => ({ id: 'coin-' + index }));

test('the first render sizes the full page and renders only the requested rows', () => {
  const seen = [];
  const html = renderToStaticMarkup(
    h(List, {
      data: rows,
      itemHeight: 40,
      initialCount: 3,
      className: 'coins',
      renderItem({ item, index }: any) {
        seen.push(index);
        return h('span', null, item.id);
      },
    }),
  );
  assert.deepEqual(seen, [0, 1, 2]);
  assert.match(html, /class="coins"/);
  assert.match(html, /height:400000px/);
  assert.match(html, /data-bake-virtual="40 10000 3 1"/);
  assert.match(html, /top:80px;height:40px/);
  for (const itemHeight of [0, Infinity, undefined]) {
    assert.throws(
      () => renderToStaticMarkup(h(List, { data: rows, itemHeight, renderItem() {} } as any)),
      /itemHeight/,
    );
  }
  assert.throws(
    () => renderToStaticMarkup(h(List, { data: rows, itemHeight: 40, renderItem() {}, horizontal: true } as any)),
    /horizontal.*fixed-height column/,
  );
  assert.throws(
    () => renderToStaticMarkup(h(List, { data: rows, itemHeight: 40, renderItem() {}, recycleItems: 'true' } as any)),
    /recycleItems must be true or false/,
  );
});

function mountList(t) {
  let scroll;
  const spy = vi.spyOn(host, 'on').mockImplementation((name, fn) => {
    assert.equal(name, 'scroll');
    scroll = fn;
    return () => {
      scroll = undefined;
    };
  });
  onTestFinished(() => spy.mockRestore());
  const commands = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    getPublicInstance: (_, id) => id,
    updates: { classify: () => 'update' },
    prepareBatch: (_, batch) => ({ apply: () => commands.push(...batch.commands) }),
  });
  onTestFinished(() => root.dispose());
  return { root, commands, scroll: (viewport) => root.runInput(() => scroll(viewport)) };
}

test('a fixed-height List updates the pressed item when the native host reuses a slot', (t) => {
  const { root, commands } = mountList(t);
  const pressed: string[] = [];
  const calls: string[] = [];
  root.render(List, {
    data: rows,
    itemHeight: 40,
    initialCount: 3,
    style: { height: 80 },
    keyExtractor: (item) => item.id,
    renderItem({ item }) {
      calls.push(item.id);
      return h('button', { onClick: () => pressed.push(item.id) }, item.id);
    },
  });
  assert.deepEqual(calls, ['coin-0', 'coin-1', 'coin-2']);
  const bind = commands.find((c) => c.type === 'bind').listener.id;
  for (const position of [4, 72, rows.length - 1]) {
    calls.length = 0;
    commands.length = 0;
    root.dispatchEvent(bind, { type: 'bind', slot: 0, position });
    assert.deepEqual(calls, ['coin-' + position]);
    const click = commands.find((c) => c.type === 'click' && c.listener);
    root.dispatchEvent(click.listener.id, {});
  }
  assert.deepEqual(pressed, ['coin-4', 'coin-72', 'coin-9999']);
});

test('scrolling rebinds one native slot and resets its row state; data edits and a changed render callback update visible content', (t) => {
  const { root, commands, scroll } = mountList(t);
  const calls = [];
  const keys = [];
  const keyExtractor = (item, index) => {
    keys.push(index);
    return item.id;
  };
  function Row({ item, unit }) {
    const [selected, setSelected] = useState(false);
    return h(
      'button',
      { onClick: () => setSelected(true) },
      (item.label ?? item.id) + ':' + (selected ? 'selected' : unit),
    );
  }
  function Screen({ data, currency }) {
    return h(List, {
      data,
      keyExtractor,
      itemHeight: 40,
      initialCount: 2,
      renderItem({ item, index }) {
        calls.push(index);
        return h(Row, { item, unit: currency });
      },
    });
  }
  function show(data, currency = 'USD') {
    root.render(Screen, { data, currency });
  }
  show(rows);
  assert.deepEqual(calls, [0, 1]);
  const layout = commands.find((c) => c.type === 'layout').listener.id;
  const initialSlot = commands.find((c) => c.op === 'create' && c.props['data-bake-slot'] === 0).id;
  const click = commands.find((c) => c.type === 'click').listener.id;
  root.dispatchEvent(click, {});
  assert.ok(commands.some((c) => c.props?.value === 'coin-0:selected'));
  root.dispatchEvent(layout, { y: 100 });
  scroll({ y: 100, height: 40 });
  assert.deepEqual(calls, [0, 1, 2, 3, 4]);

  keys.length = calls.length = commands.length = 0;
  scroll({ y: 180, height: 40 });
  assert.deepEqual(calls, [5]);
  assert.deepEqual(keys, [5]);
  assert.ok(commands.some((c) => c.op === 'update' && c.id === initialSlot && c.props.style.top === '200px'));
  assert.ok(commands.some((c) => c.props?.value === 'coin-5:USD'));
  assert.ok(!commands.some((c) => c.op === 'move' || (c.op === 'destroy' && c.id === initialSlot)));
  root.dispatchEvent(click, {});
  assert.ok(!commands.some((c) => c.props?.value === 'coin-5:selected'));

  calls.length = commands.length = 0;
  show(rows, 'EUR');
  assert.equal(calls.length, 5);
  assert.ok(commands.some((c) => c.props?.value === 'coin-5:EUR'));
  calls.length = 0;
  show([{ id: 'last' }], 'EUR');
  assert.deepEqual(calls, [0]);
  assert.ok(commands.some((c) => c.props?.value === 'last:EUR'));
  const lastClick = (commands as any).findLast((c: any) => c.type === 'click' && c.listener).listener.id;
  root.dispatchEvent(lastClick, {});
  assert.ok(commands.some((c) => c.props?.value === 'last:selected'));
  show([{ id: 'last', label: 'Renamed' }], 'EUR');
  assert.ok(commands.some((c) => c.props?.value === 'Renamed:selected'));
  show([{ id: 'replacement', label: 'Renamed' }], 'EUR');
  assert.ok(commands.some((c) => c.props?.value === 'Renamed:EUR'));
  show([], 'EUR');
  assert.ok(commands.some((c) => c.props?.style?.height === '0px'));
});

test('a page list fills the native viewport before the first scroll and keeps its slots on scroll', (t) => {
  vi.stubGlobal('__bnViewport', { width: 390, height: 120, scale: 3 });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { root, commands, scroll } = mountList(t);
  const seen = new Set<number>();
  root.render(List, {
    data: rows,
    initialCount: 2,
    itemHeight: 40,
    renderItem({ item, index }) {
      seen.add(index);
      return h('span', null, item.id);
    },
  });
  // Three visible rows, a viewport on either side, and two boundary rows.
  assert.deepEqual(
    [...seen],
    Array.from({ length: 11 }, (_, index) => index),
  );
  seen.clear();
  commands.length = 0;
  scroll({ y: 160, height: 120 });
  assert.deepEqual([...seen], [11]);
  assert.ok(!commands.some((c) => c.op === 'move'));
});

test('a scroll renders the slot that takes a new row, not the List or the slots that keep theirs', (t) => {
  const { root, commands, scroll } = mountList(t);
  // The List reads data.length each time it renders; a slot reads its own row only.
  let listRenders = 0;
  const data = new Proxy(rows, {
    get(target, key) {
      if (key === 'length') listRenders++;
      return target[key];
    },
  });
  const calls = [];
  const renderItem = ({ item, index }) => {
    calls.push(index);
    return h('span', null, item.id);
  };
  root.render(List, { data, itemHeight: 40, initialCount: 2, renderItem });
  const layout = commands.find((c) => c.type === 'layout').listener.id;
  root.dispatchEvent(layout, { y: 0 });
  scroll({ y: 0, height: 40 });
  assert.deepEqual(calls, [0, 1, 2, 3, 4]);

  // One row further: one slot is rebound.
  listRenders = calls.length = commands.length = 0;
  scroll({ y: 80, height: 40 });
  assert.deepEqual(calls, [5]);
  assert.equal(listRenders, 0);
  assert.deepEqual(
    commands.filter((c) => c.props?.['data-bake-slot'] !== undefined).map((c) => [c.op, c.props.style.top]),
    [['update', '200px']],
  );

  // Inside the same row: nothing renders and nothing is sent.
  calls.length = commands.length = 0;
  scroll({ y: 90, height: 40 });
  assert.deepEqual(calls, []);
  assert.equal(listRenders, 0);
  assert.equal(commands.length, 0);

  // A jump: every slot takes a new row, the List still does not render.
  scroll({ y: 4000, height: 40 });
  assert.deepEqual(
    (calls as any).toSorted((a: number, b: number) => a - b),
    [99, 100, 101, 102, 103],
  );
  assert.equal(listRenders, 0);

  // A taller viewport needs more slots: the List renders them, and the rows it shows stay as they are.
  calls.length = 0;
  scroll({ y: 4000, height: 120 });
  assert.ok(listRenders > 0);
  assert.deepEqual(
    (calls as any).toSorted((a: number, b: number) => a - b),
    [97, 98, 104, 105, 106, 107],
  );
});

test('recycleItems preserves the compatible row and its native ref while pressing the rebound item', (t) => {
  const { root, commands, scroll } = mountList(t);
  const refs = new Map();
  const pressed = [];
  function Row({ item }) {
    const button = useRef(null);
    const [count, setCount] = useState(0);
    useLayoutEffect(() => {
      refs.set(item.id, button);
    }, [item]);
    return h(
      'button',
      {
        ref: button,
        onClick() {
          pressed.push(item.id);
          setCount((n) => n + 1);
        },
      },
      item.id + ':' + count,
    );
  }
  root.render(List, {
    data: rows,
    itemHeight: 40,
    initialCount: 3,
    overscan: 0,
    recycleItems: true,
    renderItem: ({ item }) => h(Row, { item }),
  });
  const original = refs.get('coin-0');
  const hostId = original.current;
  const click = commands.find((c) => c.id === hostId && c.type === 'click').listener.id;
  root.dispatchEvent(click, {});
  assert.ok(commands.some((c) => c.props?.value === 'coin-0:1'));
  commands.length = 0;
  scroll({ y: 40, height: 40 });
  assert.equal(refs.get('coin-3'), original);
  assert.equal(original.current, hostId);
  assert.ok(commands.some((c) => c.props?.value === 'coin-3:1'));
  assert.ok(!commands.some((c) => ['create', 'destroy', 'move', 'event'].includes(c.op)));
  root.dispatchEvent(click, {});
  assert.deepEqual(pressed, ['coin-0', 'coin-3']);
  assert.ok(commands.some((c) => c.props?.value === 'coin-3:2'));
});

// A host that applies the commands as the core does: the tree a screen shows, without ids.
let subscriber;
function modelHost(t, { handles: tracksHandles = true, App = List }: { handles?: boolean; App?: ElementType } = {}) {
  // Several screens in one test: `host.on` belongs to the screen that is rendering.
  const screen = { scroll: undefined };
  if (!(host.on as any).mock) {
    const spy = vi.spyOn(host, 'on').mockImplementation((_name, fn) => {
      const to = subscriber;
      to.scroll = fn;
      return () => {
        to.scroll = undefined;
      };
    });
    onTestFinished(() => spy.mockRestore());
  }
  function within(fn) {
    const previous = subscriber;
    subscriber = screen;
    try {
      return fn();
    } finally {
      subscriber = previous;
    }
  }
  const nodes = new Map();
  const top = [];
  const commands = [];
  const handles = new Set();
  const scrolls = [];
  function apply(c) {
    commands.push(c);
    const node = nodes.get(c.id);
    const siblings = c.parent == null ? top : nodes.get(c.parent)?.children;
    if (c.op === 'create') {
      assert.ok(!nodes.has(c.id), 'an id is created once');
      nodes.set(c.id, { id: c.id, type: c.type, props: c.props, children: [], events: new Map() });
    } else if (c.op === 'update') node.props = c.props;
    else if (c.op === 'insert' || c.op === 'move') {
      if (c.op === 'move') siblings.splice(siblings.indexOf(node), 1);
      if (c.before == null) siblings.push(node);
      else
        siblings.splice(
          siblings.findIndex((n) => n.id === c.before),
          0,
          node,
        );
    } else if (c.op === 'remove') siblings.splice(siblings.indexOf(node), 1);
    else if (c.op === 'destroy') nodes.delete(c.id);
    else if (c.op === 'event') {
      if (c.listener) node.events.set(c.type, c.listener.id);
      else node.events.delete(c.type);
    }
    assert.ok(c.op === 'create' || c.op === 'destroy' || node, c.op + ' of a live node');
  }
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    getPublicInstance: (_, id) => {
      handles.add(id);
      return { id, scrollTo: (to) => scrolls.push(to.top) };
    },
    hasPublicInstance: tracksHandles ? (id) => handles.has(id) : undefined,
    updates: { classify: () => 'update' },
    prepareBatch: (_, batch) => ({ apply: () => batch.commands.forEach(apply) }),
  });
  onTestFinished(() => root.dispose());
  const shape = (node) =>
    node.type === '#text'
      ? node.props.value
      : [node.type, node.props, [...node.events.keys()], node.children.map(shape)];
  const parent = (node) => [...nodes.values()].find((n) => n.children.includes(node));
  return {
    commands,
    nodes,
    handles,
    scrolls,
    parent,
    render: (props) => within(() => root.render(App, props)),
    scroll: (y, height = 80) => within(() => root.runInput(() => screen.scroll({ y, height }))),
    dispatch: (listener, payload = {}) => within(() => root.dispatchEvent(listener, payload)),
    run: (fn) => within(() => root.runInput(fn)),
    // The core's `layout` event: the List's box in the viewport (getBoundingClientRect).
    layout(rect) {
      const list = [...nodes.values()].find((n) => n.events.has('layout'));
      within(() => root.dispatchEvent(list.events.get('layout'), rect));
    },
    tree: () => JSON.stringify(top.map(shape)),
    find: (text) => [...nodes.values()].find((n) => n.type === '#text' && n.props.value === text),
    press(text) {
      let node = this.find(text);
      while (!node.events.has('click')) node = parent(node);
      this.dispatch(node.events.get('click'));
    },
  };
}

const structural = (c) => ['create', 'insert', 'move', 'remove', 'destroy'].includes(c.op);

test('by default a rebound row remounts its components and reuses its native views', (t) => {
  const log = [];
  function Row({ item }) {
    const [count, setCount] = useState(0);
    useLayoutEffect(() => {
      log.push('mount ' + item.id);
      return () => {
        log.push('unmount ' + item.id);
      };
    }, []);
    return h(
      'bake-container',
      { onClick: () => setCount((n) => n + 1) },
      h('bake-text', { className: 'name', style: { color: item.id.endsWith('1') ? 'red' : 'blue' } }, item.id),
      h('bake-text', null, 'taps ', count),
    );
  }
  const options = {
    data: rows,
    itemHeight: 40,
    initialCount: 4,
    overscan: 0,
    renderItem: ({ item }) => h(Row, { item }),
  };
  const reused = modelHost(t);
  reused.render(options);
  reused.scroll(0);
  reused.press('coin-0');
  assert.ok(reused.find('1'), 'the first row counted its tap');
  const firstRow = reused.find('coin-0').id;
  const oldListener = reused.nodes.get(reused.commands.find((c) => c.type === 'click').id).events.get('click');

  log.length = reused.commands.length = 0;
  reused.scroll(40);
  // Slot 0 now shows row 4: a new component (its count is 0 again, its effects ran) ...
  assert.deepEqual(log, ['unmount coin-0', 'mount coin-4']);
  assert.ok(!reused.find('coin-0') && !reused.find('1'));
  // ... in the views of the row it replaced: nothing was created, moved or destroyed.
  assert.deepEqual(reused.commands.filter(structural), []);
  assert.equal(reused.find('coin-4').id, firstRow);
  // A press still on its way to the old row reaches nobody; the new row counts its own.
  reused.dispatch(oldListener);
  assert.ok(!reused.find('1'));
  reused.press('coin-4');
  assert.ok(reused.find('1'));

  // The same scrolls with new views for every row end on the same screen.
  const fresh = modelHost(t);
  fresh.render({ ...options, recycleViews: false });
  fresh.scroll(0);
  fresh.press('coin-0');
  fresh.commands.length = 0;
  fresh.scroll(40);
  assert.ok(fresh.commands.some((c) => c.op === 'create') && fresh.commands.some((c) => c.op === 'destroy'));
  fresh.press('coin-4');
  for (const y of [400, 40, 4000, 0]) {
    reused.scroll(y);
    fresh.scroll(y);
    assert.equal(reused.tree(), fresh.tree().replaceAll(',"data-bake-recycle":"off"', ''), 'after scrolling to ' + y);
  }
  assert.throws(
    () => renderToStaticMarkup(h(List, { ...options, recycleViews: 'no' } as any)),
    /recycleViews must be true or false/,
  );
  // A host that cannot say which views the app holds hands over none.
  const blind = modelHost(t, { handles: false });
  blind.render(options);
  blind.scroll(0);
  blind.commands.length = 0;
  blind.scroll(40);
  assert.ok(blind.commands.some((c) => c.op === 'create') && blind.commands.some((c) => c.op === 'destroy'));
});

test('rows of different shapes reuse the views that match and replace the rest', (t) => {
  // Every third row has a badge, every fourth is a link with one child, row 5 is bare text, row 9
  // is empty and every seventh is two elements.
  function Row({ item, index }) {
    if (index === 5) return 'bare ' + item.id;
    if (index === 9) return null;
    if (index % 7 === 6)
      return [
        h('bake-text', { key: 'bake-container' }, 'first ' + item.id),
        h('bake-text', { key: 'bake-text' }, 'second'),
      ];
    if (index % 4 === 3) return h('bake-container', { className: 'link' }, h('bake-text', null, item.id));
    return h(
      'bake-container',
      { className: 'row' },
      index % 3 === 0 ? h('bake-text', null, 'badge') : null,
      h('bake-text', null, item.id),
      index % 2
        ? h('svg', { width: 8 }, h('path', { d: 'M0 0L' + index + ' 1', strokeWidth: 2 }))
        : h('bake-text', null, 'even'),
    );
  }
  const options = {
    data: rows.slice(0, 40),
    itemHeight: 40,
    initialCount: 3,
    overscan: 0,
    renderItem: ({ item, index }) => h(Row, { item, index }),
  };
  const reused = modelHost(t);
  const fresh = modelHost(t);
  reused.render(options);
  fresh.render({ ...options, recycleViews: false });
  let creates = 0;
  for (const y of [0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400, 600, 560, 1520, 240, 0, 120, 360, 0]) {
    reused.commands.length = fresh.commands.length = 0;
    reused.scroll(y);
    fresh.scroll(y);
    assert.equal(reused.tree(), fresh.tree().replaceAll(',"data-bake-recycle":"off"', ''), 'after scrolling to ' + y);
    creates +=
      reused.commands.filter((c) => c.op === 'create').length - fresh.commands.filter((c) => c.op === 'create').length;
  }
  assert.ok(creates < 0, 'matching views were reused');
  assert.equal(reused.nodes.size, fresh.nodes.size, 'no view was left behind');
});

test('a view that holds state of its own is never handed to another row', (t) => {
  const refs = [];
  function Row({ item }) {
    return h(
      'bake-container',
      null,
      h('bake-text', null, item.id),
      h('bake-textinput', { defaultValue: item.id }),
      h(
        'bake-text',
        {
          ref: (el) => {
            refs.push(el?.id ?? null);
          },
        },
        'note',
      ),
      h('bake-modal', null, 'more'),
      h('bake-text', null, 'after ', item.id),
    );
  }
  const options = {
    data: rows,
    itemHeight: 40,
    initialCount: 4,
    overscan: 0,
    renderItem: ({ item }) => h(Row, { item }),
  };
  const screen = modelHost(t);
  screen.render(options);
  screen.scroll(0);
  const [label, input, note, details, small] = screen
    .parent(screen.parent(screen.find('coin-0')))
    .children.map((n) => n.id);
  refs.length = screen.commands.length = 0;
  screen.scroll(40);
  // The label is plain: reused. The input (a typed value), the element a ref saw (listeners,
  // direct writes) and a modal (an open state) are new views.
  assert.equal(screen.parent(screen.find('coin-4')).id, label);
  const destroyed = screen.commands.filter((c) => c.op === 'destroy').map((c) => c.id);
  for (const id of [input, note, details]) assert.ok(destroyed.includes(id));
  assert.ok(!destroyed.includes(label) && !destroyed.includes(small));
  // The new views stand where the old ones stood, before the reused trailing text.
  const fresh = modelHost(t);
  fresh.render({ ...options, recycleViews: false });
  fresh.scroll(0);
  fresh.scroll(40);
  assert.equal(screen.tree(), fresh.tree().replaceAll(',"data-bake-recycle":"off"', ''));
  assert.equal(
    screen.commands.filter(
      (c) => c.op === 'create' && ['bake-textinput', 'bake-text', 'bake-modal', 'bake-container'].includes(c.type),
    ).length,
    3,
  );
  // The ref of the old row was cleared and the new row's ref got another element.
  assert.equal(refs[0], null);
  assert.ok(typeof refs[1] === 'number' && refs[1] !== note);

  // An element JS holds a handle of (an event target) is replaced with everything in it.
  const pressed = modelHost(t);
  pressed.render({
    data: rows,
    itemHeight: 40,
    initialCount: 4,
    overscan: 0,
    renderItem: ({ item }) => h('bake-container', { onClick() {} }, h('bake-text', null, item.id)),
  });
  pressed.scroll(0);
  const button = pressed.parent(pressed.parent(pressed.find('coin-0'))).id;
  pressed.handles.add(button);
  pressed.commands.length = 0;
  pressed.scroll(40);
  assert.ok(pressed.commands.some((c) => c.op === 'destroy' && c.id === button));
  assert.notEqual(pressed.parent(pressed.parent(pressed.find('coin-4'))).id, button);
  pressed.commands.length = 0;
  pressed.scroll(80);
  assert.deepEqual(pressed.commands.filter(structural), []);
});

// A scroll tells only the slots whose row changed. Whatever the moves (a row, a jump, up, down),
// the length of the data or the number of slots, every slot shows its row of the window.
test('after any scroll, data length or viewport change every slot shows its row of the window', (t) => {
  const host = modelHost(t);
  const itemHeight = 40;
  let data = rows.slice(0, 500);
  const options = () => ({
    data,
    itemHeight,
    initialCount: 4,
    overscan: 1,
    recycleItems: true,
    renderItem: ({ item }) => h('span', null, item.id),
  });
  host.render(options());
  let seed = 7;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  let y = 0,
    height = 80;
  for (let step = 0; step < 400; step++) {
    const pick = random(20);
    if (pick < 10) y += (random(5) - 2) * 40 + random(40);
    else if (pick < 13) y = random(data.length * itemHeight);
    else if (pick < 15) height = 40 + random(6) * 40;
    else if (pick < 17) {
      data = rows.slice(0, 1 + random(600));
      host.render(options());
    } else y += 7;
    y = Math.max(0, Math.min(y, Math.max(0, data.length * itemHeight - height)));
    host.scroll(y, height);
    // Each slot: its row from its top, its text the row's item.
    const slots = [...host.nodes.values()].filter((n) => n.props?.['data-bake-slot'] !== undefined && host.parent(n));
    const shown = slots
      .map((n) => {
        const row = parseFloat(n.props.style.top) / itemHeight;
        const text = n.children[0]?.children[0];
        assert.equal(
          text?.props.value,
          data[row]?.id,
          `step ${step}: slot ${n.props['data-bake-slot']} shows row ${row}`,
        );
        return row;
      })
      .sort((a, b) => a - b);
    assert.equal(new Set(shown).size, shown.length, `step ${step}: no row twice`);
    assert.equal(shown.at(-1) - shown[0], shown.length - 1, `step ${step}: one window of rows`);
    const firstVisible = Math.floor(y / itemHeight);
    const lastVisible = Math.min(data.length, Math.ceil((y + height) / itemHeight)) - 1;
    assert.ok(
      shown[0] <= firstVisible && shown.at(-1) >= lastVisible,
      `step ${step}: rows ${firstVisible}-${lastVisible} at y ${y}, height ${height} are in ${shown[0]}-${shown.at(-1)}`,
    );
  }
});

test('on the web a List with a style is its own scrollport with that style, as on native', async () => {
  // tests/rn-parity-suite: <List style={{ height: 108 }}> in a box with 106px inside is 106 tall and
  // scrolls inside itself; the web took the page-scrolling path and dropped the style.
  vi.resetModules();
  vi.stubGlobal('window', { scrollY: 0, innerHeight: 844, addEventListener() {}, removeEventListener() {} });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const { List: WebList } = await import('./list.js');
  const html = renderToStaticMarkup(
    h(WebList, {
      data: rows,
      itemHeight: 36,
      initialCount: 3,
      className: 'box',
      style: { height: 108 },
      renderItem: ({ item }: any) => h('span', null, item.id),
    }),
  );
  assert.match(html, /^<div[^>]*class="bake-view box"/, html);
  assert.match(html, /^<div[^>]*style="[^"]*overflow-y:auto[^"]*--bake-virtual-height:360000px[^"]*height:108px/, html);
  assert.doesNotMatch(html.split('>')[0], /(?<!-)height:360000px/, html);
  assert.doesNotMatch(html, /aria-hidden="true"/, html);
  assert.match(html, /top:72px;height:36px/, html);

  // Without a style it is still the page-scrolling list, as tall as its rows.
  const page = renderToStaticMarkup(
    h(WebList, {
      data: rows,
      itemHeight: 36,
      initialCount: 3,
      renderItem: ({ item }: any) => h('span', null, item.id),
    }),
  );
  assert.match(page, /height:360000px/, page);
});

test('a layout event while the page is scrolled keeps the window on the rows in view', (t) => {
  // examples/react-coin-list in the iOS Brownfield: a List with no style scrolls with the page.
  // The core's layout event is the List's box in the viewport (bn.rect: page position less the
  // page scroll); a commit while scrolled (a live price) sent it again, the List took it for its
  // page top and the window ran ahead of the viewport by the scroll: a white screen.
  const host = modelHost(t);
  const itemHeight = 40;
  host.render({
    data: rows,
    itemHeight,
    initialCount: 4,
    overscan: 1,
    recycleItems: true,
    renderItem: ({ item }) => h('span', null, item.id),
  });
  const pageTop = 100;
  host.layout({ x: 0, y: pageTop, width: 390, height: rows.length * itemHeight });
  for (const y of [0, 400, 4000, 40_000, 4000]) {
    host.scroll(y, 80);
    host.layout({ x: 0, y: pageTop - y, width: 390, height: rows.length * itemHeight });
    const shown = [...host.nodes.values()]
      .filter((n) => n.props?.['data-bake-slot'] !== undefined && host.parent(n))
      .map((n) => parseFloat(n.props.style.top) / itemHeight)
      .sort((a, b) => a - b);
    const firstVisible = Math.floor(Math.max(0, y - pageTop) / itemHeight);
    const lastVisible = Math.ceil((y + 80 - pageTop) / itemHeight) - 1;
    assert.ok(
      shown[0] <= firstVisible && shown.at(-1) >= lastVisible,
      `scrolled ${y}: rows ${firstVisible}-${lastVisible} in view, the window is ${shown[0]}-${shown.at(-1)}`,
    );
  }
});

test('a native List sends the style of the app and no flex-shrink of its own', (t) => {
  // The layout of these styles is in bake-core/tests/list_shrinks.rs, the web's in tests/style-order/list-height.test.ts.
  for (const style of [{ height: 108 }, { height: 108, flexShrink: 0 }]) {
    const host = modelHost(t);
    host.render({ data: rows, itemHeight: 36, initialCount: 3, style, renderItem: ({ item }) => item.id });
    const list = [...host.nodes.values()].find((n) => n.type === 'bake-list');
    assert.deepEqual(list.props.style, style);
  }
});

test('native List passes listFlags and natural-height slots for dynamic chat timelines', (t) => {
  const host = modelHost(t);
  const scrollEvents: any[] = [];
  host.render({
    data: rows.slice(0, 5),
    estimatedItemHeight: 72,
    stickyToBottom: true,
    alignToEnd: true,
    inverted: true,
    initialCount: 3,
    recycleViews: false,
    style: { flex: 1 },
    onScroll: (ev: any) => scrollEvents.push(ev),
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  const listNode = [...host.nodes.values()].find((n) => n.type === 'bake-list');
  assert.ok(listNode, 'renders native bake-list even with recycleViews: false');
  assert.equal(listNode.props.listItemCount, 5);
  assert.equal(listNode.props.listItemHeight, 72);
  // DYNAMIC_HEIGHT (1) | STICKY_BOTTOM (2) | ALIGN_END (4) | INVERTED (8) = 15
  assert.equal(listNode.props.listFlags, 15);
  assert.deepEqual(listNode.props.style, { flex: 1 });
  const slotNodes = listNode.children;
  assert.equal(slotNodes.length, 3);
  for (const s of slotNodes) {
    assert.equal(s.props.style.width, '100%');
    assert.equal(s.props.style.height, undefined, 'dynamic slots use natural Taffy height');
    assert.equal(s.props['data-bake-recycle'], 'off');
  }
  const scrollListenerId = listNode.events.get('scroll');
  assert.ok(scrollListenerId, 'scroll listener registered on native bake-list');
  host.dispatch(scrollListenerId, {
    nativeEvent: {
      contentOffset: { x: 0, y: 120 },
      contentSize: { width: 390, height: 360 },
      layoutMeasurement: { width: 390, height: 240 },
      isAtEnd: true,
    },
  });
  assert.deepEqual(scrollEvents, [{ scrollOffset: 120, contentHeight: 360, viewportHeight: 240, isAtEnd: true }]);
});

test('web dynamic & inverted List renders natural-height rows with unified top-down offsets', async () => {
  vi.resetModules();
  vi.stubGlobal('window', { scrollY: 0, innerHeight: 844, addEventListener() {}, removeEventListener() {} });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const { List: WebList } = await import('./list.js');
  const sample = [{ id: 'newest' }, { id: 'older' }];
  const html = renderToStaticMarkup(
    h(WebList, {
      data: sample,
      estimatedItemHeight: 60,
      stickyToBottom: true,
      inverted: true,
      style: { height: 300 },
      renderItem: ({ item }: any) => h('span', null, item.id),
    }),
  );
  assert.match(html, /^<div[^>]*role="list"[^>]*class="bake-view"/, html);
  assert.match(html, /--bake-virtual-height:120px/, html);
  assert.match(html, /top:60px/, html);
  assert.match(html, /top:0px/, html);
  // Dynamic rows must not lock height:60px inline
  assert.doesNotMatch(html, /data-bake-slot="0"[^>]*height:60px/, html);
});

test('List fails closed on invalid dynamic and timeline prop combinations', () => {
  assert.throws(
    () =>
      renderToStaticMarkup(
        h(List as any, { data: rows.slice(0, 2), renderItem: ({ item }: any) => h('span', null, item.id) }),
      ),
    /itemHeight or estimatedItemHeight/,
  );
  assert.throws(
    () =>
      renderToStaticMarkup(
        h(List as any, {
          data: rows.slice(0, 2),
          itemHeight: 40,
          estimatedItemHeight: 40,
          style: { height: 200 },
          renderItem: ({ item }: any) => h('span', null, item.id),
        }),
      ),
    /either itemHeight or estimatedItemHeight, not both/,
  );
  assert.throws(
    () =>
      renderToStaticMarkup(
        h(List as any, {
          data: rows.slice(0, 2),
          estimatedItemHeight: 40,
          renderItem: ({ item }: any) => h('span', null, item.id),
        }),
      ),
    /requires an explicit style/,
  );
  assert.throws(
    () =>
      renderToStaticMarkup(
        h(List as any, {
          ref: { current: null },
          data: rows.slice(0, 2),
          itemHeight: 40,
          renderItem: ({ item }: any) => h('span', null, item.id),
        }),
      ),
    /requires an explicit style/,
  );
});

test('native List clears stale slotPositions across empty->repopulate and emits prepend & scrollToIndex commands', (t) => {
  const host = modelHost(t);
  const listRef: { current: any } = { current: null };
  const initial = rows.slice(0, 10);
  host.render({
    ref: listRef,
    data: initial,
    estimatedItemHeight: 60,
    initialCount: 3,
    style: { flex: 1 },
    keyExtractor: (item: any) => item.id,
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  const listNode = [...host.nodes.values()].find((n) => n.type === 'bake-list');
  const bindId = listNode.events.get('bind');
  // Simulate scrolled bind on slot 0 -> row 8, then empty the list, then re-populate with 2 items.
  host.dispatch(bindId, { type: 'bind', slot: 0, position: 8 });
  host.render({
    ref: listRef,
    data: [],
    estimatedItemHeight: 60,
    initialCount: 3,
    style: { flex: 1 },
    keyExtractor: (item: any) => item.id,
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  const repopulated = [{ id: 'fresh-0' }, { id: 'fresh-1' }];
  host.render({
    ref: listRef,
    data: repopulated,
    estimatedItemHeight: 60,
    initialCount: 3,
    style: { flex: 1 },
    keyExtractor: (item: any) => item.id,
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  assert.ok(host.find('fresh-0'), 'slot 0 renders fresh-0 instead of blank stale row 8');
  assert.ok(host.find('fresh-1'));

  // Prepend 2 items at index 0 -> the host hears that two rows came before row 0.
  const prepended = [{ id: 'older-1' }, { id: 'older-0' }, ...repopulated];
  host.render({
    ref: listRef,
    data: prepended,
    estimatedItemHeight: 60,
    initialCount: 3,
    style: { flex: 1 },
    keyExtractor: (item: any) => item.id,
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  assert.equal(listNode.props['data-bake-list-rows'], '1:0:0:2');

  // scrollToIndex emits data-bake-scroll-index="1:2:1:1": the index counts in the rows after change 1.
  host.run(() => listRef.current.scrollToIndex({ index: 2, animated: true }));
  assert.equal(listNode.props['data-bake-scroll-index'], '1:2:1:1');
});

test('scrollToIndex counts in the rows that the list shows at the call', (t) => {
  const list: { current: any } = { current: null };
  let add;
  function App({ inEffect }) {
    const [data, setData] = useState(rows.slice(0, 10));
    add = () => setData([{ id: 'older' }, ...data, { id: 'newer' }]);
    useLayoutEffect(() => {
      if (inEffect && data.length === 12) list.current.scrollToIndex({ index: 11 });
    }, [data, inEffect]);
    return h(List, {
      ref: list,
      data,
      itemHeight: 60,
      initialCount: 3,
      style: { flex: 1 },
      keyExtractor: (item: any) => item.id,
      renderItem: ({ item }: any) => h('span', null, item.id),
    });
  }
  let host;
  const sent = () => {
    const { props } = [...host.nodes.values()].find((n) => n.type === 'bake-list');
    return [props['data-bake-list-rows'], props['data-bake-scroll-index']];
  };
  host = modelHost(t, { App: App as any });
  host.render({ inEffect: true });
  host.run(() => add());
  assert.deepEqual(sent(), ['1:0:0:1', '1:11:0:1'], 'a layout effect after the render has the new rows');

  host = modelHost(t, { App: App as any });
  host.render({ inEffect: false });
  host.run(() => {
    add();
    list.current.scrollToIndex({ index: 11 });
  });
  assert.deepEqual(sent(), ['1:0:0:1', '1:9:0:0'], 'in the event itself the last old row is the limit');

  host = modelHost(t, { App: App as any });
  host.render({ inEffect: false });
  host.run(() => {
    add();
    list.current.scrollToEnd();
  });
  assert.deepEqual(sent(), ['1:0:0:1', '1:end:0:0'], 'the end is the one after the rows of the same commit');
});

test('the last scroll call of an event wins in a native List, and an offset alone renders nothing', (t) => {
  const host = modelHost(t);
  const listRef: { current: any } = { current: null };
  let renders = 0;
  const data = new Proxy(rows.slice(0, 4), {
    get(target, key) {
      if (key === 'length') renders += 1;
      return Reflect.get(target, key);
    },
  });
  host.render({
    ref: listRef,
    data,
    itemHeight: 60,
    style: { flex: 1 },
    renderItem: ({ item }: any) => h('span', null, item.id),
  });
  const listNode = [...host.nodes.values()].find((n) => n.type === 'bake-list');
  const offsets = host.scrolls;
  host.run(() => {
    listRef.current.scrollToIndex({ index: 3 });
    listRef.current.scrollToOffset({ offset: 90 });
  });
  assert.deepEqual([listNode.props['data-bake-scroll-index'], offsets], [undefined, [90]]);
  host.run(() => {
    listRef.current.scrollToIndex({ index: 3 });
    listRef.current.scrollToEnd();
  });
  assert.deepEqual([listNode.props['data-bake-scroll-index'], offsets], ['3:end:0:0', [90]]);
  host.run(() => {
    listRef.current.scrollToOffset({ offset: 90 });
    listRef.current.scrollToIndex({ index: 3 });
  });
  assert.deepEqual([listNode.props['data-bake-scroll-index'], offsets], ['4:3:0:0', [90, 90]]);

  renders = 0;
  for (let i = 0; i < 3; i++) host.run(() => listRef.current.scrollToOffset({ offset: 90 }));
  assert.deepEqual([renders, offsets.length], [0, 5], 'no index waits any more');
  host.run(() => {
    listRef.current.scrollToEnd({ animated: true });
    listRef.current.scrollToOffset({ offset: 90 });
  });
  assert.deepEqual([listNode.props['data-bake-scroll-index'], offsets.length], [undefined, 6], 'the end waits no more');
  host.run(() => {
    listRef.current.scrollToOffset({ offset: 90 });
    listRef.current.scrollToEnd();
  });
  assert.deepEqual([listNode.props['data-bake-scroll-index'], offsets.length], ['6:end:0:0', 7], 'the end is the last');
});

test('StrictMode preserves committed List slots across an abandoned empty render', (t) => {
  function run(interrupt) {
    const events = [];
    const pending = new Promise(() => {});
    function Hold(): never {
      events.push('suspended');
      throw pending;
    }
    function Row({ id }) {
      useLayoutEffect(() => {
        events.push('bind ' + id);
        return () => {
          events.push('unbind ' + id);
        };
      }, [id]);
      return h('bake-text', null, id);
    }
    function App({ data, suspend }) {
      return h(
        StrictMode,
        null,
        h(List<{ id: string }>, {
          data,
          itemHeight: 40,
          initialCount: 3,
          style: { height: 80 },
          renderItem: ({ item }) => h(Row, { id: item.id }),
        }),
        suspend ? h(Hold) : null,
      );
    }
    const screen = modelHost(t, { App });
    screen.render({ data: rows });
    const list = [...screen.nodes.values()].find((node) => node.type === 'bake-list');
    const bind = (position) => screen.dispatch(list.events.get('bind'), { slot: 1, position });
    bind(6);
    assert.ok(screen.find('coin-6'));
    const slots = list.children.slice();
    events.length = screen.commands.length = 0;
    if (interrupt) {
      screen.render({ data: [], suspend: true });
      assert.ok(events.includes('suspended'));
      assert.equal(screen.commands.length, 0);
    }
    screen.render({ data: rows.slice(0, 9) });
    assert.ok(list.children.every((slot, i) => slot === slots[i]));
    const beforeBind = screen.tree();
    bind(7);
    const afterBind = screen.tree();
    screen.render({ data: [] });
    assert.equal(list.children.length, 0);
    screen.render({ data: rows.slice(0, 10) });
    assert.ok(screen.find('coin-1'));
    assert.ok(!screen.find('coin-7'));
    bind(8);
    assert.ok(screen.find('coin-8'));
    return { beforeBind, afterBind, calls: events.filter((e) => e !== 'suspended') };
  }
  assert.deepEqual(run(true), run(false));
});

test('a native List keeps its subscription across data and inline renderItem changes', (t) => {
  const { root, commands } = mountList(t);
  const data = rows.slice(0, 5);
  const seen = [];
  const lifecycle = [];
  function Child({ item }) {
    useLayoutEffect(() => {
      lifecycle.push('mount');
      return () => {
        lifecycle.push('unmount');
      };
    }, []);
    seen.push(item.id);
    return h('bake-text', null, item.id);
  }
  const renderItem = ({ item }) => h(Child, { item });
  const props = { data, renderItem, initialCount: 1, recycleItems: true, itemHeight: 40, style: { height: 40 } };
  root.render(List, props);
  const bind = commands.find((c) => c.type === 'bind').listener.id;
  const next = data.slice();
  root.render(List, { ...props, data: next });
  root.dispatchEvent(bind, { slot: 0, position: 2 });
  assert.equal(seen.at(-1), 'coin-2');
  root.render(List, { ...props, data: next, renderItem: ({ item }) => h(Child, { item }) });
  root.dispatchEvent(bind, { slot: 0, position: 3 });
  assert.equal(seen.at(-1), 'coin-3');
  assert.deepEqual(lifecycle, ['mount']);
  root.render(List, { ...props, data: [] });
  seen.length = 0;
  root.dispatchEvent(bind, { slot: 0, position: 4 });
  assert.deepEqual(seen, []);
  assert.deepEqual(lifecycle, ['mount', 'unmount']);
});

test('a retained renderItem slot renders once per shrink or data replacement', async (t) => {
  const { root, commands } = mountList(t);
  const calls = [];
  const renderItem = ({ item }) => {
    calls.push(item);
    return item;
  };
  const show = (data) =>
    root.render(List, { data, itemHeight: 40, initialCount: 1, style: { height: 40 }, renderItem });

  show(['a', 'b', 'c']);
  const listener = commands.find((c) => c.type === 'bind').listener.id;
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
});

for (const listCase of listRootCases) {
  test('a page-scrolled React List shows the rows at the scroll position: ' + listCase.name, (t) => {
    const { root, commands, scroll } = mountList(t);
    const seen = new Set<number>();
    root.render(List, {
      data: rows,
      itemHeight: 40,
      initialCount: 4,
      overscan: 0,
      renderItem({ index }) {
        seen.add(index);
        return h('span', null, String(index));
      },
    });
    const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'layout').listener.id;
    checkListRootCase(listCase, { seen, layoutListener, scroll, dispatchEvent: (id, e) => root.dispatchEvent(id, e) });
  });
}

test('a React onLayout handler under an offset root receives only the documented keys', (t) => {
  const { root, commands } = mountList(t);
  const events = [];
  root.render(() => h('bake-container', { onLayout: (e) => events.push(e) } as any), {});
  const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'layout').listener.id;
  sendLayout(appLayoutPlacement, layoutListener, (id, e) => root.dispatchEvent(id, e));
  assert.equal(events.length, 1);
  checkAppLayoutEvent(events[0]);
});

test('React List with layout="masonry" encodes masonry flags, column count, and CSS gaps', (t) => {
  const sample = Array.from({ length: 6 }, (_, i) => ({ id: 'card-' + i }));
  const html = renderToStaticMarkup(
    h(List<{ id: string }>, {
      data: sample,
      estimatedItemHeight: 160,
      layout: 'masonry',
      numColumns: 3,
      style: { height: 480, gap: 10 },
      renderItem({ item }) {
        return h('span', null, item.id);
      },
    }),
  );
  assert.match(html, /listFlags="81"/);
  assert.match(html, /gap:10px/);
  assert.match(html, /card-0/);
  assert.match(html, /card-5/);

  const { root, commands } = mountList(t);
  root.render(List, {
    data: sample,
    estimatedItemHeight: 160,
    layout: 'masonry',
    numColumns: 3,
    style: { flex: 1, columnGap: 8, rowGap: 12 },
    renderItem({ item }) {
      return h('span', null, item.id);
    },
  });
  const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
  assert.ok(list, 'expected native bake-list element');
  assert.equal(isMasonryListFlags(list.props.listFlags), true);
  assert.equal(decodeListColumns(list.props.listFlags), 3);
  assert.ok((list.props.listFlags & (LIST_FLAG_DYNAMIC_HEIGHT | LIST_FLAG_MASONRY)) !== 0);
  assert.equal(list.props.style.columnGap, 8);
  assert.equal(list.props.style.rowGap, 12);
});

test('a native masonry list respects an explicit bake count', (t) => {
  const { root } = mountList(t);
  const shown: string[] = [];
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
});

test('web List ResizeObserver and deferred measure rounds follow layout switches (list -> masonry -> list)', async () => {
  vi.resetModules();
  const resizeObservers: Array<{ targets: Set<any>; callback: () => void; disconnected: boolean }> = [];
  class FakeResizeObserver {
    entry: { targets: Set<any>; callback: () => void; disconnected: boolean };
    constructor(callback: () => void) {
      this.entry = { targets: new Set(), callback, disconnected: false };
      resizeObservers.push(this.entry);
    }
    observe(target: any) {
      this.entry.targets.add(target);
    }
    unobserve(target: any) {
      this.entry.targets.delete(target);
    }
    disconnect() {
      this.entry.disconnected = true;
      this.entry.targets.clear();
    }
  }
  const frames = new Map<number, () => void>();
  let nextFrameId = 1;
  vi.stubGlobal('window', { scrollY: 0, innerHeight: 844, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('getComputedStyle', () => ({ columnGap: '0px', rowGap: '0px', gap: '0px' }));
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    const id = nextFrameId++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id);
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const { createElement: hWeb } = await import('react');
  const { reactRenderer: webRenderer } = await import('./native-reconciler.js');
  const { List: WebList } = await import('./list.js');

  const rowHeights = new Map<number, number>();
  const nodes = new Map<number, { type: string; props: Record<string, any> }>();
  const handles = new Map<number, any>();
  let containerHeight = 300;
  const root = webRenderer.createRoot({
    id: 'web',
    events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance(_type: string, id: number) {
      let handle = handles.get(id);
      if (!handle) {
        handle = {
          id,
          get clientHeight() {
            return containerHeight;
          },
          clientWidth: 320,
          scrollTop: 0,
          addEventListener() {},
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
      };
    },
  });
  onTestFinished(() => root.dispose());

  const findListNode = () => [...nodes.values()].find((n) => n.props?.role === 'list')!;
  const findSlotEntry = (slot: number) => [...nodes.entries()].find(([, n]) => n.props?.['data-bake-slot'] === slot)!;
  const triggerRowResize = (slot: number) => {
    const [id] = findSlotEntry(slot);
    const target = handles.get(id);
    assert.ok(target, `missing handle for slot ${slot}`);
    let fired = 0;
    for (const ro of resizeObservers) {
      if (!ro.disconnected && ro.targets.has(target)) {
        fired++;
        root.runInput(() => ro.callback());
      }
    }
    assert.ok(fired > 0, `expected active ResizeObserver for slot ${slot}`);
  };

  const sample = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const renderList = (props: Record<string, any>) =>
    root.render(WebList, {
      data: sample,
      estimatedItemHeight: 60,
      keyExtractor: (item: any) => item.id,
      style: { height: containerHeight },
      renderItem: ({ item }: any) => hWeb('span', null, item.id),
      ...props,
    });

  // 1. Mount in list mode: initial measure updates row 0 to 90px.
  rowHeights.set(0, 90);
  renderList({ layout: 'list' });
  assert.equal(findSlotEntry(1)[1].props.style.top, '90px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '270px');

  // 2. Switch list -> masonry: mounted rows re-measure (row 0 = 90px locks row 3 into col 0 at 90px),
  // then ResizeObserver updates must hit the new masonry layout and shift row 3 down to 140px.
  renderList({ layout: 'masonry', numColumns: 2 });
  assert.equal(findSlotEntry(3)[1].props.style.top, '90px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '150px');
  rowHeights.set(0, 140);
  triggerRowResize(0);
  assert.equal(findSlotEntry(3)[1].props.style.top, '140px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '200px');

  // With row 0 already tall at the first measurement, row 3 instead starts
  // under rows 1 and 2. A subsequent resize must keep it in that column.
  renderList({ layout: 'list' });
  rowHeights.set(0, 130);
  renderList({ layout: 'masonry', numColumns: 2 });
  rowHeights.set(0, 140);
  triggerRowResize(0);
  assert.equal(findSlotEntry(3)[1].props.style.top, '120px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '180px');

  // 3. Switch masonry -> list: ResizeObserver updates must hit the recreated list layout.
  renderList({ layout: 'list' });
  rowHeights.set(0, 130);
  triggerRowResize(0);
  assert.equal(findSlotEntry(1)[1].props.style.top, '130px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '310px');

  // 4. Deferred measure rounds after layout switch must check hasRow against layoutRef.current, not the initial 4-item layout.
  const grown = Array.from({ length: 30 }, (_, i) => ({ id: 'item-' + i }));
  containerHeight = 2000;
  rowHeights.clear();
  renderList({ data: grown, layout: 'list', initialCount: 30, style: { height: containerHeight } });
  for (let step = 1; step <= 40 && frames.size === 0; step++) {
    rowHeights.set(0, 60 + step);
    triggerRowResize(0);
  }
  assert.equal(frames.size, 1, 'expected MEASURE_ROUNDS to schedule a deferred flush frame');
  const row29TopBefore = parseFloat(findSlotEntry(29)[1].props.style.top);
  rowHeights.set(28, 115);
  triggerRowResize(28);
  assert.equal(parseFloat(findSlotEntry(29)[1].props.style.top), row29TopBefore, 'queued until next frame');
  for (const [id, cb] of [...frames]) {
    frames.delete(id);
    root.runInput(() => cb());
  }
  assert.equal(parseFloat(findSlotEntry(29)[1].props.style.top), row29TopBefore + 55);
});

test('web List re-measures mounted rows across list -> masonry(1 col) -> list without ResizeObserver callbacks', async () => {
  vi.resetModules();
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
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const { createElement: hWeb } = await import('react');
  const { reactRenderer: webRenderer } = await import('./native-reconciler.js');
  const { List: WebList } = await import('./list.js');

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
  const root = webRenderer.createRoot({
    id: 'web',
    events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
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
      };
    },
  });
  onTestFinished(() => root.dispose());

  const findListNode = () => [...nodes.values()].find((n) => n.props?.role === 'list')!;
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
    assert.equal(findListNode().props.style['--bake-virtual-height'], '360px', `${phase}: virtual height`);
  };

  const sample = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const keyExtractor = (item: any) => item.id;
  const renderItem = ({ item }: any) => hWeb('span', null, item.id);
  const style = { height: containerHeight };
  const renderList = (extra: Record<string, any>) =>
    root.render(WebList, {
      data: sample,
      estimatedItemHeight: 60,
      keyExtractor,
      style,
      renderItem,
      ...extra,
    });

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
});

test('native React List requests exact visible rows without subscribing to scroll', (t) => {
  const { root, commands } = mountList(t);
  const events: unknown[] = [];
  root.render(List, {
    data: ['a', 'b', 'c', 'd'], itemHeight: 40, style: { height: 80 },
    layout: 'masonry', numColumns: 2,
    renderItem: ({ item }) => h('span', null, item),
    onVisibleItemsChange: (event) => events.push(event),
  });
  const list = commands.find((c) => c.op === 'create' && c.type === 'bake-list');
  assert.equal(list.props.listFlags, (1 << 11) | (1 << 5) | (1 << 4));
  assert.equal(commands.some((c) => c.type === 'scroll' && c.listener), false);
  const change = commands.find((c) => c.type === 'visibleitemschange');
  root.dispatchEvent(change.listener.id, { type: 'visibleitemschange', indices: [0, 1, 3] });
  assert.deepEqual(events, [{ indices: [0, 1, 3] }]);
});

test('native React masonry List emits data-bake-list-full-width alongside row edits and clears on empty/absent', (t) => {
  const host = modelHost(t);
  type FeedItem = { id: string; kind: 'header' | 'section' | 'card' | 'footer' };
  const isFullWidth = (item: FeedItem) => item.kind !== 'card';
  const renderItem = ({ item }: { item: FeedItem }) => h('span', null, item.id);

  // Ordinary masonry without isFullWidth omits the attribute
  const plainData: FeedItem[] = [
    { id: 'c0', kind: 'card' },
    { id: 'c1', kind: 'card' },
  ];
  host.render({
    data: plainData,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 4,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    renderItem,
  });
  const listNode = [...host.nodes.values()].find((n) => n.type === 'bake-list');
  assert.equal(listNode.props['data-bake-list-full-width'], undefined);
  assert.equal('isFullWidth' in listNode.props, false, 'callback must never be forwarded to native host');

  // Initial snapshot with header, section, and footer
  const feed: FeedItem[] = [
    { id: 'h0', kind: 'header' },
    { id: 'c0', kind: 'card' },
    { id: 'c1', kind: 'card' },
    { id: 's0', kind: 'section' },
    { id: 'c2', kind: 'card' },
    { id: 'f0', kind: 'footer' },
  ];
  host.render({
    data: feed,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 6,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    isFullWidth,
    renderItem,
  });
  assert.equal(listNode.props['data-bake-list-full-width'], '0:3:5');
  assert.equal('isFullWidth' in listNode.props, false);

  // Prepend 2 cards -> data-bake-list-rows and data-bake-list-full-width update together
  const prepended: FeedItem[] = [{ id: 'p0', kind: 'card' }, { id: 'p1', kind: 'card' }, ...feed];
  host.render({
    data: prepended,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 6,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    isFullWidth,
    renderItem,
  });
  assert.equal(listNode.props['data-bake-list-rows'], '1:0:0:1;2:0:0:2');
  assert.equal(listNode.props['data-bake-list-full-width'], '2:5:7');

  // Predicate change on the SAME data reference updates full-width indices immediately
  host.render({
    data: prepended,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 6,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    isFullWidth: (item: FeedItem) => item.kind === 'section',
    renderItem,
  });
  assert.equal(listNode.props['data-bake-list-full-width'], '5');

  // Empty string clears when no items match
  host.render({
    data: prepended,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 6,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    isFullWidth: () => false,
    renderItem,
  });
  assert.equal(listNode.props['data-bake-list-full-width'], '');

  // Removing isFullWidth prop clears attribute (undefined)
  host.render({
    data: prepended,
    layout: 'masonry',
    numColumns: 2,
    estimatedItemHeight: 120,
    initialCount: 6,
    style: { flex: 1, gap: 8 },
    keyExtractor: (item: FeedItem) => item.id,
    renderItem,
  });
  assert.equal(listNode.props['data-bake-list-full-width'], undefined);
});

test('web React masonry List lays out full-width rows, remeasures stable keys, recycles slots, and scrolls to sections', async () => {
  vi.resetModules();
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
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const { createElement: hWeb } = await import('react');
  const { reactRenderer: webRenderer } = await import('./native-reconciler.js');
  const { List: WebList } = await import('./list.js');

  const rowHeights = new Map<number, number>([
    [0, 90],
    [1, 100],
    [2, 150],
    [3, 70],
    [4, 100],
  ]);
  const nodes = new Map<number, { type: string; props: Record<string, any> }>();
  const handles = new Map<number, any>();
  const containerHeight = 300;
  const root = webRenderer.createRoot({
    id: 'web',
    events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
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
      };
    },
  });
  onTestFinished(() => root.dispose());

  const findListNode = () => [...nodes.values()].find((n) => n.props?.role === 'list')!;
  const slotNodes = () => [...nodes.values()].filter((n) => n.props?.['data-bake-slot'] !== undefined);
  const findSlot = (slot: number) => slotNodes().find((n) => n.props['data-bake-slot'] === slot)!;

  type Row = { id: string; full: boolean };
  const feed: Row[] = [
    { id: 'header', full: true },
    { id: 'c0', full: false },
    { id: 'c1', full: false },
    { id: 'sec0', full: true },
    { id: 'c2', full: false },
  ];
  const listRef: { current: any } = { current: null };
  const renderList = (extra: Record<string, any> = {}) =>
    root.render(WebList, {
      ref: listRef,
      data: feed,
      layout: 'masonry',
      numColumns: 2,
      estimatedItemHeight: 100,
      overscan: 0,
      keyExtractor: (item: Row) => item.id,
      isFullWidth: (item: Row) => item.full,
      style: { height: containerHeight, gap: 8 },
      renderItem: ({ item }: { item: Row }) => hWeb('span', null, item.id),
      ...extra,
    });

  renderList();

  // Exact issue #351 table tops & rects, with no duplicate slots for spanning rows
  assert.equal(findSlot(0).props.style.top, '0px');
  assert.equal(findSlot(0).props.style.left, '0px');
  assert.equal(findSlot(0).props.style.width, '408px');
  assert.equal(findSlot(1).props.style.top, '98px');
  assert.equal(findSlot(1).props.style.left, '0px');
  assert.equal(findSlot(1).props.style.width, '200px');
  assert.equal(findSlot(2).props.style.top, '98px');
  assert.equal(findSlot(2).props.style.left, '208px');
  assert.equal(findSlot(2).props.style.width, '200px');
  assert.equal(findSlot(3).props.style.top, '256px');
  assert.equal(findSlot(3).props.style.left, '0px');
  assert.equal(findSlot(3).props.style.width, '408px');
  assert.equal(findListNode().props.style['--bake-virtual-height'], '434px');
  const renderedSlots = slotNodes().map((n) => n.props['data-bake-slot']);
  assert.equal(new Set(renderedSlots).size, renderedSlots.length, 'each spanning row renders once');

  // scrollToIndex on interior section 3
  root.runInput(() => listRef.current.scrollToIndex({ index: 3 }));
  const [listId] = [...nodes.entries()].find(([, n]) => n.props?.role === 'list')!;
  const listHandle = handles.get(listId);
  assert.equal(listHandle.scrollTop, 134); // clamped to maxScroll = 434 - 300 = 134
  assert.equal(findSlot(4).props.style.top, '334px');
  assert.equal(findSlot(4).props.style.width, '200px');

  // Stable key card -> section -> card remeasures without ResizeObserver callbacks
  rowHeights.set(1, 55);
  const promoted: Row[] = [feed[0], { id: 'c0', full: true }, feed[2], feed[3], feed[4]];
  renderList({ data: promoted });
  assert.equal(findSlot(1).props.style.width, '408px');
  assert.equal(findSlot(1).props.style.left, '0px');
  // c1 (index 2) now sits below promoted c0 (top = 98 + 55 + 8 = 161)
  assert.equal(findSlot(2).props.style.top, '161px');

  rowHeights.set(1, 130);
  renderList({ data: promoted, isFullWidth: (item: Row) => item.id === 'header' || item.id === 'sec0' });
  assert.equal(findSlot(1).props.style.width, '200px');
  assert.equal(findSlot(2).props.style.top, '98px');
  assert.equal(findSlot(3).props.style.top, '256px');

  // recycleItems: true card -> section -> card slot reuse
  renderList({ recycleItems: true, overscan: 1 });
  assert.equal(findSlot(0).props.style.width, '408px');
  assert.equal(findSlot(1).props.style.width, '200px');
  assert.equal(findSlot(3).props.style.width, '408px');
});
