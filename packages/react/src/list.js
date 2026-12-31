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
  createListSlotPool,
  createMasonryLayout,
  createMeasureRounds,
  createTimelineLayout,
  createWebListViewportObserver,
  defaultListKey,
  listRowKey,
  encodeFullWidthRows,
  encodeListFlags,
  isMasonryLayout,
  listPageTop,
  resolveListColumns,
  resolveListGaps,
  usesTimelineScrollport,
  validateListProps,
  mergeStyle,
  refreshProps,
} from '@bake-native/core/host';
import { hostStyle, styleKind } from './style.js';
import { useWebRefresh } from './web-refresh.js';

// A List given a style is a View-like scrollport on the web, as `bake-list` is on native.
const listKind = styleKind('ScrollView', undefined);

const web = typeof __BAKE_TARGET__ === 'undefined' ? typeof window !== 'undefined' : __BAKE_TARGET__ === 'web';

const DYNAMIC_SLOT_STYLE = Object.freeze({ width: '100%' });

const Slot = /* @__PURE__ */ memo(function Slot({
  slot,
  index,
  itemHeight,
  item,
  itemKey,
  rowChange,
  recycleViews,
  renderItem,
}) {
  let content = renderItem({ item, index });
  if (itemKey !== null) content = h(Fragment, { key: itemKey }, content);
  return h(
    web ? 'div' : 'bake-container',
    {
      'data-bake-slot': slot.id,
      style: {
        position: 'absolute',
        left: '0px',
        right: '0px',
        top: index * itemHeight + 'px',
        height: itemHeight + 'px',
      },
      'data-bake-recycle': recycleViews ? undefined : 'off',
      'data-bake-row-change': rowChange,
    },
    content,
  );
});

const bump = (n) => n + 1;

// One slot's row. It listens from a layout effect, which runs before the List's own, so the
// window the List reads at mount (and every later one) renders before the frame is painted, as a
// state update in the List did.
const Cell = /* @__PURE__ */ memo(function Cell({ slot, itemHeight, view, recycleViews, renderItem }) {
  const [, render] = useReducer(bump, 0);
  const index = view.row(slot);
  useLayoutEffect(() => slot.subscribe(render, index, view), [slot, view]);
  return h(Slot, {
    slot,
    index,
    itemHeight,
    item: view.data[index],
    itemKey: view.renderKey(index),
    rowChange: web ? undefined : view.rowChange(slot),
    recycleViews,
    renderItem,
  });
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
  itemHeight,
  dynamic,
  view,
  recycleViews,
  renderItem,
}) {
  const [, render] = useReducer(bump, 0);
  const index = view.row(slot);
  useLayoutEffect(() => slot.subscribe(render, index, view), [slot, view]);

  let content = null;
  if (index >= 0 && index < view.count) {
    const item = view.data[index];
    content = renderItem({ item, index });
    const key = view.renderKey(index);
    if (key !== null) content = jsx(Fragment, { children: content }, key);
  }
  return jsx('bake-container', {
    'data-bake-slot': slot.id,
    'data-bake-recycle': recycleViews ? undefined : 'off',
    'data-bake-row-change': view.rowChange(slot),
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
  fullWidthRows,
  renderItem,
  keyExtractor,
  recycleItems,
  recycleViews,
  initialCount,
  onScroll,
  onVisibleItemsChange,
  refresh,
  className,
  style,
  forwardedRef,
}) {
  const count = data.length;
  const listEl = useRef(null);
  const [pool] = useState(() => createListSlotPool(initialCount, true));
  const [, render] = useReducer(bump, 0);
  const view = pool.prepare(data, initialCount, keyExtractor, recycleItems);
  useLayoutEffect(() => {
    if (pool.commit(view)) render();
  }, [pool, view]);
  const handleBind = useCallback(
    (event) => {
      if (pool.onBind(event)) render();
    },
    [pool],
  );
  const [scrollIndexAttr, setScrollIndexAttr] = useState(undefined);
  // An index waits from the call to its render. A later offset drops it; without one an offset renders nothing.
  const indexWaits = useRef(false);
  useLayoutEffect(() => {
    indexWaits.current = false;
  }, [scrollIndexAttr]);
  const dropWaitingIndex = () => {
    if (!indexWaits.current) return;
    indexWaits.current = false;
    setScrollIndexAttr(undefined);
  };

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
        dropWaitingIndex();
        node.scrollTo({ left: 0, top: offset, behavior: options?.animated ? 'smooth' : 'auto' });
      },
      scrollToEnd(options) {
        if (count === 0) return;
        // Not as an offset: the end moves when rows get their heights, and only the host knows where it is.
        indexWaits.current = true;
        setScrollIndexAttr(pool.scrollCommand('end', options?.animated));
      },
      scrollToIndex(options) {
        if (count === 0) return;
        const idx = Math.max(0, Math.min(count - 1, Number(options?.index ?? 0) | 0));
        // C4: Emit command attribute so native hosts compute the exact Fenwick-tree offset
        // and unified inverted alignment rather than multiplying by estimatedItemHeight.
        indexWaits.current = true;
        setScrollIndexAttr(pool.scrollCommand(idx, options?.animated));
      },
    }),
    [count, pool],
  );
  const slots = [];
  for (const slot of view.slots) {
    slots.push(
      h(NativeSlot, {
        key: slot.id,
        slot,
        view: view.forSlots,
        itemHeight: resolvedHeight,
        dynamic,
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
      'data-bake-list-rows': view.rows,
      'data-bake-list-changed': view.items,
      'data-bake-list-full-width': fullWidthRows,
      'data-bake-scroll-index': scrollIndexAttr,
      style,
      className,
      onBind: handleBind,
      onVisibleItemsChange: onVisibleItemsChange ? ({ indices }) => onVisibleItemsChange({ indices }) : undefined,
      onScroll: onScroll ? handleNativeScroll : undefined,
      ...refresh,
    },
    slots,
  );
}

const TimelineRow = /* @__PURE__ */ memo(function TimelineRow({
  index,
  item,
  top,
  left,
  width,
  itemHeight,
  dynamic,
  keyExtractor,
  recycleItems,
  renderItem,
  onMeasure,
  numColumns,
  fullWidth,
  layout,
}) {
  const rowEl = useRef(null);
  const itemKey = listRowKey(keyExtractor, item, index, recycleItems);
  useLayoutEffect(() => {
    if (!dynamic) return;
    const node = rowEl.current;
    if (!node) return;
    const measure = () => onMeasure(index, itemKey, node);
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }
    return undefined;
  }, [dynamic, index, itemKey, item, onMeasure, layout, itemHeight, numColumns, fullWidth]);

  let content = renderItem({ item, index });
  if (!recycleItems) content = h(Fragment, { key: itemKey }, content);
  const posStyle =
    width !== undefined
      ? { position: 'absolute', left, top: top + 'px', width }
      : { position: 'absolute', left: '0px', right: '0px', top: top + 'px' };
  if (!dynamic) posStyle.height = itemHeight + 'px';
  return h(
    'div',
    {
      ref: rowEl,
      'data-bake-slot': index,
      style: posStyle,
    },
    content,
  );
});

function masonryFallbackRect(col, numColumns, columnGap, fullWidth) {
  if (fullWidth || numColumns <= 1) return { left: '0px', width: '100%' };
  const totalGap = (numColumns - 1) * columnGap;
  const width = `calc((100% - ${totalGap}px) / ${numColumns})`;
  const left = col === 0 ? '0px' : `calc(${col} * ((100% - ${totalGap}px) / ${numColumns} + ${columnGap}px))`;
  return { left, width };
}

function TimelineWebList({
  data,
  resolvedHeight,
  dynamic,
  stickyToBottom,
  alignToEnd,
  inverted,
  masonry,
  numColumns,
  isFullWidth,
  columnGap,
  rowGap,
  overscan,
  initialCount,
  renderItem,
  keyExtractor,
  recycleItems,
  onScroll,
  onVisibleItemsChange,
  refreshing,
  onRefresh,
  className,
  style,
  forwardedRef,
}) {
  const el = useRef(null);
  useWebRefresh(el, { refreshing, onRefresh });
  const [, rerender] = useReducer(bump, 0);
  const visibilityRef = useRef({});
  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;
  const smoothTargetRef = useRef(null);
  const programmaticScrollRef = useRef(null);
  const layoutRef = useRef(null);
  const layoutModeRef = useRef(masonry);
  if (!layoutRef.current || layoutModeRef.current !== masonry) {
    layoutModeRef.current = masonry;
    layoutRef.current = masonry
      ? createMasonryLayout({
          count: data.length,
          estimatedHeight: resolvedHeight,
          dynamic,
          numColumns,
          columnGap,
          rowGap,
          overscan,
        })
      : createTimelineLayout({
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

  // Idempotent sync (guarded by data reference & config signature in layout engine).
  layout.syncConfig({
    data,
    keyExtractor,
    estimatedHeight: resolvedHeight,
    dynamic,
    stickyToBottom,
    alignToEnd,
    inverted,
    numColumns,
    isFullWidth,
    overscan,
  });

  const syncDomScroll = useCallback(
    (targetY) => {
      const node = el.current;
      if (!node) return;
      // A smooth scroll is never cut short. Its goal moves when rows come or go, or grow, on the way.
      if (smoothTargetRef.current !== null) {
        smoothTargetRef.current = layout.moveSmoothScroll(node, smoothTargetRef.current, targetY);
        return;
      }
      if (Math.abs((node.scrollTop || 0) - targetY) > 0.5) {
        programmaticScrollRef.current = { target: targetY, time: Date.now() };
        node.scrollTop = targetY;
      }
    },
    [layout],
  );

  const [rounds] = useState(() =>
    createMeasureRounds({
      hasRow: (row, key) => layoutRef.current.hasRow(row, key),
      // The offset goes to the page with the render, in the layout effect below.
      apply(row, key, height) {
        const { changed } = layoutRef.current.measureRow(row, key, height);
        if (changed) rerender();
        return changed;
      },
    }),
  );
  useLayoutEffect(() => rounds.stop, [rounds]);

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

  // Inline gaps seed the first render. After commit the DOM resolves both axes,
  // including class gaps and explicit zero, independently of data/column updates.
  useLayoutEffect(() => {
    const node = el.current;
    if (!masonry || !node || typeof getComputedStyle !== 'function') return;
    const gaps = resolveListGaps(null, getComputedStyle(node));
    if (layout.setGaps(gaps.columnGap, gaps.rowGap)) rerender();
  }, [layout, masonry, className, style]);

  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const vh = node.clientHeight || 0;
    const vw = node.clientWidth || 0;
    const widthChanged = (vw > 0) !== (layout.viewportWidth > 0) || (masonry && Math.abs(vw - layout.viewportWidth) > 0.5);
    if (vh !== layout.viewportHeight || widthChanged) {
      layout.setViewport(vh, vw);
      syncDomScroll(layout.scrollY);
      rerender();
    } else {
      syncDomScroll(layout.scrollY);
    }
    visibilityRef.current.report = onVisibleItemsChange;
    layout.reportVisibility(onVisibleItemsChange, node.scrollTop || 0, visibilityRef.current);
    rounds.rendered();
  });

  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return undefined;
    // The scroll of the app ends where the browser has it now.
    const stopReaderInput = layout.onReaderInput(node, () => {
      if (smoothTargetRef.current === null) return;
      smoothTargetRef.current = null;
      layout.onUserScroll(node.scrollTop || 0);
      rerender();
    });
    const applyScroll = (top) => {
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
    const onNativeScroll = () => {
      applyScroll(node.scrollTop || 0);
      // An observer may issue another scroll. Finish the incoming one first.
      if (visibilityRef.current.report) layout.reportVisibility(visibilityRef.current.report, node.scrollTop || 0, visibilityRef.current);
    };
    const onResize = () => {
      if (masonry && typeof getComputedStyle === 'function') {
        const computed = resolveListGaps(null, getComputedStyle(node));
        layout.setGaps(computed.columnGap, computed.rowGap);
      }
      layout.setViewport(node.clientHeight || 0, node.clientWidth || 0);
      syncDomScroll(layout.scrollY);
      rerender();
    };
    onResize();
    node.addEventListener('scroll', onNativeScroll, { passive: true });
    window.addEventListener('resize', onResize);
    let ro = null;
    if ((stickyToBottom || masonry || visibilityRef.current.report) && typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(onResize);
      ro.observe(node);
    }
    return () => {
      node.removeEventListener('scroll', onNativeScroll);
      stopReaderInput();
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [layout, masonry, stickyToBottom, syncDomScroll, !!onVisibleItemsChange]);

  const rows = layout.slotRows(initialCount);
  const keys = layout.slotKeys(rows, keyExtractor, recycleItems);
  const hasViewportW = masonry && layout.viewportWidth > 0;
  const activeColGap = masonry ? layout.columnGap : columnGap;
  const children = rows.map((i, place) => {
    let left;
    let width;
    const fullWidth = masonry && layout.isFullWidthRow(i);
    if (masonry) {
      if (hasViewportW) {
        left = layout.itemLeft(i) + 'px';
        width = layout.itemWidth(i) + 'px';
      } else {
        const fb = masonryFallbackRect(layout.itemColumn(i), numColumns, activeColGap, fullWidth);
        left = fb.left;
        width = fb.width;
      }
    }
    return h(TimelineRow, {
      key: keys[place],
      index: i,
      item: data[i],
      top: layout.rowTop(i),
      left,
      width,
      itemHeight: resolvedHeight,
      dynamic,
      keyExtractor,
      recycleItems,
      renderItem,
      onMeasure: rounds.measure,
      numColumns,
      fullWidth,
      layout,
    });
  });
  const contentH = layout.contentHeight();
  return h(
    'div',
    {
      ref: el,
      role: 'list',
      className: className ? 'bake-view ' + className : 'bake-view',
      style: mergeStyle(
        { position: 'relative', overflowY: 'auto', '--bake-virtual-height': contentH + 'px' },
        hostStyle(listKind, style),
      ),
      'data-bake-virtual': `${resolvedHeight} ${data.length} ${Math.max(initialCount, rows.length)} ${overscan}`,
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
  refreshing,
  onRefresh,
  className,
  style,
}) {
  // With a style the List scrolls inside itself (native: a `bake-list` scrollport); without
  // one it is as tall as its rows and the page scrolls.
  const port = web && style != null;
  const [win] = useState(() => createListSlotPool(initialCount));
  const [, render] = useReducer(bump, 0);
  const view = win.prepare(data, win.capacity, keyExtractor, recycleItems);
  useLayoutEffect(() => {
    win.commit(view);
  }, [win, view]);
  const viewport = useRef({ y: 0, height: 0 });
  const top = useRef(0);
  const el = useRef(null);
  // Without a style the page scrolls, not the List.
  useWebRefresh(el, port ? { refreshing, onRefresh } : {});
  const count = data.length;
  const update = useCallback(() => {
    const { y, height } = viewport.current;
    if (!(height > 0)) return;
    if (win.scroll(y, top.current, height, itemHeight, overscan)) render();
  }, [win, count, itemHeight, overscan]);
  const updateRef = useRef(update);
  useLayoutEffect(() => {
    updateRef.current = update;
  }, [update]);
  const webObserver = useRef(null);
  useLayoutEffect(() => {
    if (!web) return undefined;
    const observer = createWebListViewportObserver(
      el.current,
      port,
      ({ top: nextTop, y, height }) => {
        top.current = nextTop;
        viewport.current = { y, height };
        updateRef.current();
      },
      win,
    );
    webObserver.current = observer;
    return () => {
      if (webObserver.current === observer) webObserver.current = null;
      observer.disconnect();
    };
  }, [port, win]);
  // An inline `keyExtractor` is a new one in every render. Only new rows matter.
  useLayoutEffect(
    () => webObserver.current?.showRows(data, keyExtractor, itemHeight),
    [update, port, data, itemHeight],
  );
  useLayoutEffect(() => {
    if (web) return undefined;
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
      top.current = listPageTop(e, viewport.current.y);
      update();
    },
    [update],
  );

  const slots = [];
  for (const slot of view.slots) {
    slots.push(h(Cell, { key: slot.id, slot, view, itemHeight, recycleViews, renderItem }));
  }
  return h(
    web ? 'div' : 'bake-container',
    {
      ref: web ? el : undefined,
      role: 'list',
      onLayout: web ? undefined : onLayout,
      className: port ? (className ? 'bake-view ' + className : 'bake-view') : className,
      style: port
        ? mergeStyle(
            { position: 'relative', overflowY: 'auto', '--bake-virtual-height': count * itemHeight + 'px' },
            hostStyle(listKind, style),
          )
        : { position: 'relative', height: count * itemHeight + 'px' },
      'data-bake-virtual': `${itemHeight} ${count} ${view.capacity} ${overscan}`,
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
    keyExtractor = defaultListKey,
    recycleItems = false,
    overscan = 1,
    initialCount = 24,
    stickyToBottom = false,
    alignToEnd = false,
    inverted = false,
    layout = 'list',
    isFullWidth,
    onScroll,
    className,
    style,
  } = props;
  const dynamic = estimatedItemHeight !== undefined;
  const resolvedHeight = dynamic ? estimatedItemHeight : itemHeight;
  const masonry = isMasonryLayout(props);
  const numColumns = resolveListColumns(props);
  const { columnGap, rowGap } = resolveListGaps(style);
  const listFlags = encodeListFlags({
    onVisibleItemsChange: props.onVisibleItemsChange,
    estimatedItemHeight,
    stickyToBottom,
    alignToEnd,
    inverted,
    layout,
    numColumns,
  });
  // Native only: React DOM owns the nodes on the web.
  const recycleViews = web || props.recycleViews !== false;
  if (!web && style != null) {
    const nativeInitialCount = masonry && props.initialCount == null ? Math.max(24, numColumns * 16) : initialCount;
    const fullWidthRows = masonry ? encodeFullWidthRows(data, isFullWidth) : undefined;
    return h(NativeList, {
      data,
      resolvedHeight,
      dynamic,
      listFlags,
      fullWidthRows,
      renderItem,
      keyExtractor,
      recycleItems,
      recycleViews,
      initialCount: nativeInitialCount,
      onScroll,
      onVisibleItemsChange: props.onVisibleItemsChange,
      refresh: refreshProps(props),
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
      masonry,
      numColumns,
      isFullWidth,
      columnGap,
      rowGap,
      overscan,
      initialCount,
      renderItem,
      keyExtractor,
      recycleItems,
      onScroll,
      onVisibleItemsChange: props.onVisibleItemsChange,
      refreshing: props.refreshing,
      onRefresh: props.onRefresh,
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
    refreshing: props.refreshing,
    onRefresh: props.onRefresh,
    className,
    style,
  });
});
