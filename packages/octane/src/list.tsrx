import { WebSlotBox, WebListBox, WebListSpacer } from './list-web.tsrx';
import { useState, useEffect, useLayoutEffect, useRef } from 'octane';
import { octaneStyle } from './style.js';
import { host } from '@bake-native/core';
import {
  STICKY_BOTTOM_THRESHOLD,
  createTimelineLayout,
  createWebListViewportObserver,
  detectPrependDelta,
  encodeListFlags,
  listPageTop,
  usesTimelineScrollport,
  validateListProps,
  virtualFirst,
  virtualPool,
  virtualSlotRow,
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

const defaultKey = (item, index) => String(item?.key ?? item?.id ?? index);

function scrollAreaStyle(style) {
  if (typeof style === 'string') return 'position:relative;overflow-y:auto;' + style;
  return { position: 'relative', overflowY: 'auto', ...style };
}

function assignRef(ref, value) {
  if (!ref) return;
  if (typeof ref === 'function') ref(value);
  else if (typeof ref === 'object') ref.current = value;
}

function resolveRowKey(keyExtractor, item, index, recycleItems) {
  const key = keyExtractor(item, index);
  if (!recycleItems && typeof key !== 'string') {
    throw new Error('keyExtractor must return a stable string key, such as item.id or String(index).');
  }
  return key;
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

// Each slot owns its row update. Scrolling past one row should not run every
// other slot's renderItem. Parent renders still pass through the current items and callback.
function VirtualSlot(props) @{
  const slot = props.slot;
  const window = props.window;
  const row = () => virtualSlotRow(window.first, slot, window.pool);
  const [, setIndex] = useState(row());
  useEffect(() => {
    window.slots.set(slot, setIndex);
    setIndex(row());
    return () => { window.slots.delete(slot); };
  }, []);
  const i = row();
  const h = props.itemHeight;
  const previous = useRef(null);
  if (!previous.current || previous.current.index !== i || previous.current.height !== h) {
    previous.current = { index: i, height: h, style: {
      position: 'absolute', left: '0px', right: '0px', top: i * h + 'px', height: h + 'px',
    } };
  }
  const visible = i < props.data.length;
  const rowKey = visible ? resolveRowKey(props.keyExtractor, props.data[i], i, props.recycleItems) : null;
  const keyedList = visible && !props.recycleItems ? [rowKey] : null;
  @if (visible) {
    <SlotBox
      data-bake-slot={slot}
      data-bake-recycle={props.recycleViews ? undefined : 'off'}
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

function TimelineWebRow(props) @{
  const rowEl = useRef(null);
  const index = props.index;
  const item = props.item;
  const dynamic = props.dynamic;
  const itemKey = resolveRowKey(props.keyExtractor, item, index, props.recycleItems);
  useLayoutEffect(() => {
    if (!dynamic) return;
    const node = rowEl.current;
    if (!node) return;
    const measure = () => {
      const rectH = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect().height : 0;
      const hVal = rectH > 0 ? rectH : node.offsetHeight || 0;
      if (hVal > 0) props.onMeasure(index, itemKey, hVal);
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }
  }, [dynamic, index, itemKey, item]);
  const style = dynamic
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
  const initialPos = () => {
    const latest = props.positions[slot];
    return latest !== undefined && latest >= 0 && latest < props.data.length ? latest : slot;
  };
  const [index, setIndex] = useState(initialPos());
  useLayoutEffect(() => {
    props.binders[slot] = setIndex;
    const latest = props.positions[slot];
    if (latest !== undefined && latest >= 0 && latest < props.data.length) setIndex(latest);
    else if (latest !== undefined && latest >= props.data.length) setIndex(slot);
    return () => {
      if (props.binders[slot] === setIndex) props.binders[slot] = undefined;
    };
  }, [props.data.length]);
  const valid = index >= 0 && index < props.data.length;
  const rowKey = valid ? resolveRowKey(props.keyExtractor, props.data[index], index, props.recycleItems) : null;
  const keyedList = valid && !props.recycleItems ? [rowKey] : null;
  <bake-container
    data-bake-slot={slot}
    data-bake-recycle={props.recycleViews ? undefined : 'off'}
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

function NativeSignalSlot(props) @{
  const slot = props.slot;
  const h = props.itemHeight;
  const dynamic = props.dynamic;
  const slotStyleRef = useRef(null);
  const wantHeight = dynamic ? null : h + 'px';
  if (!slotStyleRef.current || slotStyleRef.current.height !== wantHeight) {
    slotStyleRef.current = dynamic ? { width: '100%' } : { width: '100%', height: wantHeight };
  }
  const registerRef = useRef(null);
  if (!registerRef.current) {
    registerRef.current = (fn) => {
      props.binders[slot] = fn;
      const latest = props.positions[slot];
      if (latest !== undefined && latest !== slot) fn(latest);
      return () => {
        if (props.binders[slot] === fn) props.binders[slot] = undefined;
      };
    };
  }
  const initial = props.positions[slot] ?? slot;
  <bake-container data-bake-slot={slot} style={slotStyleRef.current}>{props.renderSlot(initial, registerRef.current, slot)}</bake-container>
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
  const keyExtractor = props.keyExtractor ?? defaultKey;
  const recycleItems = props.recycleItems === true;
  const recycleViews = WEB || props.recycleViews !== false;
  const listFlags = encodeListFlags({
    estimatedItemHeight: props.estimatedItemHeight,
    stickyToBottom,
    alignToEnd,
    inverted,
  });
  const initialPool = props.initialCount ?? props.poolSize ?? 24;
  const [poolSize, setPoolSize] = useState(initialPool);
  const [, setTimelineTick] = useState(0);
  const [scrollIndexAttr, setScrollIndexAttr] = useState(undefined);
  const scrollIndexSeq = useRef(0);
  const windowState = useRef(null);
  if (!windowState.current) windowState.current = { first: 0, pool: poolSize, slots: new Map() };
  const win = windowState.current;
  const top = useRef(0);
  const view = useRef({ y: 0, height: 0 });
  const el = useRef(null);
  const onScrollRef = useRef(null);
  onScrollRef.current = props.onScroll;
  const smoothTargetRef = useRef(null);
  const programmaticScrollRef = useRef(null);
  const binders = useRef(null);
  if (!binders.current) binders.current = [];
  const positions = useRef(null);
  if (!positions.current) positions.current = [];
  const prependState = useRef(null);
  if (!prependState.current) prependState.current = { data: null, count: 0, firstKey: undefined, seq: 0, attr: undefined };

  // H5: Clear cached slot positions when list empties so subsequent population starts cleanly.
  if (n === 0 && positions.current.length > 0) {
    positions.current.length = 0;
  }

  // M4: Detect prepend-at-index-0 idempotently for native hosts.
  if (props.data !== prependState.current.data) {
    const prev = prependState.current;
    const delta = detectPrependDelta(props.data, prev.count, prev.firstKey, keyExtractor);
    const nextSeq = delta > 0 ? prev.seq + 1 : prev.seq;
    const nextAttr = delta > 0 ? `${nextSeq}:${delta}` : prev.attr;
    const nextFirstKey = n > 0 ? keyExtractor(props.data[0], 0) : undefined;
    prependState.current = { data: props.data, count: n, firstKey: nextFirstKey, seq: nextSeq, attr: nextAttr };
  }

  const onBindRef = useRef(null);
  if (!onBindRef.current) {
    onBindRef.current = (e) => {
      positions.current[e.slot] = e.position;
      const fn = binders.current[e.slot];
      if (fn) fn(e.position);
    };
  }
  const style = octaneStyle(props.style);
  const useNativeList = !WEB && style != null;
  const useTimelineWeb = WEB && style != null && usesTimelineScrollport(props);
  const scrollInside = WEB && style != null && !useTimelineWeb;
  const className = props.class ?? props.className;

  const timelineRef = useRef(null);
  if (useTimelineWeb) {
    if (!timelineRef.current) {
      timelineRef.current = createTimelineLayout({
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
      overscan,
    });
  }

  const syncDomScroll = (targetY) => {
    if (import.meta.env.BAKE_TARGET === 'web') {
      const node = el.current;
      if (!node) return;
      if (smoothTargetRef.current !== null) return;
      if (Math.abs((node.scrollTop || 0) - targetY) > 0.5) {
        programmaticScrollRef.current = { target: targetY, time: Date.now() };
        node.scrollTop = targetY;
      }
    }
  };

  const onTimelineMeasure = (row, key, measuredH) => {
    const tl = timelineRef.current;
    if (!tl) return;
    const res = tl.measureRow(row, key, measuredH);
    if (res.changed) {
      syncDomScroll(res.scrollY);
      setTimelineTick((t) => t + 1);
    }
  };

  const update = () => {
    const v = view.current;
    if (!(v.height > 0)) return;
    const pool = virtualPool(v.height, h, overscan, win.pool);
    const first = virtualFirst(v.y, top.current, v.height, h, overscan, props.data.length, pool);
    const oldFirst = win.first;
    const oldPool = win.pool;
    if (first === oldFirst && pool === oldPool) return;
    win.first = first;
    win.pool = pool;
    if (pool !== oldPool) setPoolSize(pool);
    for (const [slot, setIndex] of win.slots) {
      const index = virtualSlotRow(first, slot, pool);
      if (index !== virtualSlotRow(oldFirst, slot, oldPool)) setIndex(index);
    }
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
            node.scrollTo({ left: 0, top: offset, behavior: options?.animated ? 'smooth' : 'auto' });
          },
          scrollToEnd(options) {
            const node = el.current;
            if (!node || typeof node.scrollTo !== 'function') return;
            const target = Math.max(Number(node.scrollHeight) || 0, n * h);
            node.scrollTo({ left: 0, top: target, behavior: options?.animated ? 'smooth' : 'auto' });
          },
          scrollToIndex(options) {
            if (n === 0) return;
            const idx = Math.max(0, Math.min(n - 1, Number(options?.index ?? 0) | 0));
            const animated = options?.animated ? 1 : 0;
            scrollIndexSeq.current += 1;
            setScrollIndexAttr(`${scrollIndexSeq.current}:${idx}:${animated}`);
          },
        };
    assignRef(props.ref, handle);
    return () => assignRef(props.ref, null);
  }, [props.ref, useTimelineWeb, n, h]);

  useLayoutEffect(() => {
    if (!useTimelineWeb) return;
    const node = el.current;
    const tl = timelineRef.current;
    if (!node || !tl) return;
    const vh = node.clientHeight || 0;
    if (vh !== tl.viewportHeight) {
      tl.setViewport(vh);
      syncDomScroll(tl.scrollY);
      setTimelineTick((t) => t + 1);
    } else {
      syncDomScroll(tl.scrollY);
    }
  });

  // H3: Attach Web timeline listeners in useLayoutEffect (no 1-frame flash, stable across appends).
  useLayoutEffect(() => {
    if (!useTimelineWeb) return;
    const node = el.current;
    const tl = timelineRef.current;
    if (!node || !tl) return;
    const cancelSmoothOnUserInput = () => {
      smoothTargetRef.current = null;
    };
    const onScroll = () => {
      const curTop = node.scrollTop || 0;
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
    const onResize = () => {
      tl.setViewport(node.clientHeight || 0);
      syncDomScroll(tl.scrollY);
      setTimelineTick((t) => t + 1);
    };
    onResize();
    node.addEventListener('scroll', onScroll, { passive: true });
    node.addEventListener('wheel', cancelSmoothOnUserInput, { passive: true });
    node.addEventListener('pointerdown', cancelSmoothOnUserInput, { passive: true });
    node.addEventListener('touchstart', cancelSmoothOnUserInput, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      node.removeEventListener('scroll', onScroll);
      node.removeEventListener('wheel', cancelSmoothOnUserInput);
      node.removeEventListener('pointerdown', cancelSmoothOnUserInput);
      node.removeEventListener('touchstart', cancelSmoothOnUserInput);
      window.removeEventListener('resize', onResize);
    };
  }, [useTimelineWeb]);

  const updateRef = useRef(null);
  updateRef.current = update;
  const webObserver = useRef(null);

  useLayoutEffect(() => {
    if (!WEB || useNativeList || useTimelineWeb) return;
    const observer = createWebListViewportObserver(el.current, scrollInside, ({ top: nextTop, y, height }) => {
      top.current = nextTop;
      view.current = { y, height };
      updateRef.current();
    });
    webObserver.current = observer;
    return () => {
      if (webObserver.current === observer) webObserver.current = null;
      observer.disconnect();
    };
  }, [useNativeList, useTimelineWeb, scrollInside]);

  useLayoutEffect(() => {
    if (!WEB || useNativeList || useTimelineWeb) return;
    webObserver.current?.sync();
  }, [useNativeList, useTimelineWeb, scrollInside, h, overscan, n]);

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

  const slots = [];
  for (let slot = 0; slot < Math.min(n, poolSize); slot++) slots.push(slot);

  const timelineRows = [];
  let timelineContentH = n * h;
  if (useTimelineWeb && timelineRef.current) {
    const tl = timelineRef.current;
    timelineContentH = tl.contentHeight();
    const range = tl.viewportHeight > 0 ? tl.visibleRange() : { start: 0, end: Math.min(n, initialPool) };
    for (let i = range.start; i < range.end; i++) {
      timelineRows.push({
        index: i,
        top: tl.rowTop(i),
        key: recycleItems ? String(i - range.start) : resolveRowKey(keyExtractor, props.data[i], i, false),
      });
    }
  }

  @if (useNativeList) {
    <bake-list
      ref={el}
      listItemCount={n}
      listItemHeight={h}
      listFlags={listFlags}
      data-bake-list-prepend={prependState.current.attr}
      data-bake-scroll-index={scrollIndexAttr}
      style={style}
      class={className}
      onBind={onBindRef.current}
      onScroll={onNativeScroll}
    >
      @for (const slot of slots; key slot) {
        @if (props.renderSlot) {
          <NativeSignalSlot
            slot={slot}
            binders={binders.current}
            positions={positions.current}
            itemHeight={h}
            dynamic={dynamic}
            renderSlot={props.renderSlot}
          />
        } @else {
          <NativeVirtualSlot
            slot={slot}
            binders={binders.current}
            positions={positions.current}
            data={props.data}
            itemHeight={h}
            dynamic={dynamic}
            keyExtractor={keyExtractor}
            recycleItems={recycleItems}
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
          itemHeight={h}
          dynamic={dynamic}
          keyExtractor={keyExtractor}
          recycleItems={recycleItems}
          renderItem={props.renderItem}
          onMeasure={onTimelineMeasure}
        />
      }
    </ListBox>
  } @else {
    <ListBox
      ref={el}
      role="list"
      class={className}
      style={scrollInside ? scrollAreaStyle(style) : { position: 'relative', height: n * h + 'px' }}
      data-bake-virtual={h + ' ' + n + ' ' + poolSize + ' ' + overscan}
      onLayout={(e) => {
        top.current = listPageTop(e, view.current.y);
        update();
      }}
    >
      @if (scrollInside) {
        <ListSpacer style={{ height: n * h + 'px', width: '1px' }} aria-hidden="true" />
      }
      @for (const slot of slots; key slot) {
        <VirtualSlot
          slot={slot}
          window={win}
          data={props.data}
          itemHeight={h}
          keyExtractor={keyExtractor}
          recycleItems={recycleItems}
          recycleViews={recycleViews}
          renderItem={props.renderItem}
        />
      }
    </ListBox>
  }
}
