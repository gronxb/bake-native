import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  findScrollableAncestor,
  isScrollableOverflow,
  observeWebListViewport,
  observeWebScreenStackHeight,
  readWebScrollViewport,
  resolveWebScreenStackHeight,
} from './web-container.js';

function createFakeDom(viewportHeight = 900) {
  const styles = new WeakMap();
  const listeners = new Map<string, Set<() => void>>();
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
        paddingTop: '0px',
        paddingBottom: '0px',
        marginBottom: '0px',
      },
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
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
      rect?: { top: number; bottom?: number; height?: number };
      clientHeight?: number | (() => number);
      scrollHeight?: number;
      scrollTop?: number;
      clientTop?: number;
      hidden?: boolean;
    } = {},
  ) {
    const elListeners = new Map<string, Set<() => void>>();
    const children: any[] = [];
    const inlineStyle: Record<string, string> = {};
    const el: any = {
      ownerDocument: doc,
      parentElement: null,
      style: inlineStyle,
      scrollTop: opts.scrollTop ?? 0,
      scrollHeight: opts.scrollHeight ?? 0,
      clientTop: opts.clientTop ?? 0,
      get clientHeight() {
        return typeof opts.clientHeight === 'function' ? opts.clientHeight() : (opts.clientHeight ?? 0);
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
        if (!elListeners.has(type)) elListeners.set(type, new Set());
        elListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        elListeners.get(type)?.delete(fn);
      },
      emit(type: string) {
        for (const fn of elListeners.get(type) ?? []) fn();
      },
      listenerCount(type: string) {
        return elListeners.get(type)?.size ?? 0;
      },
    };
    styles.set(el, {
      overflowY: 'visible',
      position: 'static',
      display: 'block',
      paddingTop: '0px',
      paddingBottom: '0px',
      marginBottom: '0px',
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
    // Default html has overflowY: visible -> body overflow propagates to viewport (window).
    const body = doc.body;
    const list = body.append(makeEl({ clientHeight: 4000, scrollHeight: 4000 }));
    assert.equal(findScrollableAncestor(list), null);

    // When html has overflow: hidden and body is an independent scrollport, return body.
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

  test('readWebScrollViewport and observeWebListViewport compute container-relative offsets and clean up', () => {
    const { win, doc, makeEl } = createFakeDom(900);
    let containerScrollTop = 0;
    const scroller = doc.body.append(
      makeEl({
        style: { overflowY: 'auto' },
        rect: { top: 200, height: 600 },
        clientHeight: 596,
        scrollHeight: 8100,
        clientTop: 2,
      }),
    );
    // List starts 100px below scroller content top (200 + 2 + 100 = 302 at scrollTop = 0).
    const list = scroller.append(
      makeEl({
        rect: { top: 302, height: 8000 },
        clientHeight: 8000,
      }),
    );
    list.getBoundingClientRect = () => ({
      top: 302 - containerScrollTop,
      bottom: 8302 - containerScrollTop,
      height: 8000,
      left: 0,
      right: 400,
      width: 400,
    });

    const readings: Array<{ top: number; y: number; height: number }> = [];
    const stop = observeWebListViewport(list, false, (v) => readings.push(v));
    assert.deepEqual(readings.at(-1), { top: 100, y: 0, height: 596 });
    assert.equal(scroller.listenerCount('scroll'), 1);
    assert.equal(win.listenerCount('resize'), 1);

    containerScrollTop = 4100;
    scroller.scrollTop = 4100;
    scroller.emit('scroll');
    assert.deepEqual(readings.at(-1), { top: 100, y: 4100, height: 596 });

    // Direct self-scrollport measurement (`scrollInside = true`).
    assert.deepEqual(readWebScrollViewport(list, list, win), { top: 0, y: 0, height: 8000 });

    stop();
    assert.equal(scroller.listenerCount('scroll'), 0);
    assert.equal(win.listenerCount('resize'), 0);
    assert.equal(win.resizeObservers[0].disconnected, true);
  });

  test('resolveWebScreenStackHeight keeps 100% on direct definite-height parents', () => {
    const { doc, makeEl } = createFakeDom(900);
    const host = doc.body.append(
      makeEl({ style: { overflowY: 'auto' }, clientHeight: 596, rect: { top: 200, height: 600 } }),
    );
    const stack = host.append(
      makeEl({
        clientHeight: () => (stack.style.height === '100%' ? 596 : 0),
        rect: { top: 202, height: 596 },
      }),
    );
    assert.deepEqual(resolveWebScreenStackHeight(stack), { height: '100%', container: null });
  });

  test('resolveWebScreenStackHeight fits bounded ancestor through auto-height wrapper', () => {
    const { doc, makeEl } = createFakeDom(900);
    const host = doc.body.append(
      makeEl({
        style: { overflowY: 'auto', paddingTop: '10px', paddingBottom: '10px' },
        rect: { top: 100, height: 600 },
        clientHeight: 596,
        clientTop: 2,
      }),
    );
    const root = host.append(makeEl({ rect: { top: 112, height: 0 }, clientHeight: 0 }));
    const stack = root.append(makeEl({ rect: { top: 112, height: 0 }, clientHeight: 0 }));
    assert.deepEqual(resolveWebScreenStackHeight(stack), { height: '576px', container: host });
  });

  test('resolveWebScreenStackHeight falls back to 100vh on full-page app even with tabbar-space sibling', () => {
    const { doc, makeEl } = createFakeDom(900);
    const root = doc.body.append(makeEl({ rect: { top: 0, height: 57 }, clientHeight: 57, scrollHeight: 57 }));
    const stack = root.append(makeEl({ rect: { top: 0, height: 0 }, clientHeight: 0 }));
    root.append(makeEl({ rect: { top: 0, height: 57 }, clientHeight: 57 }));
    doc.body.scrollHeight = 57;
    Object.defineProperty(doc.body, 'clientHeight', { get: () => 57 });
    assert.deepEqual(resolveWebScreenStackHeight(stack), { height: '100vh', container: null });
  });

  test('observeWebScreenStackHeight updates height when bounded host container resizes', () => {
    const { win, doc, makeEl } = createFakeDom(900);
    let hostH = 596;
    const host = doc.body.append(
      makeEl({
        style: { overflowY: 'auto' },
        rect: { top: 100, height: 600 },
        clientHeight: () => hostH,
        clientTop: 2,
      }),
    );
    const root = host.append(makeEl({ rect: { top: 102, height: 0 }, clientHeight: 0 }));
    const stack = root.append(makeEl({ rect: { top: 102, height: 0 }, clientHeight: 0 }));

    const heights: string[] = [];
    const stop = observeWebScreenStackHeight(stack, (h) => heights.push(h));
    assert.deepEqual(heights, ['596px']);

    hostH = 416;
    win.triggerResize(host);
    assert.deepEqual(heights, ['596px', '416px']);

    stop();
    assert.equal(win.listenerCount('resize'), 0);
  });
});
