// Framework-agnostic virtual component test harness factory.
// Each closed renderer package (`@bake-native/react/test`, `@bake-native/octane/test`, or future
// renderers) calls `createTestHarness(adapter, options)` to expose a symmetric testing API.
import { createMockHost } from '../signal/mock-host.js';
import { createSignalSession } from '../signal/signal-driver.js';
import { __setTestLocale } from '../locale.js';
import { Dimensions } from '../platform.js';
import { flushMicrotasks, waitFor } from './async.js';
import { fireEvent } from './events.js';
import { emitHostEvent, mockNativeModule, registerHostEventScope, restoreNativeMocks } from './native-mock.js';
import { installNativeTestGlobals } from './native-globals.js';
import { formatNodeTree, wrapTestNode } from './node.js';
import { createQueries, within } from './queries.js';

function normalizePlatform(platform) {
  if (platform === 'mac') return 'macos';
  return platform;
}

/**
 * Create a complete renderer-scoped testing API (`render`, `screen`, `within`, `fireEvent`,
 * `waitFor`, `cleanup`, `mockNativeModule`, `restoreNativeMocks`, `emitHostEvent`).
 */
export function createTestHarness(adapter, harnessOptions = {}) {
  // Installed when the testing package loads, so module-scope code and setup files see them too.
  const frames = installNativeTestGlobals();
  const mounted = new Set();
  let latestResult = null;

  function makeElementHandle(session, rects) {
    const cache = new Map();
    return function elementFn(id) {
      if (id == null) return null;
      let el = cache.get(id);
      if (!el) {
        el = {
          id,
          get value() {
            const rec = session.nodes.get(id);
            return rec?.handle?.attrs?.get('value') ?? rec?.props?.value ?? '';
          },
          set value(v) {
            const rec = session.nodes.get(id);
            if (rec?.handle) rec.handle.attrs.set('value', String(v ?? ''));
          },
          focus() {
            if (typeof session.focus === 'function') {
              session.focus(id);
            } else {
              session.activeElementId = id;
              const rec = session.nodes.get(id);
              if (rec?.handle) rec.handle.focused = true;
            }
          },
          blur() {
            if (typeof session.blur === 'function') {
              session.blur(id);
            } else {
              if (session.activeElementId === id) session.activeElementId = null;
              const rec = session.nodes.get(id);
              if (rec?.handle) rec.handle.focused = false;
            }
          },
          getBoundingClientRect() {
            const rec = session.nodes.get(id);
            const r = (rec?.handle && rects.get(rec.handle)) ?? { x: 0, y: 0, width: 0, height: 0 };
            return {
              x: r.x,
              y: r.y,
              left: r.x,
              top: r.y,
              width: r.width,
              height: r.height,
              right: r.x + r.width,
              bottom: r.y + r.height,
            };
          },
        };
        cache.set(id, el);
      }
      return el;
    };
  }

  function render(target, options = {}) {
    const prevPlatform = globalThis.__bnPlatform;
    const prevViewport = globalThis.__bnViewport;
    const prevInitialProps = globalThis.__bakeInitialProps;
    const prevBn = globalThis.__bn;
    const hadPlatform = Object.prototype.hasOwnProperty.call(globalThis, '__bnPlatform');
    const hadViewport = Object.prototype.hasOwnProperty.call(globalThis, '__bnViewport');
    const hadInitialProps = Object.prototype.hasOwnProperty.call(globalThis, '__bakeInitialProps');
    const hadBn = Object.prototype.hasOwnProperty.call(globalThis, '__bn');

    const platform = options.platform ? normalizePlatform(options.platform) : 'ios';
    globalThis.__bnPlatform = platform;
    if (options.viewport) {
      globalThis.__bnViewport = {
        width: options.viewport.width ?? 390,
        height: options.viewport.height ?? 844,
        scale: options.viewport.scale ?? 2,
      };
      Dimensions._notify?.();
    }
    if (options.hostProps) {
      globalThis.__bakeInitialProps = options.hostProps;
    }
    const prevLocale = globalThis.__bakeAppLocale;
    const hadLocale = Object.prototype.hasOwnProperty.call(globalThis, '__bakeAppLocale');
    if (options.locale) {
      __setTestLocale(options.locale);
    }

    const rects = new WeakMap();
    const bn = createMockHost({ platform });
    bn.rect = (h) => rects.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
    globalThis.__bn = bn;

    const session = createSignalSession(bn);
    const elementFn = makeElementHandle(session, rects);
    const wrapAction = harnessOptions.wrapAction;

    const EVENT_ALIASES = { doubleclick: 'dblclick' };
    const driver = {
      id: 'native',
      signal: session,
      events: {
        classify(name) {
          if (!/^on[A-Z]/.test(name)) return null;
          const type = name.slice(2).toLowerCase();
          return { type: EVENT_ALIASES[type] ?? type, priority: 'discrete' };
        },
      },
      updates: { classify: () => 'update' },
      getPublicInstance: (_, id) => elementFn(id),
      prepareBatch: (_, batch) => ({
        apply: () => session.applyBatch(batch, root, elementFn),
        abort() {},
      }),
    };

    const root = adapter.createRoot(driver, {
      scheduleMicrotask: queueMicrotask,
    });
    session.setHostContext?.(root, elementFn);
    const unregisterScope = root.runInput
      ? registerHostEventScope((fn) => {
          root.runInput(fn);
          session.commitDirect?.();
        })
      : null;

    const resolveTarget = harnessOptions.resolveRenderTarget ?? ((c, p) => ({ Component: c, props: p ?? {} }));
    const ctx = {
      session,
      root,
      bn,
      rects,
      elementFn,
      closeRequestFn: options.onCloseRequest ?? null,
      wrapAction,
      nodeCache: new WeakMap(),
    };

    const runRender = (nextTarget, nextOptions) => {
      const { Component, props } = resolveTarget(nextTarget, nextOptions);
      const execute = () => {
        root.render(Component, props);
        session.commitDirect?.();
      };
      if (wrapAction) wrapAction(execute);
      else execute();
    };

    let disposed = false;
    const unmount = () => {
      if (disposed) return;
      disposed = true;
      mounted.delete(entry);
      unregisterScope?.();
      const execute = () => {
        root.dispose?.();
        session.dispose?.();
      };
      if (wrapAction) wrapAction(execute);
      else execute();

      if (hadPlatform) globalThis.__bnPlatform = prevPlatform;
      else delete globalThis.__bnPlatform;
      if (hadViewport) globalThis.__bnViewport = prevViewport;
      else delete globalThis.__bnViewport;
      if (options.viewport) Dimensions._notify?.();
      if (hadInitialProps) globalThis.__bakeInitialProps = prevInitialProps;
      else delete globalThis.__bakeInitialProps;
      if (hadBn) globalThis.__bn = prevBn;
      else delete globalThis.__bn;
      __setTestLocale(hadLocale ? prevLocale?.tag : undefined);
      if (hadLocale) globalThis.__bakeAppLocale = prevLocale;
      if (latestResult === result) latestResult = null;
    };

    const queries = createQueries(() => session.rootRec, ctx);
    let currentOptions = { ...options };

    const result = {
      ...queries,
      get container() {
        return wrapTestNode(session.rootRec, ctx);
      },
      host: bn,
      rerender(nextTarget, nextOptions) {
        if (disposed) throw new Error('Cannot rerender an unmounted component.');
        currentOptions = nextOptions ? { ...currentOptions, ...nextOptions } : currentOptions;
        runRender(nextTarget, currentOptions);
      },
      unmount,
      debug(node) {
        const tree = node ? node.toPrettyString() : formatNodeTree(session.rootRec, 0);
        console.log(tree);
        return tree;
      },
      toJSON() {
        return formatNodeTree(session.rootRec, 0);
      },
    };

    const entry = { unmount, result };
    try {
      runRender(target, currentOptions);
    } catch (err) {
      unmount();
      throw err;
    }

    mounted.add(entry);
    latestResult = result;
    return result;
  }

  function cleanup() {
    // Unmount in LIFO order so nested render() calls restore saved globals cleanly.
    for (const entry of [...mounted].reverse()) {
      entry.unmount();
    }
    mounted.clear();
    latestResult = null;
    // After unmounting, so effect cleanups can still cancel their frames; then drop what is left.
    frames?.reset();
    restoreNativeMocks();
    // Delete (rather than `.clear()`) so bridges caching the Map reference (e.g. Keyboard) re-attach cleanly.
    delete globalThis.__bakeHostListeners;
  }

  const screen = new Proxy(
    {},
    {
      get(_, prop) {
        if (!latestResult) {
          throw new Error(
            `screen.${String(prop)} was called before render() or after cleanup(). Call render(...) first.`,
          );
        }
        const val = latestResult[prop];
        return typeof val === 'function' ? val.bind(latestResult) : val;
      },
    },
  );

  return {
    render,
    screen,
    within,
    fireEvent,
    waitFor,
    flushMicrotasks,
    cleanup,
    mockNativeModule,
    restoreNativeMocks,
    emitHostEvent,
  };
}
