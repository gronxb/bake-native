import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { describe, test } from 'vitest';
import { appUnmountedFrom } from '../src/dev-overlay-app-state.ts';
import { hotUpdateRunsScript, overlayClosesOn, overlayDismissalTable } from '../src/dev-overlay-dismissal.ts';
import { createWebDevClientSource } from '../src/dev-web-client.ts';

/** A stand-in for any DOM node the overlay builds: every property and call returns another one. */
function fakeNode(onRemove?: (node: unknown) => void): any {
  const store: Record<PropertyKey, unknown> = {};
  const node: any = new Proxy(function () {}, {
    get(_, key) {
      if (key in store) return store[key];
      if (key === 'remove') return () => onRemove?.(node);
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
  return node;
}

/** Runs the generated web dev client against a fake page and returns its HMR handlers. */
function runWebDevClient() {
  const overlays: unknown[] = [];
  const created: any[] = [];
  const hot = new Map<string, (data: any) => void>();
  const windowListeners = new Map<string, ((event: any) => void)[]>();
  // The generated web entry mounts the app, whichever renderer it uses, into <div id="root">.
  const root = { childNodes: [{}] as unknown[], textContent: '', hasChildNodes: () => root.childNodes.length > 0 };
  const rootObservers = new Set<{ notify: () => void }>();
  class MutationObserver {
    connected = false;
    constructor(private readonly callback: () => void) {}
    notify = () => this.connected && this.callback();
    observe(target: unknown, init: { childList?: boolean }) {
      assert.equal(target, root, 'only #root is watched');
      assert.equal(init.childList, true);
      this.connected = true;
      rootObservers.add(this);
    }
    disconnect() {
      this.connected = false;
      rootObservers.delete(this);
    }
  }
  const remove = (node: unknown) => {
    const at = overlays.indexOf(node);
    if (at >= 0) overlays.splice(at, 1);
  };
  const document = {
    readyState: 'loading',
    activeElement: null,
    body: { appendChild: (node: unknown) => overlays.push(node) },
    documentElement: fakeNode(),
    createElement: () => {
      const node = fakeNode(remove);
      created.push(node);
      return node;
    },
    createTextNode: () => fakeNode(),
    getElementById: (id: string) => (id === 'root' ? root : null),
    querySelector: () => overlays[0] ?? null,
    querySelectorAll: () => [...overlays],
    addEventListener() {},
  };
  const ctx: any = createContext({
    document,
    HTMLElement: class {},
    MutationObserver,
    addEventListener: (event: string, fn: (event: any) => void) =>
      windowListeners.set(event, [...(windowListeners.get(event) ?? []), fn]),
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: () => Promise.reject(new Error('no dev server')),
    __hot: { on: (event: string, fn: (data: any) => void) => hot.set(event, fn), send() {} },
  });
  ctx.window = ctx;
  const source = createWebDevClientSource({ react: false, reactRefreshUrl: '/@react-refresh' }).replaceAll(
    'import.meta.hot',
    '__hot',
  );
  runInContext(source, ctx);
  const fire = (event: string, data?: unknown) => {
    const handler = hot.get(event);
    assert.ok(handler, `the client listens for ${event}`);
    handler(data);
  };
  const show = (kind: string) =>
    ctx.__bakeErrorOverlay.show({ kind, title: kind, message: kind, target: 'web', frames: [], codeFrame: null });
  const update = (...files: string[]) => ({
    type: 'update',
    updates: files.map((file) => {
      const [type, path] = file.split(' ');
      return { type, path, acceptedPath: path, timestamp: 1 };
    }),
  });
  /** An uncaught error reaches the page the way the browser reports it; resolves once the overlay shows. */
  const throwError = async (message: string) => {
    const event = { error: new Error(message), message };
    for (const listener of windowListeners.get('error') ?? []) listener(event);
    await new Promise((done) => setImmediate(done));
  };
  /** The text of the state chip in the overlay on screen. */
  const chip = () => {
    assert.equal(overlays.length, 1, 'an overlay is open');
    const chips = created.filter((node) => node.className === 'state-chip' || node.className === 'state-chip lost');
    return String(chips.at(-1).textContent);
  };
  const renderer = {
    /** A render error nothing caught: the renderer removed the app from #root. */
    unmount: () => {
      root.childNodes = [];
      for (const observer of [...rootObservers]) observer.notify();
    },
    /** The app rendered into #root again. */
    mount: () => {
      root.childNodes = [{}];
      for (const observer of [...rootObservers]) observer.notify();
    },
  };
  return { overlays, fire, show, update, throwError, chip, renderer, rootObservers };
}

describe('overlayClosesOn', () => {
  test('a passing build closes only a build error; new JavaScript closes every kind', () => {
    assert.equal(overlayClosesOn('build', 'build'), true);
    for (const kind of ['hmr', 'runtime', 'unhandledRejection'] as const) {
      assert.equal(overlayClosesOn(kind, 'build'), false, kind);
      assert.equal(overlayClosesOn(kind, 'script'), true, kind);
    }
    assert.equal(hotUpdateRunsScript({ type: 'js-update', path: '/src/App.tsx' }), true);
    assert.equal(hotUpdateRunsScript({ type: 'js-update', path: '/src/Button.module.css?t=1' }), false);
    assert.equal(hotUpdateRunsScript({ type: 'js-update', path: '/src/styles.css' }), false);
    assert.equal(hotUpdateRunsScript({ type: 'css-update', path: '/src/styles.css' }), false);
    assert.deepEqual(overlayDismissalTable(), {
      build: ['build'],
      script: ['build', 'hmr', 'runtime', 'unhandledRejection'],
    });
  });
});

describe('appUnmountedFrom', () => {
  test('the app is unmounted only when its root is on the page and holds nothing', () => {
    assert.equal(appUnmountedFrom({ hasChildNodes: () => false }), true);
    assert.equal(appUnmountedFrom({ hasChildNodes: () => true }), false);
    assert.equal(appUnmountedFrom(null), false, 'a page without the root says nothing about the app');
  });
});

describe('web dev error overlay', () => {
  test('a runtime error overlay survives a stylesheet-only build', () => {
    const page = runWebDevClient();
    page.show('runtime');
    assert.equal(page.overlays.length, 1);
    page.fire('bake:build', { build: 2 });
    page.fire('vite:afterUpdate', page.update('js-update /src/styles.css', 'css-update /src/theme.css'));
    assert.equal(page.overlays.length, 1, 'a CSS-only save keeps the "App unmounted" overlay');
  });

  test('a runtime or HMR error overlay closes once a JavaScript update applies', () => {
    for (const kind of ['runtime', 'hmr', 'unhandledRejection']) {
      const page = runWebDevClient();
      page.show(kind);
      page.fire('bake:build', { build: 2 });
      assert.equal(page.overlays.length, 1, `${kind}: kept until JavaScript runs again`);
      page.fire('vite:afterUpdate', page.update('css-update /src/styles.css', 'js-update /src/App.tsx'));
      assert.equal(page.overlays.length, 0, `${kind}: closed by the JavaScript update`);
    }
  });

  test('a build error overlay closes on the next build that passes, CSS-only or not', () => {
    const page = runWebDevClient();
    page.show('build');
    page.fire('bake:build', { build: 2 });
    assert.equal(page.overlays.length, 0);
  });

  test('a later build error replaces a runtime overlay and then closes on the next passing build', () => {
    const page = runWebDevClient();
    page.show('runtime');
    page.fire('bake:error', { kind: 'build', title: 'b', message: 'b', target: 'web', frames: [], codeFrame: null });
    assert.equal(page.overlays.length, 1);
    page.fire('bake:build', { build: 3 });
    assert.equal(page.overlays.length, 0);
  });

  test('an overlay from a Vite server error closes on the next passing build, CSS-only or not', async () => {
    const page = runWebDevClient();
    page.fire('vite:error', { err: { message: 'Failed to load url /src/missing.css', stack: '' } });
    await new Promise((done) => setImmediate(done));
    assert.equal(page.overlays.length, 1);
    page.fire('bake:build', { build: 2 });
    assert.equal(page.overlays.length, 0, 'nothing of the update ran, so a passing build clears it');
  });

  test('a closed overlay stays closed on later updates', () => {
    const page = runWebDevClient();
    page.show('runtime');
    page.fire('bake:build', { build: 2 });
    page.fire('vite:afterUpdate', page.update('js-update /src/styles.css', 'css-update /src/theme.css'));
    assert.equal(page.overlays.length, 1);
    page.fire('vite:afterUpdate', page.update('js-update /src/App.tsx'));
    assert.equal(page.overlays.length, 0);
    page.fire('vite:afterUpdate', page.update('js-update /src/App.tsx'));
    assert.equal(page.overlays.length, 0);
  });

  test('a runtime error that left #root empty says "App unmounted"; one that left the app there says "App state kept"', async () => {
    const page = runWebDevClient();
    await page.throwError('handler error from onClick');
    assert.equal(page.chip(), '✓ App state kept', 'a handler error leaves the app mounted');

    page.renderer.unmount();
    await page.throwError('render error');
    assert.equal(page.chip(), 'App unmounted', 'the renderer emptied #root, so the page behind is blank');
  });

  test('the chip says "App unmounted" for any overlay until the app renders into #root again', async () => {
    const page = runWebDevClient();
    page.renderer.unmount();
    await page.throwError('render error');
    assert.equal(page.chip(), 'App unmounted');
    page.fire('bake:error', { kind: 'build', title: 'b', message: 'b', target: 'web', frames: [], codeFrame: null });
    assert.equal(page.chip(), 'App unmounted', 'a build error does not bring the app back');
    page.fire('bake:build', { build: 2 });
    assert.equal(page.overlays.length, 0);

    page.renderer.mount();
    await page.throwError('handler error after the fix');
    assert.equal(page.chip(), '✓ App state kept', 'the app recovered, so the next error keeps its state');
  });

  test('an open overlay updates the chip when the app mounts or unmounts behind it', () => {
    const page = runWebDevClient();
    page.renderer.unmount();
    page.show('build');
    assert.equal(page.chip(), 'App unmounted', 'the page loaded under a build error, before the app mounted');
    page.renderer.mount();
    assert.equal(page.chip(), '✓ App state kept');
    page.renderer.unmount();
    assert.equal(page.chip(), 'App unmounted');
    page.fire('bake:build', { build: 2 });
    assert.equal(page.overlays.length, 0);
    assert.equal(page.rootObservers.size, 0, 'a closed overlay stops watching #root');
  });
});
