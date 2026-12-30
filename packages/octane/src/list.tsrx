import { WebSlotBox, WebListBox, WebListSpacer } from './list-web.tsrx';
import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'octane';
import { useWebRefresh } from './hooks.tsrx';
import { octaneStyle, withDefaults } from './style.js';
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
  refreshProps,
  resolveListColumns,
  resolveListGaps,
  usesTimelineScrollport,
  validateListProps,
} from '@bake-native/core/host';

// Virtual list: 1:1 symmetric with @bake-native/react's <List>.
// Supports both fixed-height rows (`itemHeight`) and dynamic-height chat timelines
// (`estimatedItemHeight`, `stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, `ref`).
const WEB = import.meta.env.BAKE_TARGET === 'web';

function NativeSlotBox(p) @{
  <bake-container
    ref={p.ref}
    data-bake-slot={p['data-bake-slot']}
    data-bake-recycle={p['data-bake-recycle']}
    data-bake-row-change={p['data-bake-row-change']}
    style={p.style}
  >{p.children}</bake-container>
}
const SlotBox = WEB ? WebSlotBox : NativeSlotBox;

function NativeListBox(p) @{
  <bake-container
    ref={p.ref}
    role={p.role}
    class={p.class}
    style={p.style}
    data-bake-virtual={p['data-bake-virtual']}
    onLayout={p.onLayout}
  >{p.children}</bake-container>
}
const ListBox = WEB ? WebListBox : NativeListBox;

function NativeListSpacer(p) @{
  <bake-container style={p.style} aria-hidden={p['aria-hidden']}>{p.children}</bake-container>
}
const ListSpacer = WEB ? WebListSpacer : NativeListSpacer;

function scrollAreaStyle(style) {
  if (typeof style === 'string') return 'position:relative;overflow-y:auto;' + style;
  return withDefaults({ position: 'relative', overflowY: 'auto' }, style);
}

function assignRef(ref, value) {
  if (!ref) return;
  if (typeof ref === 'function') ref(value);
  else if (typeof ref === 'object') ref.current = value;
}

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

const bump = (tick) => tick + 1;

// Each slot owns its row update. Scrolling past one row should not run every
// other slot's renderItem. Parent renders still pass through the current items and callback.
function VirtualSlot(props) @{
  const slot = props.slot;
  const i = props.view.row(slot);
  const [, render] = useState(0);
  useLayoutEffect(() => slot.subscribe(() => render(bump), i, props.view), [slot, props.view]);
  const h = props.itemHeight;
  const previous = useRef(null);
  if (!previous.current || previous.current.index !== i || previous.current.height !== h) {
    previous.current = { index: i, height: h, style: {
      position: 'absolute', left: '0px', right: '0px', top: i * h + 'px', height: h + 'px',
    } };
  }
  const visible = i < props.data.length;
  const key = visible ? props.view.renderKey(i) : null;
  const keyedList = key === null ? null : [key];
  @if (visible) {
    <SlotBox
      data-bake-slot={slot.id}
      data-bake-recycle={props.recycleViews ? undefined : 'off'}
      data-bake-row-change={WEB ? undefined : props.view.rowChange(slot)}
      style={previous.current.style}
    >
      @if (keyedList) {
        @for (const _k of keyedList; key _k) {
          <>{props.renderItem({ item: props.data[i], index: i })}</>
        }
      } @else {
        <>{props.renderItem({ item: props.data[i], index: i })}</>
      }
    </SlotBox>
  }
}

function masonryFallbackRect(col, numColumns, columnGap, fullWidth) {
  if (fullWidth || numColumns <= 1) return { left: '0px', width: '100%' };
  const totalGap = (numColumns - 1) * columnGap;
  const width = `calc((100% - ${totalGap}px) / ${numColumns})`;
  const left = col === 0 ? '0px' : `calc(${col} * ((100% - ${totalGap}px) / ${numColumns} + ${columnGap}px))`;
  return { left, width };
}

function TimelineWebRow(props) @{
  const rowEl = useRef(null);
  const index = props.index;
  const item = props.item;
  const dynamic = props.dynamic;
  const layout = props.layout;
  const itemKey = listRowKey(props.keyExtractor, item, index, props.recycleItems);
  useLayoutEffect(() => {
    if (!dynamic) return;
    const node = rowEl.current;
    if (!node) return;
    const measure = () => props.onMeasure(index, itemKey, node);
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }
  }, [dynamic, index, itemKey, item, layout, props.itemHeight, props.numColumns, props.fullWidth]);
  const style = props.width !== undefined
    ? dynamic
      ? { position: 'absolute', left: props.left, top: props.top + 'px', width: props.width }
      : { position: 'absolute', left: props.left, top: props.top + 'px', width: props.width, height: props.itemHeight + 'px' }
    : dynamic
      ? { position: 'absolute', left: '0px', right: '0px', top: props.top + 'px' }
      : { position: 'absolute', left: '0px', right: '0px', top: props.top + 'px', height: props.itemHeight + 'px' };
  const keyedList = !props.recycleItems ? [itemKey] : null;
  <SlotBox ref={rowEl} data-bake-slot={index} style={style}>
    @if (keyedList) {
      @for (const _k of keyedList; key _k) {
        <>{props.renderItem({ item, index })}</>
      }
    } @else {
      <>{props.renderItem({ item, index })}</>
    }
  </SlotBox>
}

function NativeVirtualSlot(props) @{
  const slot = props.slot;
  const h = props.itemHeight;
  const dynamic = props.dynamic;
  const slotStyleRef = useRef(null);
  const wantHeight = dynamic ? null : h + 'px';
  if (!slotStyleRef.current || slotStyleRef.current.height !== wantHeight) {
    slotStyleRef.current = dynamic ? { width: '100%' } : { width: '100%', height: wantHeight };
  }
  const index = props.view.row(slot);
  const [, render] = useState(0);
  useLayoutEffect(() => slot.subscribe(() => render(bump), index, props.view), [slot, props.view]);
  const valid = index >= 0 && index < props.data.length;
  const key = valid ? props.view.renderKey(index) : null;
  const keyedList = key === null ? null : [key];
  <bake-container
    data-bake-slot={slot.id}
    data-bake-recycle={props.recycleViews ? undefined : 'off'}
    data-bake-row-change={props.view.rowChange(slot)}
    style={slotStyleRef.current}
  >
    @if (valid) {
      @if (keyedList) {
        @for (const _k of keyedList; key _k) {
          <>{props.renderItem({ item: props.data[index], index })}</>
        }
      } @else {
        <>{props.renderItem({ item: props.data[index], index })}</>
      }
    }
  </bake-container>
}

// A child can register once from its mount effect. A renderSlot callback
// can also register synchronously, in which case only that render owns it
// until the layout effect publishes the registration.
function createSlotBinder() {
  const state = { active: false, listener: null, detach: null, draft: null };
  function attach(registration) {
    state.detach?.();
    state.listener = registration;
    state.detach = state.active && registration
      ? state.slot.subscribe(registration.fn, state.shown, state.view)
      : null;
  }
  state.register = (fn) => {
    const registration = { fn };
    const draft = state.draft;
    if (draft) draft.listener = registration;
    else attach(registration);
    return () => {
      if (draft?.listener === registration) draft.listener = null;
      if (state.listener === registration) attach(null);
    };
  };
  state.attach = attach;
  return state;
}

function NativeSignalSlot(props) @{
  const slot = props.slot;
  const h = props.itemHeight;
  const dynamic = props.dynamic;
  const slotStyleRef = useRef(null);
  const wantHeight = dynamic ? null : h + 'px';
  if (!slotStyleRef.current || slotStyleRef.current.height !== wantHeight) {
    slotStyleRef.current = dynamic ? { width: '100%' } : { width: '100%', height: wantHeight };
  }
  const initial = props.view.row(slot);
  const binderRef = useRef(null);
  if (!binderRef.current) binderRef.current = createSlotBinder();
  const binder = binderRef.current;
  const draft = {};
  useLayoutEffect(() => () => {
    binder.active = false;
    binder.attach(null);
  }, [slot]);
  useLayoutEffect(() => {
    binder.slot = slot;
    binder.shown = initial;
    binder.view = props.view;
    const mounting = !binder.active;
    binder.active = true;
    if (draft.listener !== undefined) binder.attach(draft.listener);
    else if (mounting && binder.listener) binder.attach(binder.listener);
  });
  let content;
  binder.draft = draft;
  try {
    content = props.renderSlot(initial, binder.register, slot.id);
  } finally {
    binder.draft = null;
  }
  <bake-container
    data-bake-slot={slot.id}
    data-bake-row-change={props.view.rowChange(slot)}
    style={slotStyleRef.current}
  >{content}</bake-container>
}

// Keep a distinct internal name so the native build checker can identify this component
// after bundling without matching an app's own function named List.
export function BakeList(props) @{
  validateListProps(props, { allowOctaneExtras: true });
  const n = props.data.length;
  const dynamic = props.estimatedItemHeight !== undefined;
  const h = dynamic ? props.estimatedItemHeight : props.itemHeight;
  const overscan = props.overscan ?? 1;
  const stickyToBottom = props.stickyToBottom === true;
  const alignToEnd = props.alignToEnd === true;
  const inverted = props.inverted === true;
  const layoutMode = props.layout ?? 'list';
  const masonry = isMasonryLayout(props);
  const numColumns = resolveListColumns(props);
  const style = octaneStyle(props.style);
  const { columnGap, rowGap } = resolveListGaps(style);
  const keyExtractor = props.keyExtractor ?? defaultListKey;
  const recycleItems = props.recycleItems === true;
  const recycleViews = WEB || props.recycleViews !== false;
  const listFlags = encodeListFlags({
    onVisibleItemsChange: props.onVisibleItemsChange,
    estimatedItemHeight: props.estimatedItemHeight,
    stickyToBottom,
    alignToEnd,
    inverted,
    layout: layoutMode,
    numColumns,
  });
  const defaultPool = !WEB && masonry ? Math.max(24, numColumns * 16) : 24;
  const initialPool = props.initialCount ?? props.poolSize ?? defaultPool;
  const [, renderWindow] = useState(0);
  const [, setTimelineTick] = useState(0);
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
  const useNativeList = !WEB && style != null;
  const fullWidthRows = useNativeList && masonry ? encodeFullWidthRows(props.data, props.isFullWidth) : undefined;
  const refresh = useNativeList ? refreshProps(props) : null;
  const win = useMemo(() => createListSlotPool(initialPool, useNativeList), [useNativeList]);
  const top = useRef(0);
  const view = useRef({ y: 0, height: 0 });
  const el = useRef(null);
  const visibilityRef = useRef({});
  const onScrollRef = useRef(null);
  useLayoutEffect(() => { onScrollRef.current = props.onScroll; }, [props.onScroll]);
  // Without a style the page scrolls, not the List.
  if (WEB) useWebRefresh(el, style == null ? {} : { refreshing: props.refreshing, onRefresh: props.onRefresh });
  const smoothTargetRef = useRef(null);
  const programmaticScrollRef = useRef(null);
  const useTimelineWeb = WEB && style != null && usesTimelineScrollport(props);
  const slotWindow = useTimelineWeb ? null : win.prepare(props.data, Math.max(win.capacity, initialPool), keyExtractor, recycleItems);
  useLayoutEffect(() => {
    if (slotWindow && win.commit(slotWindow)) renderWindow(bump);
  }, [win, slotWindow]);
  const handleBind = useMemo(() => (event) => {
    if (win.onBind(event)) renderWindow(bump);
  }, [win]);
  const scrollInside = WEB && style != null && !useTimelineWeb;
  const className = props.class ?? props.className;

  const timelineRef = useRef(null);
  const timelineModeRef = useRef(masonry);
  if (useTimelineWeb) {
    if (!timelineRef.current || timelineModeRef.current !== masonry) {
      timelineModeRef.current = masonry;
      timelineRef.current = masonry
        ? createMasonryLayout({
            count: n,
            estimatedHeight: h,
            dynamic,
            numColumns,
            columnGap,
            rowGap,
            overscan,
          })
        : createTimelineLayout({
            count: n,
            estimatedHeight: h,
            dynamic,
            stickyToBottom,
            alignToEnd,
            inverted,
            overscan,
          });
    }
    timelineRef.current.syncConfig({
      data: props.data,
      keyExtractor,
      estimatedHeight: h,
      dynamic,
      stickyToBottom,
      alignToEnd,
      inverted,
      numColumns,
      isFullWidth: props.isFullWidth,
      overscan,
    });
  }

  const syncDomScroll = (targetY) => {
    if (import.meta.env.BAKE_TARGET === 'web') {
      const node = el.current;
      if (!node) return;
      // A smooth scroll is never cut short. Its goal moves when rows come or go, or grow, on the way.
      if (smoothTargetRef.current !== null) {
        smoothTargetRef.current = timelineRef.current.moveSmoothScroll(node, smoothTargetRef.current, targetY);
        return;
      }
      if (Math.abs((node.scrollTop || 0) - targetY) > 0.5) {
        programmaticScrollRef.current = { target: targetY, time: Date.now() };
        node.scrollTop = targetY;
      }
    }
  };

  const [rounds] = useState(() =>
    WEB
      ? createMeasureRounds({
          hasRow: (row, key) => timelineRef.current.hasRow(row, key),
          // The offset goes to the page with the render, in the layout effect below.
          apply(row, key, height) {
            const { changed } = timelineRef.current.measureRow(row, key, height);
            if (changed) setTimelineTick((t) => t + 1);
            return changed;
          },
        })
      : null,
  );
  useLayoutEffect(() => rounds?.stop, [rounds]);

  // Inline gaps seed the first render. After commit the DOM resolves both axes,
  // including class gaps and explicit zero, independently of data/column updates.
  useLayoutEffect(() => {
    const node = el.current;
    if (!useTimelineWeb || !masonry || !node || typeof getComputedStyle !== 'function') return;
    const gaps = resolveListGaps(null, getComputedStyle(node));
    if (timelineRef.current.setGaps(gaps.columnGap, gaps.rowGap)) setTimelineTick((t) => t + 1);
  }, [useTimelineWeb, masonry, className, style]);

  const update = () => {
    const v = view.current;
    if (!(v.height > 0)) return;
    if (win.scroll(v.y, top.current, v.height, h, overscan)) renderWindow(bump);
  };

  useLayoutEffect(() => {
    if (!props.ref) return;
    const applyWebTarget = (y, animated) => {
      const node = el.current;
      if (node && typeof node.scrollTo === 'function' && animated && Math.abs((node.scrollTop || 0) - y) > 1) {
        smoothTargetRef.current = y;
        node.scrollTo({ top: y, behavior: 'smooth' });
      } else {
        smoothTargetRef.current = null;
        syncDomScroll(y);
      }
      setTimelineTick((t) => t + 1);
    };
    const handle = useTimelineWeb
      ? {
          scrollToOffset(options) {
            const tl = timelineRef.current;
            if (!tl) return;
            applyWebTarget(tl.scrollToOffset(options?.offset ?? 0), Boolean(options?.animated));
          },
          scrollToEnd(options) {
            const tl = timelineRef.current;
            if (!tl) return;
            applyWebTarget(tl.scrollToEnd(), Boolean(options?.animated));
          },
          scrollToIndex(options) {
            const tl = timelineRef.current;
            if (!tl) return;
            applyWebTarget(tl.scrollToIndex(options?.index ?? 0), Boolean(options?.animated));
          },
        }
      : {
          scrollToOffset(options) {
            const node = el.current;
            if (!node || typeof node.scrollTo !== 'function') return;
            const offset = Math.max(0, Number(options?.offset ?? 0));
            dropWaitingIndex();
            node.scrollTo({ left: 0, top: offset, behavior: options?.animated ? 'smooth' : 'auto' });
          },
          scrollToEnd(options) {
            if (n === 0) return;
            // Not as an offset: the end moves when rows get their heights, and only the host knows where it is.
            indexWaits.current = true;
            setScrollIndexAttr(win.scrollCommand('end', options?.animated));
          },
          scrollToIndex(options) {
            if (n === 0) return;
            const idx = Math.max(0, Math.min(n - 1, Number(options?.index ?? 0) | 0));
            indexWaits.current = true;
            setScrollIndexAttr(win.scrollCommand(idx, options?.animated));
          },
        };
    assignRef(props.ref, handle);
    return () => assignRef(props.ref, null);
  }, [props.ref, useTimelineWeb, n]);

  useLayoutEffect(() => {
    if (!useTimelineWeb) {
      visibilityRef.current.report = undefined;
      timelineRef.current?.reportVisibility(undefined, undefined, visibilityRef.current);
      return;
    }
    const node = el.current;
    const tl = timelineRef.current;
    if (!node || !tl) return;
    const vh = node.clientHeight || 0;
    const vw = node.clientWidth || 0;
    const widthChanged = (vw > 0) !== (tl.viewportWidth > 0) || (masonry && Math.abs(vw - tl.viewportWidth) > 0.5);
    if (vh !== tl.viewportHeight || widthChanged) {
      tl.setViewport(vh, vw);
      syncDomScroll(tl.scrollY);
      setTimelineTick((t) => t + 1);
    } else {
      syncDomScroll(tl.scrollY);
    }
    visibilityRef.current.report = props.onVisibleItemsChange;
    tl.reportVisibility(visibilityRef.current.report, node.scrollTop || 0, visibilityRef.current);
    rounds.rendered();
    // `null`: after every render. Without it Octane infers a list, which new data does not change.
  }, null);

  // H3: Attach Web timeline listeners in useLayoutEffect (no 1-frame flash, stable across appends).
  useLayoutEffect(() => {
    if (!useTimelineWeb) return;
    const node = el.current;
    const tl = timelineRef.current;
    if (!node || !tl) return;
    // The scroll of the app ends where the browser has it now.
    const stopReaderInput = tl.onReaderInput(node, () => {
      if (smoothTargetRef.current === null) return;
      smoothTargetRef.current = null;
      tl.onUserScroll(node.scrollTop || 0);
      setTimelineTick((t) => t + 1);
    });
    const applyScroll = (curTop) => {
      const smoothTarget = smoothTargetRef.current;
      if (smoothTarget !== null) {
        if (Math.abs(curTop - smoothTarget) <= 2) smoothTargetRef.current = null;
        if (typeof onScrollRef.current === 'function') {
          onScrollRef.current({
            scrollOffset: curTop,
            contentHeight: tl.contentHeight(),
            viewportHeight: tl.viewportHeight,
            isAtEnd: tl.isAtEnd(curTop),
          });
        }
        return;
      }
      const prog = programmaticScrollRef.current;
      if (prog && Date.now() - prog.time < 120 && Math.abs(curTop - prog.target) <= 2) {
        programmaticScrollRef.current = null;
        if (typeof onScrollRef.current === 'function') onScrollRef.current(tl.scrollEvent());
        return;
      }
      programmaticScrollRef.current = null;
      const ev = tl.onUserScroll(curTop);
      if (typeof onScrollRef.current === 'function') onScrollRef.current(ev);
      setTimelineTick((t) => t + 1);
    };
    const onScroll = () => {
      applyScroll(node.scrollTop || 0);
      // An observer may issue another scroll. Finish the incoming one first.
      if (visibilityRef.current.report) tl.reportVisibility(visibilityRef.current.report, node.scrollTop || 0, visibilityRef.current);
    };
    const onResize = () => {
      if (masonry && typeof getComputedStyle === 'function') {
        const computed = resolveListGaps(null, getComputedStyle(node));
        tl.setGaps(computed.columnGap, computed.rowGap);
      }
      tl.setViewport(node.clientHeight || 0, node.clientWidth || 0);
      syncDomScroll(tl.scrollY);
      setTimelineTick((t) => t + 1);
    };
    onResize();
    node.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    let ro = null;
    if ((stickyToBottom || masonry || visibilityRef.current.report) && typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(onResize);
      ro.observe(node);
    }
    return () => {
      node.removeEventListener('scroll', onScroll);
      stopReaderInput();
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [useTimelineWeb, masonry, stickyToBottom, !!props.onVisibleItemsChange]);

  const updateRef = useRef(null);
  updateRef.current = update;
  const webObserver = useRef(null);

  useLayoutEffect(() => {
    if (!WEB || useNativeList || useTimelineWeb) return;
    const observer = createWebListViewportObserver(el.current, scrollInside, ({ top: nextTop, y, height }) => {
      top.current = nextTop;
      view.current = { y, height };
      updateRef.current();
    }, win);
    webObserver.current = observer;
    return () => {
      if (webObserver.current === observer) webObserver.current = null;
      observer.disconnect();
    };
  }, [useNativeList, useTimelineWeb, scrollInside]);

  useLayoutEffect(() => {
    if (!WEB || useNativeList || useTimelineWeb) return;
    webObserver.current?.showRows(props.data, keyExtractor, h);
  }, [useNativeList, useTimelineWeb, scrollInside, h, overscan, props.data]);

  useEffect(() => {
    if (WEB || useNativeList || useTimelineWeb) return;
    if (!view.current.height) view.current.height = globalThis.__bnViewport?.height ?? 0;
    update();
    return host.on('scroll', (v) => {
      view.current = v;
      update();
    });
  }, [useNativeList, useTimelineWeb, scrollInside, h, overscan, n]);

  const onNativeScroll =
    typeof props.onScroll === 'function'
      ? (e) => onScrollRef.current?.(buildNativeScrollEvent(e, el.current, n * h))
      : undefined;


  const timelineRows = [];
  let timelineContentH = n * h;
  if (useTimelineWeb && timelineRef.current) {
    const tl = timelineRef.current;
    timelineContentH = tl.contentHeight();
    const rows = tl.slotRows(initialPool);
    const keys = tl.slotKeys(rows, keyExtractor, recycleItems);
    const hasViewportW = masonry && tl.viewportWidth > 0;
    const activeColGap = masonry ? tl.columnGap : columnGap;
    rows.forEach((index, place) => {
      let left;
      let width;
      const fullWidth = masonry && tl.isFullWidthRow(index);
      if (masonry) {
        if (hasViewportW) {
          left = tl.itemLeft(index) + 'px';
          width = tl.itemWidth(index) + 'px';
        } else {
          const fb = masonryFallbackRect(tl.itemColumn(index), numColumns, activeColGap, fullWidth);
          left = fb.left;
          width = fb.width;
        }
      }
      timelineRows.push({ index, top: tl.rowTop(index), left, width, fullWidth, key: keys[place] });
    });
  }

  @if (useNativeList) {
    <bake-list
      ref={el}
      listItemCount={n}
      listItemHeight={h}
      listFlags={listFlags}
      data-bake-list-rows={slotWindow.rows}
      data-bake-list-changed={slotWindow.items}
      data-bake-list-full-width={fullWidthRows}
      data-bake-scroll-index={scrollIndexAttr}
      style={style}
      class={className}
      onBind={handleBind}
      onVisibleItemsChange={props.onVisibleItemsChange ? (event) => props.onVisibleItemsChange({ indices: event.indices }) : undefined}
      onScroll={onNativeScroll}
      data-bake-refreshing={refresh['data-bake-refreshing']}
      onRefresh={refresh.onRefresh}
    >
      @for (const slot of slotWindow.slots; key slot.id) {
        @if (props.renderSlot) {
          <NativeSignalSlot
            slot={slot}
            view={slotWindow.forSlots}
            itemHeight={h}
            dynamic={dynamic}
            renderSlot={props.renderSlot}
          />
        } @else {
          <NativeVirtualSlot
            slot={slot}
            data={props.data}
            itemHeight={h}
            dynamic={dynamic}
            view={slotWindow.forSlots}
            recycleViews={recycleViews}
            renderItem={props.renderItem}
          />
        }
      }
    </bake-list>
  } @else if (useTimelineWeb) {
    <ListBox
      ref={el}
      role="list"
      class={className ? 'bake-view ' + className : 'bake-view'}
      style={scrollAreaStyle(style)}
      data-bake-virtual={h + ' ' + n + ' ' + Math.max(initialPool, timelineRows.length) + ' ' + overscan}
    >
      <ListSpacer style={{ height: timelineContentH + 'px', width: '1px' }} aria-hidden="true" />
      @for (const row of timelineRows; key row.key) {
        <TimelineWebRow
          index={row.index}
          item={props.data[row.index]}
          top={row.top}
          left={row.left}
          width={row.width}
          itemHeight={h}
          dynamic={dynamic}
          keyExtractor={keyExtractor}
          recycleItems={recycleItems}
          renderItem={props.renderItem}
          onMeasure={rounds?.measure}
          numColumns={numColumns}
          fullWidth={row.fullWidth}
          layout={timelineRef.current}
        />
      }
    </ListBox>
  } @else {
    <ListBox
      ref={el}
      role="list"
      class={className}
      style={scrollInside ? scrollAreaStyle(style) : { position: 'relative', height: n * h + 'px' }}
      data-bake-virtual={h + ' ' + n + ' ' + slotWindow.capacity + ' ' + overscan}
      onLayout={(e) => {
        top.current = listPageTop(e, view.current.y);
        update();
      }}
    >
      @if (scrollInside) {
        <ListSpacer style={{ height: n * h + 'px', width: '1px' }} aria-hidden="true" />
      }
      @for (const slot of slotWindow.slots; key slot.id) {
        <VirtualSlot
          slot={slot}
          data={props.data}
          itemHeight={h}
          view={slotWindow}
          recycleViews={recycleViews}
          renderItem={props.renderItem}
        />
      }
    </ListBox>
  }
}
