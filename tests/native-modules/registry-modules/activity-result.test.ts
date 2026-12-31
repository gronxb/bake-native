// Web + spec contract tests for registry/modules/activity-result.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const dir = join(repo, 'registry/modules/activity-result');
const specFile = 'ActivityResult.native.ts';

let arMod: any;
let origDocDesc: PropertyDescriptor | undefined;
let origOpenDesc: PropertyDescriptor | undefined;
let origLocDesc: PropertyDescriptor | undefined;
let origAddListener: any;
let origRemoveListener: any;
let origCreateObjectURL: any;

beforeAll(async () => {
  origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  origOpenDesc = Object.getOwnPropertyDescriptor(globalThis, 'open');
  origLocDesc = Object.getOwnPropertyDescriptor(globalThis, 'location');
  origAddListener = globalThis.addEventListener;
  origRemoveListener = globalThis.removeEventListener;
  origCreateObjectURL = URL.createObjectURL;

  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/activity-result/ActivityResult.web.ts');
  arMod = NativeModuleRegistry.getEnforcing('ActivityResult');
});

afterEach(() => {
  if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
  else delete (globalThis as any).document;
  if (origOpenDesc) Object.defineProperty(globalThis, 'open', origOpenDesc);
  else delete (globalThis as any).open;
  if (origLocDesc) Object.defineProperty(globalThis, 'location', origLocDesc);
  else delete (globalThis as any).location;
  globalThis.addEventListener = origAddListener;
  globalThis.removeEventListener = origRemoveListener;
  URL.createObjectURL = origCreateObjectURL;
});

function installMockFileInput(filesToSelect: File[] | null) {
  const created: any[] = [];
  Object.defineProperty(globalThis, 'document', {
    value: {
      body: { appendChild: () => {} },
      createElement: (tag: string) => {
        assert.equal(tag, 'input');
        const listeners = new Map<string, () => void>();
        const attrs = new Map<string, string>();
        const el: any = {
          type: '',
          accept: '',
          multiple: false,
          style: {},
          files: null,
          removed: false,
          setAttribute: (k: string, v: string) => attrs.set(k, v),
          getAttribute: (k: string) => attrs.get(k),
          addEventListener: (t: string, fn: () => void) => listeners.set(t, fn),
          remove: () => {
            el.removed = true;
          },
          click: () => {
            queueMicrotask(() => {
              if (filesToSelect) {
                el.files = filesToSelect;
                listeners.get('change')?.();
              } else {
                listeners.get('cancel')?.();
              }
            });
          },
        };
        created.push(el);
        return el;
      },
    },
    configurable: true,
  });
  URL.createObjectURL = (f: Blob) => `blob:https://example.com/${(f as File).name}`;
  return created;
}

describe('ActivityResult registry module on web', () => {
  test('hasNative reports ActivityResult and all declared members', () => {
    assert.equal(hasNative('ActivityResult'), true);
    for (const member of ['pickMedia', 'captureMedia', 'pickDocument', 'openBrowser', 'openAuthSession']) {
      assert.equal(hasNative(`ActivityResult.${member}`), true, member);
    }
    assert.equal(hasNative('ActivityResult.missing'), false);
  });

  test('URL, redirectUrl scheme, and option bounds validation fail closed with E_ARGUMENT', async () => {
    for (const badUrl of [
      '',
      'http:foo',
      'http://',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://example.com/has space',
    ]) {
      await assert.rejects(() => arMod.openBrowser(badUrl), { code: 'E_ARGUMENT' });
      await assert.rejects(() => arMod.openAuthSession(badUrl, 'myapp://cb'), { code: 'E_ARGUMENT' });
    }
    for (const badRedirect of [
      '',
      'no-scheme',
      'javascript:alert(1)',
      'data:text/html,hi',
      'blob:https://x/1',
      'about:blank',
      '123bad://x',
      'myapp://has space',
    ]) {
      await assert.rejects(() => arMod.openAuthSession('https://auth.example/login', badRedirect), {
        code: 'E_ARGUMENT',
      });
    }

    await assert.rejects(() => arMod.pickMedia({ selectionLimit: 0 }), { code: 'E_ARGUMENT' });
    await assert.rejects(() => arMod.pickMedia({ selectionLimit: 1.5 }), { code: 'E_ARGUMENT' });
    await assert.rejects(() => arMod.pickMedia({ quality: 1.5 }), { code: 'E_ARGUMENT' });
    await assert.rejects(() => arMod.captureMedia({ quality: -0.1 }), { code: 'E_ARGUMENT' });
  });

  test('missing browser document and window.open fail closed with E_UNAVAILABLE', async () => {
    delete (globalThis as any).document;
    delete (globalThis as any).open;
    await assert.rejects(() => arMod.pickMedia(), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => arMod.captureMedia(), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => arMod.pickDocument(), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => arMod.openBrowser('https://bake-native.com'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => arMod.openAuthSession('https://auth.example/login', 'myapp://cb'), {
      code: 'E_UNAVAILABLE',
    });
  });

  test('single-file pickers keep one selection even when the browser returns more', async () => {
    installMockFileInput([new File(['a'], 'a.png'), new File(['b'], 'b.png')]);
    for (const method of ['pickMedia', 'pickDocument', 'captureMedia']) {
      const result = await arMod[method]();
      assert.deepEqual(result.assets.map((asset: File) => asset.name), ['a.png']);
    }
  });

  test('a single remaining slot opens a single-file chooser', async () => {
    const inputs = installMockFileInput([new File(['one'], 'one.png')]);
    await arMod.pickMedia({ multiple: true, selectionLimit: 1 });
    await arMod.pickMedia({ multiple: true, selectionLimit: 2 });
    await arMod.pickMedia({ multiple: true });
    assert.deepEqual(inputs.map((input) => input.multiple), [false, true, true]);
  });

  for (const method of ['pickMedia', 'pickDocument']) {
    test(method + ' releases only URLs created by a failed selection', async () => {
      const inputs = installMockFileInput([new File(['a'], 'a.png'), new File(['b'], 'b.png')]);
      const revoke = URL.revokeObjectURL;
      const released: string[] = [];
      let count = 0;
      URL.createObjectURL = () => {
        if (++count === 4) throw new Error('URL unavailable');
        return 'blob:pick-' + count;
      };
      URL.revokeObjectURL = (url) => released.push(url);
      try {
        const first = await arMod[method]({ multiple: true });
        assert.equal(first.assets.length, 2);
        assert.equal(inputs[0].removed, true);
        await assert.rejects(() => arMod[method]({ multiple: true }), /URL unavailable/);
        assert.deepEqual(released, ['blob:pick-3']);
      } finally {
        URL.revokeObjectURL = revoke;
      }
    });
  }

  test('pickMedia, captureMedia, and pickDocument handle selection, selectionLimit, and cancel', async () => {
    const f1 = new File(['abc'], 'one.png', { type: 'image/png' });
    const f2 = new File(['defg'], 'two.png', { type: 'image/png' });
    const inputs = installMockFileInput([f1, f2]);

    const picked = await arMod.pickMedia({ kind: 'images', multiple: true, selectionLimit: 1, quality: 0.9 });
    assert.equal(picked.canceled, false);
    assert.equal(picked.assets.length, 1);
    assert.equal(picked.assets[0].name, 'one.png');
    assert.equal(picked.assets[0].mimeType, 'image/png');
    assert.equal(inputs[0].accept, 'image/*');
    assert.equal(inputs[0].removed, true);

    const captured = await arMod.captureMedia({ kind: 'photo', camera: 'front' });
    assert.equal(captured.canceled, false);
    assert.equal(captured.assets.length, 1);
    assert.equal(inputs[1].getAttribute('capture'), 'user');

    const docs = await arMod.pickDocument({ mimeTypes: ['application/pdf'], multiple: true });
    assert.equal(docs.canceled, false);
    assert.equal(docs.assets.length, 2);
    assert.equal(inputs[2].accept, 'application/pdf');

    installMockFileInput(null);
    const canceled = await arMod.pickDocument();
    assert.deepEqual(canceled, { canceled: true, assets: [] });
  });

  test('openBrowser and openAuthSession handle popup blocked, origin-verified postMessage, and dismissed popup', async () => {
    Object.defineProperty(globalThis, 'open', { value: () => null, configurable: true });
    assert.deepEqual(await arMod.openBrowser('https://bake-native.com'), { type: 'cancel' });
    assert.deepEqual(await arMod.openAuthSession('https://auth.example/login', 'https://app.example/cb'), {
      type: 'cancel',
    });

    const msgListeners = new Set<(ev: any) => void>();
    globalThis.addEventListener = ((type: string, fn: any) => {
      if (type === 'message') msgListeners.add(fn);
    }) as any;
    globalThis.removeEventListener = ((type: string, fn: any) => {
      if (type === 'message') msgListeners.delete(fn);
    }) as any;
    Object.defineProperty(globalThis, 'location', { value: { origin: 'https://app.example' }, configurable: true });

    let popupClosed = false;
    const popup = {
      get closed() {
        return popupClosed;
      },
      close() {
        popupClosed = true;
      },
      location: { href: 'https://auth.example/login' },
    };
    Object.defineProperty(globalThis, 'open', { value: () => popup, configurable: true });

    assert.deepEqual(await arMod.openBrowser('https://bake-native.com'), { type: 'opened' });

    const authPromise = arMod.openAuthSession('https://auth.example/login', 'https://app.example/cb');
    // webSpec invokes async implementations on a microtask tick before listeners are attached.
    await Promise.resolve();
    await Promise.resolve();
    // Untrusted origin message must be ignored!
    for (const fn of msgListeners) {
      fn({ origin: 'https://evil.example', data: { url: 'https://app.example/cb?code=evil' } });
    }
    // Trusted origin message settles with success!
    for (const fn of msgListeners) {
      fn({ origin: 'https://app.example', data: { url: 'https://app.example/cb?code=trusted' } });
    }
    const authRes = await authPromise;
    assert.deepEqual(authRes, { type: 'success', url: 'https://app.example/cb?code=trusted' });
    assert.equal(popupClosed, true);
    assert.equal(msgListeners.size, 0);

    // Popup closed by user before redirect settles with dismissed.
    popupClosed = false;
    const dismissedPromise = arMod.openAuthSession('https://auth.example/login', 'https://app.example/cb');
    await Promise.resolve();
    await Promise.resolve();
    popupClosed = true;
    const dismissedRes = await dismissedPromise;
    assert.deepEqual(dismissedRes, { type: 'dismissed' });
  });
});
