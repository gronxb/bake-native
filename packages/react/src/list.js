import { createElement as h, Fragment, memo, useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { jsx } from 'react/jsx-runtime';
import { host } from '@bake-native/core';
import { virtualFirst, virtualPool, virtualSlotRow } from '@bake-native/core/host';
import { requiredListProps, validateListProp } from './list.contract.js';
import { hostStyle, styleKind } from './style.js';

// A List given a style is a View-like scrollport on the web, as `bake-list` is on native.
const listKind = styleKind('ScrollView', undefined);

const web = typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web';
const defaultKey = (item, index) => String(item?.key ?? item?.id ?? index);

const Slot = /* @__PURE__ */ memo(function Slot({
  slot,
  index,
  itemHeight,
  item,
  keyExtractor,
  recycleItems,
  recycleViews,
  renderItem,
}) {
  let content = renderItem({ item, index });
  if (!recycleItems) {
    const key = keyExtractor(item, index);
    if (typeof key !== 'string')
      throw new Error('keyExtractor must return a stable string key, such as item.id or String(index).');
    content = h(Fragment, { key }, content);
  }
  return h(
    'div',
    {
      'data-bake-slot': slot,
      style: {
        position: 'absolute',
        left: '0px',
        right: '0px',
        top: index * itemHeight + 'px',
        height: itemHeight + 'px',
      },
      'data-bake-recycle': recycleViews ? undefined : 'off',
    },
    content,
  );
});

// The rendered window: its first row and the number of slots. The first row lives outside React
// state so a scroll that moves the window renders the slots whose row changed and nothing else.
// The List and the other slots are not rendered again, and a scroll inside one row renders nothing.
function createWindow(pool) {
  // Each slot's listener, by slot: a move of the window tells only the slots whose row changed.
  const listeners = [];
  const win = {
    first: 0,
    pool,
    count: Infinity,
    subscribe(slot, listener) {
      listeners[slot] = listener;
      return () => {
        if (listeners[slot] === listener) listeners[slot] = undefined;
      };
    },
    set(first, pool, count) {
      if (win.first === first && win.pool === pool && win.count === count) return;
      const before = win.start(win.first, win.pool, win.count);
      const after = win.start(first, pool, count);
      const same = win.pool === pool && win.count === count;
      win.first = first;
      win.pool = pool;
      win.count = count;
      if (same && after === before) return;
      // The rows that left the window, one per slot: [before, after) moving down, [after, before) up.
      const moved = Math.abs(after - before);
      if (!same || moved >= pool) {
        for (let slot = 0; slot < listeners.length; slot++) listeners[slot]?.();
        return;
      }
      const from = Math.min(before, after);
      for (let row = from; row < from + moved; row++) listeners[row % pool]?.();
    },
    // At the end of a list that got shorter every slot keeps a row.
    start: (first, pool, count) => Math.min(first, Math.max(0, count - pool)),
    row: (slot, count) => virtualSlotRow(win.start(win.first, win.pool, count), slot, win.pool),
  };
  return win;
}

const bump = (n) => n + 1;

// One slot's row. It listens from a layout effect, which runs before the List's own, so the
// window the List reads at mount (and every later one) renders before the frame is painted, as a
// state update in the List did.
const Cell = /* @__PURE__ */ memo(function Cell({
  win,
  slot,
  count,
  data,
  itemHeight,
  keyExtractor,
  recycleItems,
  recycleViews,
  renderItem,
}) {
  const [, render] = useReducer(bump, 0);
  const index = win.row(slot, count);
  const shown = useRef(index);
  useLayoutEffect(() => {
    shown.current = index;
    const check = () => {
      if (win.row(slot, count) !== shown.current) render();
    };
    // The window may have moved between this render and its commit.
    check();
    return win.subscribe(slot, check);
  }, [win, slot, count, index]);
  return h(Slot, { slot, index, itemHeight, item: data[index], keyExtractor, recycleItems, recycleViews, renderItem });
});

const slotStyles = new Map();
function getSlotStyle(itemHeight) {
  let s = slotStyles.get(itemHeight);
  if (s === undefined) {
    s = Object.freeze({ width: '100%', height: itemHeight + 'px' });
    slotStyles.set(itemHeight, s);
  }
  return s;
}

const NativeSlot = /* @__PURE__ */ memo(function NativeSlot({
  slot,
  slotBinders,
  slotPositions,
  data,
  itemHeight,
  keyExtractor,
  recycleItems,
  renderItem,
}) {
  const [index, setIndex] = useState(() => slotPositions.current[slot] ?? slot);
  useLayoutEffect(() => {
    slotBinders.current[slot] = setIndex;
    const latest = slotPositions.current[slot];
    if (latest !== undefined) setIndex(latest);
    return () => {
      if (slotBinders.current[slot] === setIndex) slotBinders.current[slot] = undefined;
    };
  }, [slotBinders, slotPositions, slot]);

  let content = null;
  if (index >= 0 && index < data.length) {
    const item = data[index];
    content = renderItem({ item, index });
    if (!recycleItems) {
      const key = keyExtractor(item, index);
      if (typeof key !== 'string')
        throw new Error('keyExtractor must return a stable string key, such as item.id or String(index).');
      content = jsx(Fragment, { children: content }, key);
    }
  }
  return jsx('div', { style: getSlotStyle(itemHeight), children: content });
});

function NativeList({ data, itemHeight, renderItem, keyExtractor, recycleItems, initialCount, className, style }) {
  const count = data.length;
  const slotBinders = useRef([]);
  const slotPositions = useRef([]);
  const onBind = useCallback((e) => {
    slotPositions.current[e.slot] = e.position;
    slotBinders.current[e.slot]?.(e.position);
  }, []);
  const pool = Math.min(initialCount, count);
  const slots = [];
  for (let slot = 0; slot < pool; slot++) {
    slots.push(
      h(NativeSlot, {
        key: slot,
        slot,
        slotBinders,
        slotPositions,
        data,
        itemHeight,
        keyExtractor,
        recycleItems,
        renderItem,
      }),
    );
  }
  return h(
    'bake-list',
    {
      listItemCount: count,
      listItemHeight: itemHeight,
      style,
      className,
      onBind,
    },
    slots,
  );
}

function VirtualDivList({
  data,
  itemHeight,
  renderItem,
  keyExtractor,
  recycleItems,
  recycleViews,
  overscan,
  initialCount,
  className,
  style,
}) {
  // With a style the List scrolls inside itself (native: a `bake-list` scrollport); without
  // one it is as tall as its rows and the page scrolls.
  const port = web && style != null;
  const [win] = useState(() => createWindow(initialCount));
  const [pool, setPool] = useState(initialCount);
  const viewport = useRef({ y: 0, height: 0 });
  const top = useRef(0);
  const el = useRef(null);
  const count = data.length;
  const update = useCallback(() => {
    const { y, height } = viewport.current;
    if (!(height > 0)) return;
    const pool = virtualPool(height, itemHeight, overscan, win.pool);
    const grown = pool !== win.pool;
    win.set(virtualFirst(y, top.current, height, itemHeight, overscan, count, pool), pool, count);
    // More slots: the only window change the List itself renders for.
    if (grown) setPool(pool);
  }, [win, count, itemHeight, overscan]);
  useLayoutEffect(() => {
    if (web) {
      const node = el.current;
      const scroller = port ? node : window;
      function readViewport() {
        if (port) {
          top.current = 0;
          viewport.current = { y: node.scrollTop, height: node.clientHeight };
        } else {
          top.current = node.getBoundingClientRect().top + window.scrollY;
          viewport.current = { y: window.scrollY, height: window.innerHeight };
        }
        update();
      }
      readViewport();
      scroller.addEventListener('scroll', readViewport, { passive: true });
      window.addEventListener('resize', readViewport);
      return () => {
        scroller.removeEventListener('scroll', readViewport);
        window.removeEventListener('resize', readViewport);
      };
    }
    // A stationary page has a viewport before it sends its first scroll event.
    if (!viewport.current.height) viewport.current.height = globalThis.__bnViewport?.height ?? 0;
    update();
    return host.on('scroll', (next) => {
      viewport.current = next;
      update();
    });
  }, [update, port]);
  const onLayout = useCallback(
    (e) => {
      // The core's layout event is the List's box in the viewport (getBoundingClientRect); its
      // top in the page adds the page scroll, as the web path adds window.scrollY.
      top.current = e.y + viewport.current.y;
      update();
    },
    [update],
  );

  const slots = [];
  for (let slot = 0; slot < Math.min(pool, count); slot++) {
    slots.push(
      h(Cell, { key: slot, win, slot, count, data, itemHeight, keyExtractor, recycleItems, recycleViews, renderItem }),
    );
  }
  return h(
    'div',
    {
      ref: web ? el : undefined,
      role: 'list',
      onLayout: web ? undefined : onLayout,
      className: port ? (className ? 'bake-view ' + className : 'bake-view') : className,
      style: port
        ? {
            position: 'relative',
            overflowY: 'auto',
            '--bake-virtual-height': count * itemHeight + 'px',
            ...hostStyle(listKind, style),
          }
        : { position: 'relative', height: count * itemHeight + 'px' },
      'data-bake-virtual': `${itemHeight} ${count} ${pool} ${overscan}`,
    },
    slots,
  );
}

export function List(props) {
  for (const key of requiredListProps) {
    if (props[key] === undefined) throw new Error(`List requires ${key}. Pass ${key} explicitly.`);
  }
  for (const [key, value] of Object.entries(props)) validateListProp(key, value);
  const {
    data,
    itemHeight,
    renderItem,
    keyExtractor = defaultKey,
    recycleItems = false,
    overscan = 1,
    initialCount = 24,
    className,
    style,
  } = props;
  // Native only: React DOM owns the nodes on the web.
  const recycleViews = web || props.recycleViews !== false;
  if (!web && style && recycleViews) {
    return h(NativeList, { data, itemHeight, renderItem, keyExtractor, recycleItems, initialCount, className, style });
  }
  return h(VirtualDivList, {
    data,
    itemHeight,
    renderItem,
    keyExtractor,
    recycleItems,
    recycleViews,
    overscan,
    initialCount,
    className,
    style,
  });
}
