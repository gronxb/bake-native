import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { describe, test } from 'vitest';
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
  const hot = new Map<string, (data: any) => void>();
  const remove = (node: unknown) => {
    const at = overlays.indexOf(node);
    if (at >= 0) overlays.splice(at, 1);
  };
  const document = {
    readyState: 'loading',
    activeElement: null,
    body: { appendChild: (node: unknown) => overlays.push(node) },
    documentElement: fakeNode(),
    createElement: () => fakeNode(remove),
    createTextNode: () => fakeNode(),
    getElementById: () => null,
    querySelector: () => overlays[0] ?? null,
    querySelectorAll: () => [...overlays],
    addEventListener() {},
  };
  const ctx: any = createContext({
    document,
    HTMLElement: class {},
    addEventListener() {},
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
  return { overlays, fire, show, update };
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
});
