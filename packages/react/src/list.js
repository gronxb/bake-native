import {
  createElement as h,
  forwardRef,
  Fragment,
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { jsx } from 'react/jsx-runtime';
import { host } from '@bake-native/core';
import {
  STICKY_BOTTOM_THRESHOLD,
  createTimelineLayout,
  createWebListViewportObserver,
  detectPrependDelta,
  encodeListFlags,
  usesTimelineScrollport,
  validateListProps,
  virtualFirst,
  virtualPool,
  virtualSlotRow,
} from '@bake-native/core/host';
import { hostStyle, styleKind } from './style.js';

// A List given a style is a View-like scrollport on the web, as `bake-list` is on native.
const listKind = styleKind('ScrollView', undefined);

const web = typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web';
const defaultKey = (item, index) => String(item?.key ?? item?.id ?? index);

const DYNAMIC_SLOT_STYLE = Object.freeze({ width: '100%' });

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
    web ? 'div' : 'bake-container',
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
function getSlotStyle(itemHeight, dynamic) {
  if (dynamic) return DYNAMIC_SLOT_STYLE;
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
  dynamic,
  keyExtractor,
  recycleItems,
  recycleViews,
  renderItem,
}) {
  const [index, setIndex] = useState(() => {
    const latest = slotPositions.current[slot];
    return latest !== undefined && latest >= 0 && latest < data.length ? latest : slot;
  });
  useLayoutEffect(() => {
    slotBinders.current[slot] = setIndex;
    const latest = slotPositions.current[slot];
    if (latest !== undefined && latest >= 0 && latest < data.length) setIndex(latest);
    else if (latest !== undefined && latest >= data.length) setIndex(slot);
    return () => {
      if (slotBinders.current[slot] === setIndex) slotBinders.current[slot] = undefined;
    };
  }, [slotBinders, slotPositions, slot, data.length]);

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
  return jsx('bake-container', {
    'data-bake-slot': slot,
    'data-bake-recycle': recycleViews ? undefined : 'off',
    style: getSlotStyle(itemHeight, dynamic),
    children: content,
  });
});

function buildNativeScrollEvent(e, node, fallbackContentHeight) {
  const ne = e?.nativeEvent;
  const scrollOffset = Number(ne?.contentOffset?.y ?? e?.scrollTop ?? node?.scrollTop ?? 0);
  const contentHeight = Number(ne?.contentSize?.height ?? node?.scrollHeight ?? fallbackContentHeight ?? 0);
  const viewportHeight = Number(ne?.layoutMeasurement?.height ?? node?.clientHeight ?? 0);
  const maxScroll = Math.max(0, contentHeight - viewportHeight);
  const isAtEnd =
    ne?.isAtEnd !== undefined
      ? Boolean(ne.isAtEnd)
      : maxScroll <= 0.5 || maxScroll - scrollOffset <= STICKY_BOTTOM_THRESHOLD;
  return { scrollOffset, contentHeight, viewportHeight, isAtEnd };
}

function NativeList({
  data,
  resolvedHeight,
  dynamic,
  listFlags,
  renderItem,
  keyExtractor,
  recycleItems,
  recycleViews,
  initialCount,
  onScroll,
  className,
  style,
  forwardedRef,
}) {
  const count = data.length;
  const listEl = useRef(null);
  const slotBinders = useRef([]);
  const slotPositions = useRef([]);
  const scrollIndexSeq = useRef(0);
  const [scrollIndexAttr, setScrollIndexAttr] = useState(undefined);
  const prependState = useRef({ data: null, count: 0, firstKey: undefined, seq: 0, attr: undefined });

  // H5: Clear cached slot positions when the list empties so re-populating starts cleanly at 0..N-1.
  if (count === 0 && slotPositions.current.length > 0) {
    slotPositions.current.length = 0;
  }

  // M4: Detect prepend-at-index-0 idempotently and communicate delta to native hosts.
  if (data !== prependState.current.data) {
    const prev = prependState.current;
    const delta = detectPrependDelta(data, prev.count, prev.firstKey, keyExtractor);
    const nextSeq = delta > 0 ? prev.seq + 1 : prev.seq;
    const nextAttr = delta > 0 ? `${nextSeq}:${delta}` : prev.attr;
    const nextFirstKey = count > 0 ? keyExtractor(data[0], 0) : undefined;
    prependState.current = { data, count, firstKey: nextFirstKey, seq: nextSeq, attr: nextAttr };
  }

  const onBind = useCallback((e) => {
    slotPositions.current[e.slot] = e.position;
    slotBinders.current[e.slot]?.(e.position);
  }, []);
  const handleNativeScroll = useCallback(
    (e) => {
      if (typeof onScroll !== 'function') return;
      onScroll(buildNativeScrollEvent(e, listEl.current, count * resolvedHeight));
    },
    [onScroll, count, resolvedHeight],
  );
  useImperativeHandle(
    forwardedRef,
    () => ({
      scrollToOffset(options) {
        const node = listEl.current;
        if (!node || typeof node.scrollTo !== 'function') return;
        const offset = Math.max(0, Number(options?.offset ?? 0));
        node.scrollTo({ left: 0, top: offset, behavior: options?.animated ? 'smooth' : 'auto' });
      },
      scrollToEnd(options) {
        const node = listEl.current;
        if (!node || typeof node.scrollTo !== 'function') return;
        const target = Math.max(Number(node.scrollHeight) || 0, count * resolvedHeight);
        node.scrollTo({ left: 0, top: target, behavior: options?.animated ? 'smooth' : 'auto' });
      },
      scrollToIndex(options) {
        if (count === 0) return;
        const idx = Math.max(0, Math.min(count - 1, Number(options?.index ?? 0) | 0));
        const animated = options?.animated ? 1 : 0;
        // C4: Emit command attribute so native hosts compute the exact Fenwick-tree offset
        // and unified inverted alignment rather than multiplying by estimatedItemHeight.
        scrollIndexSeq.current += 1;
        setScrollIndexAttr(`${scrollIndexSeq.current}:${idx}:${animated}`);
      },
    }),
    [count, resolvedHeight],
  );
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
        itemHeight: resolvedHeight,
        dynamic,
        keyExtractor,
        recycleItems,
        recycleViews,
        renderItem,
      }),
    );
  }
  return h(
    'bake-list',
    {
      ref: listEl,
      listItemCount: count,
      listItemHeight: resolvedHeight,
      listFlags,
      'data-bake-list-prepend': prependState.current.attr,
      'data-bake-scroll-index': scrollIndexAttr,
      style,
      className,
      onBind,
      onScroll: onScroll ? handleNativeScroll : undefined,
    },
    slots,
  );
}

const TimelineRow = /* @__PURE__ */ memo(function TimelineRow({
  index,
  item,
  top,
  itemHeight,
  dynamic,
  keyExtractor,
  recycleItems,
  renderItem,
  onMeasure,
}) {
  const rowEl = useRef(null);
  const itemKey = keyExtractor(item, index);
  if (!recycleItems && typeof itemKey !== 'string') {
    throw new Error('keyExtractor must return a stable string key, such as item.id or String(index).');
  }
  useLayoutEffect(() => {
    if (!dynamic) return;
    const node = rowEl.current;
    if (!node) return;
    const measure = () => {
      const rectH = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect().height : 0;
      const hVal = rectH > 0 ? rectH : node.offsetHeight || 0;
      if (hVal > 0) onMeasure(index, itemKey, hVal);
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }
    return undefined;
  }, [dynamic, index, itemKey, item, onMeasure]);

  let content = renderItem({ item, index });
  if (!recycleItems) content = h(Fragment, { key: itemKey }, content);
  return h(
    'div',
    {
      ref: rowEl,
      'data-bake-slot': index,
      style: dynamic
        ? { position: 'absolute', left: '0px', right: '0px', top: top + 'px' }
        : { position: 'absolute', left: '0px', right: '0px', top: top + 'px', height: itemHeight + 'px' },
    },
    content,
  );
});

function TimelineWebList({
  data,
  resolvedHeight,
  dynamic,
  stickyToBottom,
  alignToEnd,
  inverted,
  overscan,
  initialCount,
  renderItem,
  keyExtractor,
  recycleItems,
  onScroll,
  className,
  style,
  forwardedRef,
}) {
  const el = useRef(null);
  const [, rerender] = useReducer(bump, 0);
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;
  const smoothTargetRef = useRef(null);
  const programmaticScrollRef = useRef(null);
  const layoutRef = useRef(null);
  if (!layoutRef.current) {
    layoutRef.current = createTimelineLayout({
      count: data.length,
      estimatedHeight: resolvedHeight,
      dynamic,
      stickyToBottom,
      alignToEnd,
      inverted,
      overscan,
    });
  }
  const layout = layoutRef.current;

  // Idempotent sync (guarded by data reference & config signature in createTimelineLayout).
  layout.syncConfig({
    data,
    keyExtractor,
    estimatedHeight: resolvedHeight,
    dynamic,
    stickyToBottom,
    alignToEnd,
    inverted,
    overscan,
  });

  const syncDomScroll = useCallback((targetY) => {
    const node = el.current;
    if (!node) return;
    // H4: Never abort an in-flight smooth scroll animation by snapping scrollTop back.
    if (smoothTargetRef.current !== null) return;
    if (Math.abs((node.scrollTop || 0) - targetY) > 0.5) {
      programmaticScrollRef.current = { target: targetY, time: Date.now() };
      node.scrollTop = targetY;
    }
  }, []);

  const handleMeasure = useCallback(
    (row, key, height) => {
      const res = layout.measureRow(row, key, height);
      if (res.changed) {
        syncDomScroll(res.scrollY);
        rerender();
      }
    },
    [layout, syncDomScroll],
  );

  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const vh = node.clientHeight || 0;
    if (vh !== layout.viewportHeight) {
      layout.setViewport(vh);
      syncDomScroll(layout.scrollY);
      rerender();
    } else {
      syncDomScroll(layout.scrollY);
    }
  });

  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return undefined;
    const cancelSmoothOnUserInput = () => {
      smoothTargetRef.current = null;
    };
    const onNativeScroll = () => {
      const top = node.scrollTop || 0;
      const smoothTarget = smoothTargetRef.current;
      if (smoothTarget !== null) {
        if (Math.abs(top - smoothTarget) <= 2) {
          smoothTargetRef.current = null;
        }
        onScrollRef.current?.({
          scrollOffset: top,
          contentHeight: layout.contentHeight(),
          viewportHeight: layout.viewportHeight,
          isAtEnd: layout.isAtEnd(top),
        });
        return;
      }
      // H4: Suppress stale async scroll echoes from our own programmatic `node.scrollTop = ...`
      // so rapid streaming appends cannot falsely unpin `stickyToBottom`.
      const prog = programmaticScrollRef.current;
      if (prog && Date.now() - prog.time < 120 && Math.abs(top - prog.target) <= 2) {
        programmaticScrollRef.current = null;
        onScrollRef.current?.(layout.scrollEvent());
        return;
      }
      programmaticScrollRef.current = null;
      const ev = layout.onUserScroll(top);
      onScrollRef.current?.(ev);
      rerender();
    };
    const onResize = () => {
      layout.setViewport(node.clientHeight || 0);
      syncDomScroll(layout.scrollY);
      rerender();
    };
    onResize();
    node.addEventListener('scroll', onNativeScroll, { passive: true });
    node.addEventListener('wheel', cancelSmoothOnUserInput, { passive: true });
    node.addEventListener('pointerdown', cancelSmoothOnUserInput, { passive: true });
    node.addEventListener('touchstart', cancelSmoothOnUserInput, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      node.removeEventListener('scroll', onNativeScroll);
      node.removeEventListener('wheel', cancelSmoothOnUserInput);
      node.removeEventListener('pointerdown', cancelSmoothOnUserInput);
      node.removeEventListener('touchstart', cancelSmoothOnUserInput);
      window.removeEventListener('resize', onResize);
    };
  }, [layout, syncDomScroll]);

  useImperativeHandle(forwardedRef, () => {
    const applyTarget = (y, animated) => {
      const node = el.current;
      if (node && typeof node.scrollTo === 'function' && animated && Math.abs((node.scrollTop || 0) - y) > 1) {
        smoothTargetRef.current = y;
        node.scrollTo({ top: y, behavior: 'smooth' });
      } else {
        smoothTargetRef.current = null;
        syncDomScroll(y);
      }
      rerender();
    };
    return {
      scrollToOffset(options) {
        applyTarget(layout.scrollToOffset(options?.offset ?? 0), Boolean(options?.animated));
      },
      scrollToEnd(options) {
        applyTarget(layout.scrollToEnd(), Boolean(options?.animated));
      },
      scrollToIndex(options) {
        applyTarget(layout.scrollToIndex(options?.index ?? 0), Boolean(options?.animated));
      },
    };
  }, [layout, syncDomScroll]);

  const range =
    layout.viewportHeight > 0 ? layout.visibleRange() : { start: 0, end: Math.min(data.length, initialCount) };
  const children = [];
  for (let i = range.start; i < range.end; i++) {
    children.push(
      h(TimelineRow, {
        key: recycleItems ? i - range.start : keyExtractor(data[i], i),
        index: i,
        item: data[i],
        top: layout.rowTop(i),
        itemHeight: resolvedHeight,
        dynamic,
        keyExtractor,
        recycleItems,
        renderItem,
        onMeasure: handleMeasure,
      }),
    );
  }
  const contentH = layout.contentHeight();
  return h(
    'div',
    {
      ref: el,
      role: 'list',
      className: className ? 'bake-view ' + className : 'bake-view',
      style: {
        position: 'relative',
        overflowY: 'auto',
        '--bake-virtual-height': contentH + 'px',
        ...hostStyle(listKind, style),
      },
      'data-bake-virtual': `${resolvedHeight} ${data.length} ${Math.max(initialCount, range.end - range.start)} ${overscan}`,
    },
    children,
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
  const updateRef = useRef(update);
  updateRef.current = update;
  const webObserver = useRef(null);
  useLayoutEffect(() => {
    if (!web) return undefined;
    const observer = createWebListViewportObserver(el.current, port, ({ top: nextTop, y, height }) => {
      top.current = nextTop;
      viewport.current = { y, height };
      updateRef.current();
    });
    webObserver.current = observer;
    return () => {
      if (webObserver.current === observer) webObserver.current = null;
      observer.disconnect();
    };
  }, [port]);
  useLayoutEffect(() => {
    if (web) {
      webObserver.current?.sync();
      return undefined;
    }
    // A stationary page has a viewport before it sends its first scroll event.
    if (!viewport.current.height) viewport.current.height = globalThis.__bnViewport?.height ?? 0;
    update();
    return host.on('scroll', (next) => {
      viewport.current = next;
      update();
    });
  }, [update, port, count, itemHeight]);
  const onLayout = useCallback(
    (e) => {
      // The core's layout event is the List's box in OS window coordinates (getBoundingClientRect);
      // subtract the root's window top so `top` stays in page-document coordinates alongside
      // `viewport.current.y` (the page root's scroll offset).
      const bn = globalThis.__bn;
      const rootTop =
        typeof bn?.root === 'function' && typeof bn?.rect === 'function' ? Number(bn.rect(bn.root())?.y) || 0 : 0;
      top.current = e.y - rootTop + viewport.current.y;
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
    web ? 'div' : 'bake-container',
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

export const List = /* @__PURE__ */ forwardRef(function List(props, forwardedRef) {
  validateListProps(props, { hasRef: forwardedRef != null });
  const {
    data,
    itemHeight,
    estimatedItemHeight,
    renderItem,
    keyExtractor = defaultKey,
    recycleItems = false,
    overscan = 1,
    initialCount = 24,
    stickyToBottom = false,
    alignToEnd = false,
    inverted = false,
    onScroll,
    className,
    style,
  } = props;
  const dynamic = estimatedItemHeight !== undefined;
  const resolvedHeight = dynamic ? estimatedItemHeight : itemHeight;
  const listFlags = encodeListFlags({ estimatedItemHeight, stickyToBottom, alignToEnd, inverted });
  // Native only: React DOM owns the nodes on the web.
  const recycleViews = web || props.recycleViews !== false;
  if (!web && style != null) {
    return h(NativeList, {
      data,
      resolvedHeight,
      dynamic,
      listFlags,
      renderItem,
      keyExtractor,
      recycleItems,
      recycleViews,
      initialCount,
      onScroll,
      className,
      style,
      forwardedRef,
    });
  }
  if (web && style != null && usesTimelineScrollport(props, { hasRef: forwardedRef != null })) {
    return h(TimelineWebList, {
      data,
      resolvedHeight,
      dynamic,
      stickyToBottom,
      alignToEnd,
      inverted,
      overscan,
      initialCount,
      renderItem,
      keyExtractor,
      recycleItems,
      onScroll,
      className,
      style,
      forwardedRef,
    });
  }
  return h(VirtualDivList, {
    data,
    itemHeight: resolvedHeight,
    renderItem,
    keyExtractor,
    recycleItems,
    recycleViews,
    overscan,
    initialCount,
    className,
    style,
  });
});
