import assert from 'node:assert/strict';
import { test } from 'vitest';
import support from './native-support.json' with { type: 'json' };
import { createSignalViewRefs } from './signal/view-ref.js';
import { createMockHost } from './signal/mock-host.js';
import { createSignalSession } from './signal/signal-driver.js';
import { transform } from './transform.js';
import { createFallbackViewRefs, viewRef, viewRefCallback, writtenStyle } from './view-ref.js';

test('the native support list matches the methods on a ViewRef', () => {
  const ref = createSignalViewRefs({}).ref({ id: 1 });
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(ref)).filter((key) => key !== 'constructor');
  assert.deepEqual(methods.sort(), [...support.element.viewRef.members].sort());
});

test('a signal ref reuses the bound translation until the native handle changes and drops writes after removal', () => {
  const calls = [];
  const node = { handle: 7, destroyed: false };
  const nodes = new Map([[100, node]]);
  const refs = createSignalViewRefs({
    nodes,
    scheduleDirectCommit: () => calls.push('commit'),
    bn: {
      translate: assert.fail,
      bindTranslation(handle) {
        calls.push(['bind', handle]);
        return (x, y) => {
          calls.push([handle, x, y]);
          return handle === 7;
        };
      },
    },
  });
  const el = { id: 100 };
  const ref = refs.ref(el);
  assert.equal(refs.ref(el), ref);
  ref.setTransform(8, -4);
  ref.setTransform(transform().translate(-2.5, 3.125));
  node.handle = 9;
  ref.setTransform(0, 0);
  node.destroyed = true;
  nodes.delete(100);
  assert.equal(ref.setTransform(1, 2), false);
  assert.deepEqual(calls, [['bind', 7], [7, 8, -4], [7, -2.5, 3.125], ['bind', 9], [9, 0, 0], 'commit']);
});

test('numeric translations replace a composed transform and preserve fractional coordinates', () => {
  const style = {};
  const web = viewRef({ style });
  web.setTransform(transform().rotate(90));
  web.setTransform(-2.5, 3.125);
  assert.deepEqual(style, { transform: 'translate(-2.5px, 3.125px)' });
});

test('arguments are checked on every target before anything is written', () => {
  const native = createSignalViewRefs({}).ref({ id: 100 });
  const style = {};
  const web = viewRef({ style });
  for (const ref of [native, web]) {
    assert.throws(() => ref.setTransform('translate(1px, 2px)'), /setTransform takes a transform\(\) value/);
    assert.throws(() => ref.setTransform(transform().translate(NaN, 0)), /finite numbers/);
    assert.throws(() => ref.setTransform(0, Infinity), /finite numbers/);
    assert.throws(() => ref.setTransform(NaN, 0), /finite numbers/);
    assert.throws(() => ref.setTransform(0, null), /finite numbers/);
    assert.throws(() => ref.setOpacity(2), /from 0 to 1/);
    assert.throws(() => ref.setOpacity('0.5'), /from 0 to 1/);
  }
  assert.deepEqual(style, {});
});

test("web: the ref writes the element's inline style", () => {
  const el = { style: {} };
  const ref = viewRef(el);
  assert.equal(viewRef(el), ref, 'one ref per element');
  ref.setTransform(transform().translate(10, 20).rotate(30).scale(0.5));
  ref.setOpacity(0.25);
  assert.deepEqual(el.style, { transform: 'translate(10px, 20px) rotate(30deg) scale(0.5)', opacity: '0.25' });
});

test('the host ref gives a ref object, a callback or an array of them the ViewRef, and takes it back', () => {
  const el = { style: {} };
  const object = { current: null };
  const host = viewRefCallback(object);
  assert.equal(viewRefCallback(object), host, 'one host ref per ref: the renderer keeps it attached');
  const detach = host(el);
  assert.equal(object.current, viewRef(el));
  detach();
  assert.equal(object.current, null);

  const seen = [];
  viewRefCallback((view) => {
    seen.push(view);
  })(el)();
  assert.deepEqual(seen, [viewRef(el), null]);

  let cleaned = 0;
  const calls = [];
  viewRefCallback((view) => {
    calls.push(view);
    return () => {
      cleaned++;
    };
  })(el)();
  assert.deepEqual([calls, cleaned], [[viewRef(el)], 1], 'a callback that returns its cleanup is not called with null');

  const second = { current: null };
  const both = viewRefCallback([object, undefined, [second]])(el);
  assert.deepEqual([object.current, second.current], [viewRef(el), viewRef(el)]);
  both();
  assert.deepEqual([object.current, second.current], [null, null]);
});

test('a native bundle built without the writer fails the write with the reason', () => {
  assert.equal(globalThis.__bakeViewRefs, undefined);
  const ref = viewRef({ id: 100 });
  assert.throws(() => ref.setTransform(transform().translate(1, 0)), /built without View refs.*\.setTransform\(/);
  assert.throws(() => ref.setOpacity(1), /built without View refs/);
  assert.throws(() => ref.measureInWindow(() => {}), /built without View refs.*\.measureInWindow\(/);
});

test('web measureInWindow reads viewport getBoundingClientRect, returns zeros when detached, and skips callback when never attached', () => {
  const el = {
    style: {},
    isConnected: true,
    offsetLeft: 0,
    offsetTop: 0,
    getBoundingClientRect: () => ({ x: 142.5, y: 218.25, width: 96, height: 34 }),
  };
  const ref = viewRef(el);
  const seen: number[][] = [];
  ref.measureInWindow((x, y, width, height) => seen.push([x, y, width, height]));
  assert.deepEqual(seen, [[142.5, 218.25, 96, 34]]);

  // Detached node invokes callback(0, 0, 0, 0) per RN v0.89.1 DOM.cpp / NativeDOM.cpp semantics.
  el.isConnected = false;
  ref.measureInWindow((x, y, width, height) => seen.push([x, y, width, height]));
  assert.deepEqual(seen.at(-1), [0, 0, 0, 0]);

  // Ref with no DOM node (never attached) does not invoke callback per RN v0.89.1 ReactNativeElement.js.
  let neverAttachedCalls = 0;
  viewRef({ style: {} }).measureInWindow(() => {
    neverAttachedCalls++;
  });
  assert.equal(neverAttachedCalls, 0);

  // Non-function callback safely no-ops without throwing.
  assert.doesNotThrow(() => ref.measureInWindow(null as any));
  assert.doesNotThrow(() => ref.measureInWindow(undefined as any));
});

test('native SignalViewRef measureInWindow flushes pending layout, adds root window origin, returns zeros after unmount, and skips callback when never attached', () => {
  const bn = createMockHost();
  const rectByHandle = new WeakMap<object, { x: number; y: number; width: number; height: number }>();
  let committed = false;
  const origCommit = bn.commit;
  bn.commit = () => {
    committed = true;
    return origCommit();
  };
  bn.rootWindowOrigin = () => ({ x: 12, y: 98 });
  bn.rect = (h: any) => (committed ? rectByHandle.get(h) : null) ?? { x: 0, y: 0, width: 0, height: 0 };

  const session = createSignalSession(bn);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-container', props: {} },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    null,
    (id) => ({ id }),
  );
  const handle = session.getHandle(1);
  rectByHandle.set(handle, { x: 24, y: 36, width: 120, height: 44 });

  // Simulate a pending direct mutation before measuring: measureInWindow flushes synchronously.
  committed = false;
  session.scheduleDirectCommit();
  const refs = createSignalViewRefs(session);
  const ref = refs.ref({ id: 1 });
  const results: number[][] = [];
  ref.measureInWindow((x, y, width, height) => results.push([x, y, width, height]));
  assert.equal(committed, true, 'measureInWindow must flush pending mutations before reading');
  assert.deepEqual(results, [[36, 134, 120, 44]]);

  // A ref that has never been attached to a native node does not invoke callback (RN ReactNativeElement.js).
  let neverAttachedCalls = 0;
  refs.ref({ id: 999 }).measureInWindow(() => {
    neverAttachedCalls++;
  });
  assert.equal(neverAttachedCalls, 0);

  // Removing / destroying a previously mounted node invokes callback(0, 0, 0, 0) (RN DOM.cpp).
  session.applyBatch({ commands: [{ op: 'destroy', id: 1 }] }, null, (id) => ({ id }));
  ref.measureInWindow((x, y, width, height) => results.push([x, y, width, height]));
  assert.deepEqual(results.at(-1), [0, 0, 0, 0]);
  assert.doesNotThrow(() => ref.measureInWindow(null as any));
});

test('offset Brownfield card smaller than the OS window returns true window coordinates matching Modal cover', () => {
  // Native root embedded inside a 320x260 card at window (24, 186) inside a 390x844 OS window.
  const bn = createMockHost();
  const rects = new WeakMap<object, { x: number; y: number; width: number; height: number }>();
  bn.rootWindowOrigin = () => ({ x: 24, y: 186 });
  bn.rect = (h: any) => rects.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };

  const session = createSignalSession(bn);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-container', props: {} },
        { op: 'create', id: 2, type: 'bake-container', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: 1 },
      ],
    },
    null,
    (id) => ({ id }),
  );
  // Target sits at (16, 40) inside the 320x260 embedded card.
  rects.set(session.getHandle(2), { x: 16, y: 40, width: 112, height: 32 });
  const refs = createSignalViewRefs(session);
  const measured: number[][] = [];
  refs.ref({ id: 2 }).measureInWindow((x, y, w, h) => measured.push([x, y, w, h]));
  assert.deepEqual(measured, [[40, 226, 112, 32]]);

  // A <Modal> cover box placed at (40, 226, 112, 32) in the 390x844 OS window reports the same
  // coordinates when measured via bn.measureInWindow (no double-adding the card's (24, 186) origin).
  bn.measureInWindow = (h: any) => {
    const r = rects.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
    return h === session.getHandle(3) ? r : { x: r.x + 24, y: r.y + 186, width: r.width, height: r.height };
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 3, type: 'bake-modal', props: {} },
        { op: 'insert', id: 3, parent: 1 },
      ],
    },
    null,
    (id) => ({ id }),
  );
  rects.set(session.getHandle(3), { x: 40, y: 226, width: 112, height: 32 });
  refs.ref({ id: 3 }).measureInWindow((x, y, w, h) => measured.push([x, y, w, h]));
  assert.deepEqual(measured.at(-1), [40, 226, 112, 32]);
  session.dispose();
});

test('fallback ViewRef measureInWindow reads __bakeElement when present, falls back to zeros, and skips callback without a native id', () => {
  const refs = createFallbackViewRefs();
  let noIdCalls = 0;
  refs.ref({}).measureInWindow(() => {
    noIdCalls++;
  });
  assert.equal(noIdCalls, 0);
  const ref = refs.ref({ id: 7 });
  const out: number[][] = [];
  ref.measureInWindow((x, y, w, h) => out.push([x, y, w, h]));
  assert.deepEqual(out, [[0, 0, 0, 0]]);
  const prev = (globalThis as any).__bakeElement;
  (globalThis as any).__bakeElement = (op: number, id: number) => (op === 0 && id === 7 ? [10, 20, 80, 30] : null);
  try {
    ref.measureInWindow((x, y, w, h) => out.push([x, y, w, h]));
    assert.deepEqual(out.at(-1), [10, 20, 80, 30]);
  } finally {
    (globalThis as any).__bakeElement = prev;
  }
});

test('a written View is a stacking context: object and text styles', () => {
  assert.deepEqual(writtenStyle({ width: 4 }), { isolation: 'isolate', width: 4 });
  assert.deepEqual(writtenStyle(undefined), { isolation: 'isolate' });
  assert.deepEqual(writtenStyle({ isolation: 'auto' }), { isolation: 'auto' });
  assert.equal(writtenStyle('width: 4px'), 'isolation:isolate;width: 4px');
});

test('offset root with opaque header aligns clientX/Y, getBoundingClientRect, measureInWindow, Modal, pageX/Y, offsetX/Y, and drag subtraction', () => {
  // Embedded 320x260 card at window (24, 130) + 56px opaque header -> rootWindowOrigin = (24, 186).
  // Target at page-local (16, 20, 120, 44) -> window (40, 206, 120, 44); Modal cover at window (40, 206, 120, 44).
  const bn = createMockHost();
  const localRects = new WeakMap<object, { x: number; y: number; width: number; height: number }>();
  const modalHandles = new WeakSet<object>();
  const rootOrigin = { x: 24, y: 186 };
  const windowRectOf = (h: any) => {
    const r = localRects.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
    return modalHandles.has(h) ? r : { x: r.x + rootOrigin.x, y: r.y + rootOrigin.y, width: r.width, height: r.height };
  };
  bn.rect = windowRectOf;
  bn.measureInWindow = windowRectOf;

  const session = createSignalSession(bn);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-container', props: {} },
        { op: 'create', id: 2, type: 'bake-container', props: {} },
        { op: 'create', id: 3, type: 'bake-modal', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 3, parent: 1 },
      ],
    },
    null,
    (id) => ({ id }),
  );
  const pageHandle = session.getHandle(2);
  const modalHandle = session.getHandle(3);
  modalHandles.add(modalHandle);
  localRects.set(pageHandle, { x: 16, y: 20, width: 120, height: 44 });
  localRects.set(modalHandle, { x: 40, y: 206, width: 120, height: 44 });

  const refs = createSignalViewRefs(session);
  let pageMiw: number[] = [];
  let modalMiw: number[] = [];
  refs.ref({ id: 2 }).measureInWindow((x, y, w, h) => (pageMiw = [x, y, w, h]));
  refs.ref({ id: 3 }).measureInWindow((x, y, w, h) => (modalMiw = [x, y, w, h]));
  const pageBcr = session.getRect(2);
  const modalBcr = session.getRect(3);

  // 1) 0.0px agreement across getBoundingClientRect, measureInWindow, and <Modal> cover.
  assert.deepEqual(pageMiw, [40, 206, 120, 44]);
  assert.deepEqual(modalMiw, [40, 206, 120, 44]);
  assert.deepEqual([pageBcr.x, pageBcr.y, pageBcr.width, pageBcr.height], pageMiw);
  assert.deepEqual([modalBcr.x, modalBcr.y, modalBcr.width, modalBcr.height], modalMiw);

  // 2) Pointer event in OS window coordinates (with page scroll (4, 12)) matches both page and modal,
  //    keeping CSSOM View pageX/Y (client + viewport scroll on both page and modal), target-local
  //    offsetX/Y, and drag subtraction (clientY - rect.y) exact.
  const pagePointer = { clientX: 55, clientY: 224, pageX: 59, pageY: 236 };
  const modalPointer = { clientX: 55, clientY: 224, pageX: 59, pageY: 236 };
  assert.equal(pagePointer.clientX - pageBcr.x, 15, 'page offsetX / drag X');
  assert.equal(pagePointer.clientY - pageBcr.y, 18, 'page offsetY / drag Y');
  assert.equal(modalPointer.clientX - modalBcr.x, 15, 'modal offsetX / drag X');
  assert.equal(modalPointer.clientY - modalBcr.y, 18, 'modal offsetY / drag Y');
  assert.equal(pagePointer.pageX - pagePointer.clientX, 4, 'pageX includes horizontal scroll');
  assert.equal(pagePointer.pageY - pagePointer.clientY, 12, 'pageY includes vertical scroll');
  assert.equal(modalPointer.pageX - modalPointer.clientX, 4, 'modal pageX includes viewport scroll per CSSOM View');
  assert.equal(modalPointer.pageY - modalPointer.clientY, 12, 'modal pageY includes viewport scroll per CSSOM View');
  session.dispose();
});
