import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  createWebListViewportObserver,
  findScrollableAncestor,
  isScrollableOverflow,
  observeWebScreenStackHeight,
  readWebScrollViewport,
  resolveWebScreenStackHeight,
  syncTimelineViewport,
} from './web-container.js';
import { createTimelineLayout } from './virtual-list-engine.js';

function createFakeDom(viewportHeight = 900) {
  const styles = new WeakMap();
  const listeners = new Map<string, Set<() => void>>();
  let winScrollAdds = 0;
  let winScrollRemoves = 0;
  const resizeObservers: Array<{ targets: Set<any>; callback: () => void; disconnected: boolean }> = [];

  class FakeResizeObserver {
    entry: { targets: Set<any>; callback: () => void; disconnected: boolean };
    constructor(cb: () => void) {
      this.entry = { targets: new Set(), callback: cb, disconnected: false };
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

  const win: any = {
    scrollY: 0,
    innerHeight: viewportHeight,
    ResizeObserver: FakeResizeObserver,
    getComputedStyle: (el: any) =>
      styles.get(el) ?? {
        overflowY: 'visible',
        position: 'static',
        display: 'block',
      },
    addEventListener(type: string, fn: () => void) {
      if (type === 'scroll') winScrollAdds += 1;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      if (type === 'scroll') winScrollRemoves += 1;
      listeners.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
    triggerResize(target: any) {
      for (const ro of resizeObservers) {
        if (!ro.disconnected && ro.targets.has(target)) ro.callback();
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    get scrollAddCount() {
      return winScrollAdds;
    },
    get scrollRemoveCount() {
      return winScrollRemoves;
    },
    resizeObservers,
  };

  const doc: any = {
    defaultView: win,
    documentElement: null,
    body: null,
    scrollingElement: null,
  };

  function makeEl(
    opts: {
      style?: Record<string, string>;
      classes?: string[];
      rect?: { top: number; bottom?: number; height?: number };
      clientHeight?: number | (() => number);
      offsetHeight?: number | (() => number);
      scrollHeight?: number | (() => number);
      scrollTop?: number;
      clientTop?: number;
      hidden?: boolean;
    } = {},
  ) {
    const elListeners = new Map<string, Set<() => void>>();
    let scrollAdds = 0;
    let scrollRemoves = 0;
    const children: any[] = [];
    const inlineStyle: Record<string, string> = {};
    const classSet = new Set(opts.classes ?? []);
    const el: any = {
      ownerDocument: doc,
      parentElement: null,
      style: inlineStyle,
      classList: { contains: (name: string) => classSet.has(name) },
      scrollTop: opts.scrollTop ?? 0,
      clientTop: opts.clientTop ?? 0,
      get scrollHeight() {
        return typeof opts.scrollHeight === 'function' ? opts.scrollHeight() : (opts.scrollHeight ?? 0);
      },
      get clientHeight() {
        return typeof opts.clientHeight === 'function' ? opts.clientHeight() : (opts.clientHeight ?? 0);
      },
      get offsetHeight() {
        if (opts.offsetHeight !== undefined) {
          return typeof opts.offsetHeight === 'function' ? opts.offsetHeight() : opts.offsetHeight;
        }
        return el.clientHeight;
      },
      get firstElementChild() {
        return children[0] ?? null;
      },
      nextElementSibling: null,
      append(child: any) {
        if (children.length > 0) children[children.length - 1].nextElementSibling = child;
        child.parentElement = el;
        children.push(child);
        return child;
      },
      getBoundingClientRect() {
        const top = opts.rect?.top ?? 0;
        const height = opts.rect?.height ?? el.clientHeight;
        const bottom = opts.rect?.bottom ?? top + height;
        return { top, bottom, height, left: 0, right: 400, width: 400 };
      },
      getClientRects() {
        return opts.hidden ? [] : [el.getBoundingClientRect()];
      },
      addEventListener(type: string, fn: () => void) {
        if (type === 'scroll') scrollAdds += 1;
        if (!elListeners.has(type)) elListeners.set(type, new Set());
        elListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        if (type === 'scroll') scrollRemoves += 1;
        elListeners.get(type)?.delete(fn);
      },
      emit(type: string) {
        for (const fn of elListeners.get(type) ?? []) fn();
      },
      listenerCount(type: string) {
        return elListeners.get(type)?.size ?? 0;
      },
      get scrollAddCount() {
        return scrollAdds;
      },
      get scrollRemoveCount() {
        return scrollRemoves;
      },
    };
    styles.set(el, {
      overflowY: 'visible',
      position: 'static',
      display: 'block',
      ...opts.style,
    });
    return el;
  }

  doc.documentElement = makeEl({ clientHeight: viewportHeight, scrollHeight: viewportHeight });
  doc.body = doc.documentElement.append(makeEl());
  doc.scrollingElement = doc.documentElement;
  return { win, doc, makeEl };
}

describe('web-container helpers', () => {
  test('isScrollableOverflow accepts auto, scroll, overlay and rejects visible, hidden, clip', () => {
    assert.equal(isScrollableOverflow('auto'), true);
    assert.equal(isScrollableOverflow('scroll'), true);
    assert.equal(isScrollableOverflow('overlay'), true);
    assert.equal(isScrollableOverflow('visible'), false);
    assert.equal(isScrollableOverflow('hidden'), false);
    assert.equal(isScrollableOverflow('clip'), false);
    assert.equal(isScrollableOverflow(undefined), false);
  });

  test('findScrollableAncestor skips non-overflowing overflow-x: auto wrappers (computed overflow-y: auto)', () => {
    const { doc, makeEl } = createFakeDom(900);
    // CSS computes overflow-y: auto when only overflow-x: auto is set, with scrollHeight === clientHeight.
    const hWrap = doc.body.append(makeEl({ style: { overflowY: 'auto' }, clientHeight: 400, scrollHeight: 400 }));
    const list = hWrap.append(makeEl({ clientHeight: 400, scrollHeight: 400 }));
    assert.equal(findScrollableAncestor(list), null);
  });

  test('findScrollableAncestor locates an overflowing ancestor and skips unconstrained wrappers', () => {
    const { doc, makeEl } = createFakeDom(900);
    const outer = doc.body.append(makeEl({ style: { overflowY: 'auto' }, clientHeight: 600, scrollHeight: 8000 }));
    const unconstrained = outer.append(
      makeEl({ style: { overflowY: 'auto' }, clientHeight: 8000, scrollHeight: 8000 }),
    );
    const list = unconstrained.append(makeEl({ clientHeight: 8000, scrollHeight: 8000 }));
    assert.equal(findScrollableAncestor(list), outer);
  });

  test('findScrollableAncestor respects CSS Overflow 3 viewport propagation on body/html', () => {
    const { doc, makeEl } = createFakeDom(900);
    const list = doc.body.append(makeEl({ clientHeight: 4000, scrollHeight: 4000 }));
    assert.equal(findScrollableAncestor(list), null);

    const custom = createFakeDom(900);
    custom.doc.documentElement = custom.makeEl({ style: { overflowY: 'hidden' }, clientHeight: 900 });
    custom.doc.scrollingElement = custom.doc.documentElement;
    custom.doc.body = custom.doc.documentElement.append(
      custom.makeEl({ style: { overflowY: 'auto' }, clientHeight: 900, scrollHeight: 4000 }),
    );
    const innerList = custom.doc.body.append(custom.makeEl({ clientHeight: 4000 }));
    assert.equal(findScrollableAncestor(innerList), custom.doc.body);
  });

  test('findScrollableAncestor stops at position: fixed unless the fixed element itself scrolls', () => {
    const { doc, makeEl } = createFakeDom(900);
    const pageScroller = doc.body.append(
      makeEl({ style: { overflowY: 'auto' }, clientHeight: 600, scrollHeight: 5000 }),
    );
    const fixedNonScroll = pageScroller.append(makeEl({ style: { position: 'fixed' }, clientHeight: 300 }));
    const childA = fixedNonScroll.append(makeEl());
    assert.equal(findScrollableAncestor(childA), null);

    const fixedScroll = pageScroller.append(
      makeEl({ style: { position: 'fixed', overflowY: 'auto' }, clientHeight: 300, scrollHeight: 2000 }),
    );
    const childB = fixedScroll.append(makeEl());
    assert.equal(findScrollableAncestor(childB), fixedScroll);
  });

  test('createWebListViewportObserver re-resolves dynamically on 0->500 rows and avoids redundant rebinds', () => {
    const { win, doc, makeEl } = createFakeDom(900);
    let containerScrollHeight = 596;
    let containerScrollTop = 0;
    const scroller = doc.body.append(
      makeEl({
        style: { overflowY: 'auto' },
        rect: { top: 200, height: 600 },
        clientHeight: 596,
        scrollHeight: () => containerScrollHeight,
        clientTop: 2,
      }),
    );
    const list = scroller.append(
      makeEl({
        rect: { top: 302, height: 0 },
        clientHeight: 0,
      }),
    );
    list.getBoundingClientRect = () => ({
      top: 302 - containerScrollTop,
      bottom: 302 + containerScrollHeight - containerScrollTop,
      height: containerScrollHeight,
      left: 0,
      right: 400,
      width: 400,
    });

    const readings: Array<{ top: number; y: number; height: number }> = [];
    const observer = createWebListViewportObserver(list, false, (v) => readings.push(v));

    // Initially 0 rows -> scroller doesn't overflow yet -> bound to window.
    assert.equal(win.listenerCount('scroll'), 1);
    assert.equal(scroller.listenerCount('scroll'), 0);

    // Repeated sync with same scroller does not churn listeners.
    observer.sync();
    assert.equal(win.scrollAddCount, 1);
    assert.equal(win.scrollRemoveCount, 0);

    // Populate 500 rows -> container overflows -> moves listener from window to scroller once.
    containerScrollHeight = 20_100;
    observer.sync();
    assert.equal(win.listenerCount('scroll'), 0);
    assert.equal(scroller.listenerCount('scroll'), 1);
    assert.equal(scroller.scrollAddCount, 1);
    assert.deepEqual(readings.at(-1), { top: 100, y: 0, height: 596 });

    // Resizing / syncing while scroller stays the same does NOT rebind listener.
    win.triggerResize(list);
    observer.sync();
    assert.equal(scroller.scrollAddCount, 1);
    assert.equal(scroller.scrollRemoveCount, 0);

    containerScrollTop = 10_100;
    scroller.scrollTop = 10_100;
    scroller.emit('scroll');
    assert.deepEqual(readings.at(-1), { top: 100, y: 10_100, height: 596 });

    // Direct self-scrollport measurement (`scrollInside = true`).
    assert.deepEqual(readWebScrollViewport(list, list, win), { top: 0, y: 0, height: 0 });

    observer.disconnect();
    assert.equal(scroller.listenerCount('scroll'), 0);
    assert.equal(win.listenerCount('resize'), 0);
    assert.equal(win.resizeObservers[0].disconnected, true);
  });

  test('a List that scrolls inside itself reports its padding, as one object until it changes', () => {
    const { win, doc, makeEl } = createFakeDom(900);
    const style = { paddingTop: '20px', paddingRight: '32px', paddingBottom: '40px', paddingLeft: '16px' };
    const list = doc.body.append(makeEl({ style, clientHeight: 200, scrollHeight: 1060 }));
    const seen: any[] = [];
    const observer = createWebListViewportObserver(list, true, (viewport, insets) => seen.push({ viewport, insets }));
    assert.deepEqual(seen[0], {
      viewport: { top: 20, y: 0, height: 200 },
      insets: { top: 20, right: 32, bottom: 40, left: 16 },
    });
    list.scrollTop = 50;
    list.emit('scroll');
    win.triggerResize(list);
    assert.equal(seen.length, 3);
    assert.equal(seen[2].insets, seen[0].insets);
    style.paddingTop = '30px';
    win.triggerResize(list);
    assert.equal(seen[3].insets.top, 30);
    observer.disconnect();
  });

  test('syncTimelineViewport tells whether the height or the padding changed', () => {
    const { doc, makeEl } = createFakeDom(900);
    const style = { paddingTop: '20px', paddingRight: '0px', paddingBottom: '40px', paddingLeft: '0px' };
    const list = doc.body.append(makeEl({ style, clientHeight: 200 }));
    const layout = createTimelineLayout({ count: 20, estimatedHeight: 50 });
    assert.equal(syncTimelineViewport(list, layout), true);
    assert.equal(layout.contentHeight(), 1060);
    assert.equal(syncTimelineViewport(list, layout), false);
    style.paddingBottom = '0px';
    assert.equal(syncTimelineViewport(list, layout), true);
    assert.equal(layout.contentHeight(), 1020);
  });

  test('resolveWebScreenStackHeight uses 100% for definite-height parents and 100vh fallback otherwise', () => {
    const { doc, makeEl } = createFakeDom(900);
    const host = doc.body.append(makeEl({ clientHeight: 596, rect: { top: 200, height: 600 } }));
    const definiteStack = host.append(
      makeEl({
        clientHeight: () => (definiteStack.style.height === '100%' ? 596 : 0),
        rect: { top: 202, height: 596 },
      }),
    );
    assert.equal(resolveWebScreenStackHeight(definiteStack), '100%');

    // Indefinite parent without tab bar spacer -> 100vh.
    const autoRoot = doc.body.append(makeEl({ clientHeight: 0 }));
    const autoStack = autoRoot.append(makeEl({ clientHeight: 0 }));
    assert.equal(resolveWebScreenStackHeight(autoStack), '100vh');

    // Indefinite parent with .bake-ui-tabbar-space sibling -> calc(100vh - 57px).
    const tabRoot = doc.body.append(makeEl({ clientHeight: 57 }));
    const tabStack = tabRoot.append(makeEl({ clientHeight: 0 }));
    tabRoot.append(makeEl({ classes: ['bake-ui-tabbar-space'], clientHeight: 57, offsetHeight: 57 }));
    assert.equal(resolveWebScreenStackHeight(tabStack), 'calc(100vh - 57px)');
  });

  test('observeWebScreenStackHeight switches between 100vh and 100% when parent height changes', () => {
    const { win, doc, makeEl } = createFakeDom(900);
    let definiteParent = false;
    const parent = doc.body.append(makeEl({ clientHeight: () => (definiteParent ? 596 : 0) }));
    const stack = parent.append(
      makeEl({
        clientHeight: () => (definiteParent && stack.style.height === '100%' ? 596 : 0),
      }),
    );

    const heights: string[] = [];
    const stop = observeWebScreenStackHeight(stack, (h) => heights.push(h));
    assert.deepEqual(heights, ['100vh']);

    definiteParent = true;
    win.triggerResize(parent);
    assert.deepEqual(heights, ['100vh', '100%']);

    stop();
    assert.equal(win.listenerCount('resize'), 0);
  });
});
