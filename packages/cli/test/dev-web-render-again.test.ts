// pnpm exec vitest run packages/cli/test/dev-web-render-again.test.ts
//
// The web dev client renders the app again when a render error unmounted it and new JavaScript
// ran: the browser end of it is in dev.test.ts (`a save that fixes a render crash`).
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { describe, test } from 'vitest';
import { renderAgainAfterUpdate } from '../src/dev-render-again.ts';
import { createWebDevClientSource } from '../src/dev-web-client.ts';

/** A stand-in for any DOM node the overlay builds: every property and call returns another one. */
function fakeNode(): any {
  const store: Record<PropertyKey, unknown> = {};
  return new Proxy(function () {}, {
    get(_, key) {
      if (key in store) return store[key];
      if (key === 'then') return undefined;
      if (key === 'length') return 0;
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      if (key === Symbol.toPrimitive) return () => '';
      return (store[key] = fakeNode());
    },
    set(_, key, value) {
      store[key] = value;
      return true;
    },
    apply: () => fakeNode(),
  });
}

/** Runs the web dev client on a page whose app root is empty or not; `flush` runs its timers. */
function runPage({ renderApp = true, fails = () => false } = {}) {
  const hot = new Map<string, (data: any) => void>();
  const errorListeners: ((event: any) => void)[] = [];
  const root = { empty: false, hasChildNodes: () => !root.empty };
  const calls = { renders: 0, reloads: 0 };
  const timers: (() => void)[] = [];
  const flush = () => {
    while (timers.length) timers.shift()!();
  };
  const ctx: any = createContext({
    document: {
      readyState: 'loading',
      activeElement: null,
      body: { appendChild() {} },
      documentElement: fakeNode(),
      createElement: () => fakeNode(),
      createTextNode: () => fakeNode(),
      getElementById: (id: string) => (id === 'root' ? root : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    HTMLElement: class {},
    addEventListener: (type: string, fn: (event: any) => void) => {
      if (type === 'error') errorListeners.push(fn);
    },
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn: () => void) => fn(),
    setTimeout: (fn: () => void) => timers.push(fn),
    clearTimeout() {},
    fetch: () => Promise.reject(new Error('no dev server')),
    location: { reload: () => calls.reloads++ },
    __hot: { on: (event: string, fn: (data: any) => void) => hot.set(event, fn), send() {} },
  });
  ctx.window = ctx;
  if (renderApp)
    ctx.__bakeRenderApp = () => {
      calls.renders++;
      if (fails()) throw new Error('still broken');
      root.empty = false;
    };
  runInContext(
    createWebDevClientSource({ react: false, reactRefreshUrl: '/@react-refresh' }).replaceAll('import.meta.hot', '__hot'),
    ctx,
  );
  /** A render error nothing caught: the renderer unmounted the app. */
  const crash = () => {
    root.empty = true;
    for (const fn of errorListeners) fn({ error: new Error('render crash'), message: 'render crash' });
  };
  /** A Vite hot update applied; the client's timers have not run yet. */
  const applied = (...files: string[]) =>
    hot.get('vite:afterUpdate')!({
      type: 'update',
      updates: files.map((file) => {
        const [type, path] = file.split(' ');
        return { type, path, acceptedPath: path, timestamp: 1 };
      }),
    });
  const update = (...files: string[]) => {
    applied(...files);
    flush();
  };
  return { root, calls, crash, applied, flush, update };
}

describe('renderAgainAfterUpdate', () => {
  const root = (empty: boolean) => ({ hasChildNodes: () => !empty });
  test('an empty root renders again, or the page loads again without a way to render it', () => {
    assert.equal(renderAgainAfterUpdate({ root: root(true), crashedSinceUpdate: false, canRender: true }), 'render');
    assert.equal(renderAgainAfterUpdate({ root: root(true), crashedSinceUpdate: false, canRender: false }), 'reload');
  });
  test('a mounted app, a page without the root, or a new error since the update: nothing', () => {
    for (const canRender of [true, false]) {
      assert.equal(renderAgainAfterUpdate({ root: root(false), crashedSinceUpdate: false, canRender }), 'none');
      assert.equal(renderAgainAfterUpdate({ root: null, crashedSinceUpdate: false, canRender }), 'none');
      assert.equal(renderAgainAfterUpdate({ root: root(true), crashedSinceUpdate: true, canRender }), 'none');
    }
  });
});

describe('web dev client after a render error', () => {
  test('a JavaScript update renders an app the error unmounted again, once', () => {
    const page = runPage();
    page.crash();
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.renders, 1);
    assert.equal(page.root.empty, false);
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.renders, 1, 'a mounted app is left to its own hot updates');
  });

  test('a stylesheet-only update leaves the app unmounted until JavaScript runs', () => {
    const page = runPage();
    page.crash();
    page.update('css-update /src/styles.css', 'js-update /src/styles.css');
    assert.equal(page.calls.renders, 0);
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.renders, 1);
  });

  test('an app on its root (React refresh rendered it again, or an event handler threw) is left alone', () => {
    const page = runPage();
    page.crash();
    page.root.empty = false;
    page.update('js-update /src/App.tsx');
    assert.equal(page.calls.renders, 0);
  });

  test('an error thrown while rendering again counts as a crash: the next JavaScript update tries again', () => {
    let broken = true;
    const page = runPage({ fails: () => broken });
    page.crash();
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.renders, 1);
    assert.equal(page.root.empty, true);
    broken = false;
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.renders, 2);
    assert.equal(page.root.empty, false);
  });

  test('an error after the update (a refresh that failed again) is left to that renderer', () => {
    const page = runPage();
    page.crash();
    page.applied('js-update /src/App.tsx');
    page.crash();
    page.flush();
    assert.equal(page.calls.renders, 0);
    page.update('js-update /src/App.tsx');
    assert.equal(page.calls.renders, 1, 'the next JavaScript update still renders the app again');
  });

  test('a page without a way to render the app again loads again', () => {
    const page = runPage({ renderApp: false });
    page.crash();
    page.update('js-update /src/App.tsrx');
    assert.equal(page.calls.reloads, 1);
  });
});
