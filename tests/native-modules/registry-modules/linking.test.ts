import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { parseModuleSpec, webSpec as generateWebSpec } from '../../../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specPath = resolve(repo, 'registry/modules/linking/Linking.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Linking.native.ts');
const specGlueBody = generateWebSpec(spec).replace(/^import .*$/m, '');

const saved = new Map<string, PropertyDescriptor | undefined>();

function setGlobal(key: string, value: unknown): void {
  if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

function restoreGlobals(): void {
  for (const [key, desc] of saved.entries()) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  saved.clear();
}

async function loadLinking() {
  vi.resetModules();
  const core = await import('@bake-native/core');
  new Function('webSpec', specGlueBody)(core.webSpec);
  await import('../../../registry/modules/linking/Linking.web.ts');
  const mod = await import('../../../registry/modules/linking/Linking.native.ts');
  return { Linking: mod.Linking, core };
}

describe('Linking web module', () => {
  beforeEach(() => {
    restoreGlobals();
  });

  afterEach(() => {
    restoreGlobals();
  });

  test('opens http(s) URLs in a new tab and neutralizes opener, navigates non-http(s) via location', async () => {
    const loc = { href: 'https://bake-native.com/start?ref=1' };
    const openedHandle: { opener: unknown } = { opener: globalThis };
    const openSpy = vi.fn(() => openedHandle);
    setGlobal('location', loc);
    setGlobal('open', openSpy);

    const { Linking } = await loadLinking();

    // Initial URL snapshot
    await expect(Linking.getInitialURL()).resolves.toBe('https://bake-native.com/start?ref=1');
    expect(Linking.getInitialURLSync()).toBe('https://bake-native.com/start?ref=1');

    // http(s) via window.open
    await expect(Linking.canOpenURL('https://bake-native.com/docs')).resolves.toBe(true);
    await Linking.openURL('https://bake-native.com/docs');
    expect(openSpy).toHaveBeenCalledWith('https://bake-native.com/docs', '_blank');
    expect(openedHandle.opener).toBeNull();

    // mailto / custom schemes via location.href
    await expect(Linking.canOpenURL('mailto:hi@example.com')).resolves.toBe(true);
    await Linking.openURL('mailto:hi@example.com');
    expect(loc.href).toBe('mailto:hi@example.com');

    // Popup blocked -> E_PERMISSION
    openSpy.mockReturnValueOnce(null as unknown as { opener: unknown });
    await expect(Linking.openURL('https://bake-native.com/blocked')).rejects.toMatchObject({ code: 'E_PERMISSION' });

    // Settings pages are unavailable on web
    await expect(Linking.openSettings()).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
    await expect(Linking.openNotificationSettings()).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
  });

  test('refuses blocked schemes and relative/invalid URLs with E_ARGUMENT', async () => {
    const loc = { href: 'https://bake-native.com/' };
    const openSpy = vi.fn(() => ({ opener: null }));
    setGlobal('location', loc);
    setGlobal('open', openSpy);

    const { Linking } = await loadLinking();

    const badURLs = [
      'javascript:alert(1)',
      'JavaScript:void(0)',
      'data:text/html,<script>alert(1)</script>',
      'DATA:text/plain,hello',
      'blob:https://example.com/1',
      'about:blank',
      'file:///a.txt',
      'FILE:///a.txt',
      'ABOUT:srcdoc',
      '/relative/path',
      'example.com',
      '',
    ];

    for (const bad of badURLs) {
      await expect(Linking.openURL(bad), bad).rejects.toMatchObject({ code: 'E_ARGUMENT' });
      await expect(Linking.canOpenURL(bad), bad).resolves.toBe(false);
    }
    expect(openSpy).not.toHaveBeenCalled();
    expect(loc.href).toBe('https://bake-native.com/');
  });

  test('missing browser APIs (window.open / location) fail closed with E_UNAVAILABLE', async () => {
    setGlobal('open', undefined);
    setGlobal('location', undefined);

    const { Linking } = await loadLinking();

    await expect(Linking.getInitialURL()).resolves.toBeNull();
    expect(Linking.getInitialURLSync()).toBeNull();

    await expect(Linking.canOpenURL('https://bake-native.com')).resolves.toBe(false);
    await expect(Linking.canOpenURL('mailto:hi@example.com')).resolves.toBe(false);

    await expect(Linking.openURL('https://bake-native.com')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
    await expect(Linking.openURL('mailto:hi@example.com')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });

    // Only location present (no window.open): mailto can open, https cannot.
    setGlobal('location', { href: '' });
    await expect(Linking.canOpenURL('https://bake-native.com')).resolves.toBe(false);
    await expect(Linking.canOpenURL('mailto:hi@example.com')).resolves.toBe(true);
    await expect(Linking.openURL('https://bake-native.com')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });

    // Only window.open present (no location): https can open, mailto cannot.
    setGlobal('location', undefined);
    setGlobal('open', () => ({ opener: null }));
    await expect(Linking.canOpenURL('https://bake-native.com')).resolves.toBe(true);
    await expect(Linking.canOpenURL('mailto:hi@example.com')).resolves.toBe(false);
    await expect(Linking.openURL('mailto:hi@example.com')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });

    // Location setter throwing -> E_FAILED
    setGlobal('location', {
      get href() {
        return 'https://bake-native.com';
      },
      set href(_v: string) {
        throw new Error('navigation blocked');
      },
    });
    await expect(Linking.openURL('mailto:hi@example.com')).rejects.toMatchObject({ code: 'E_FAILED' });
  });

  test('invalid arguments are rejected with E_ARGUMENT through generated webSpec', async () => {
    setGlobal('location', { href: 'https://bake-native.com/' });
    setGlobal('open', () => ({ opener: null }));
    const { Linking } = await loadLinking();
    const raw = Linking as unknown as Record<string, (...args: unknown[]) => unknown>;

    const badAsyncCalls: Array<[string, unknown[]]> = [
      ['openURL', []],
      ['openURL', [123]],
      ['openURL', [null]],
      ['openURL', ['https://bake-native.com', 'extra']],
      ['canOpenURL', []],
      ['canOpenURL', [false]],
      ['canOpenURL', ['https://bake-native.com', 'extra']],
      ['getInitialURL', ['extra']],
      ['openSettings', [1]],
      ['openNotificationSettings', ['extra']],
    ];
    for (const [method, args] of badAsyncCalls) {
      const result = raw[method](...args);
      expect(result).toBeInstanceOf(Promise);
      await expect(result, `${method}(${JSON.stringify(args)})`).rejects.toMatchObject({ code: 'E_ARGUMENT' });
    }
    expect(() => raw.getInitialURLSync('extra')).toThrowError(expect.objectContaining({ code: 'E_ARGUMENT' }));
  });

  test('hasNative and proxy fail closed for unknown and Object.prototype members', async () => {
    setGlobal('location', { href: 'https://bake-native.com/' });
    setGlobal('open', () => ({ opener: null }));
    const { Linking, core } = await loadLinking();

    expect(core.hasNative('Linking')).toBe(true);
    for (const member of spec.members) {
      expect(core.hasNative(`Linking.${member.name}`)).toBe(true);
    }
    for (const bad of ['noSuchMember', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
      expect(core.hasNative(`Linking.${bad}`)).toBe(false);
    }
    expect(() => (Linking as unknown as Record<string, unknown>).noSuchMember).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
  });
});
