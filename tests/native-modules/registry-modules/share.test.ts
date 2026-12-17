import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { hasNative, NativeModuleRegistry, webSpec as registerWebSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = join(repo, 'registry/modules/share/Share.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Share.native.ts');

const glueBody = webSpec(spec).replace(/^import .*$/m, '');
new Function('webSpec', glueBody)(registerWebSpec);

describe('Share web module + generated webSpec + hasNative()', () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  function setNavigator(value: unknown) {
    Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
  }

  beforeEach(() => {
    setNavigator(undefined);
  });

  afterEach(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as Record<string, unknown>).navigator;
  });

  test('hasNative() is false before registration and true after', async () => {
    expect(hasNative('Share')).toBe(false);
    expect(hasNative('Share.share')).toBe(false);

    await import('../../../registry/modules/share/Share.web.ts');

    expect(hasNative('Share')).toBe(true);
    expect(hasNative('Share.share')).toBe(true);
    expect(hasNative('Share.missing')).toBe(false);
  });

  test('shares via navigator.share and normalizes URLs', async () => {
    await import('../../../registry/modules/share/Share.web.ts');
    const Share = NativeModuleRegistry.getEnforcing<{
      share(data: { title?: string; text?: string; url?: string }): Promise<{ action: string }>;
    }>('Share');

    const calls: unknown[] = [];
    setNavigator({
      canShare: () => true,
      share: async (d: unknown) => {
        calls.push(d);
      },
    });

    const outcome = await Share.share({ title: 'BakeNative', text: 'Look', url: 'https://example.com/a b' });
    expect(outcome).toEqual({ action: 'shared' });
    expect(calls).toEqual([{ title: 'BakeNative', text: 'Look', url: 'https://example.com/a%20b' }]);
  });

  test('returns dismissed on AbortError and E_FAILED on other navigator.share errors', async () => {
    await import('../../../registry/modules/share/Share.web.ts');
    const Share = NativeModuleRegistry.getEnforcing<{
      share(data: { text?: string }): Promise<{ action: string }>;
    }>('Share');

    setNavigator({
      share: async () => {
        const err = new Error('cancelled');
        err.name = 'AbortError';
        throw err;
      },
    });
    expect(await Share.share({ text: 'x' })).toEqual({ action: 'dismissed' });

    setNavigator({
      share: async () => {
        throw new Error('NotAllowedError');
      },
    });
    await assert.rejects(Share.share({ text: 'x' }), { code: 'E_FAILED' });
  });

  test('falls back to clipboard with action "copied" when navigator.share is absent or canShare is false, and rejects E_UNAVAILABLE if clipboard fails', async () => {
    await import('../../../registry/modules/share/Share.web.ts');
    const Share = NativeModuleRegistry.getEnforcing<{
      share(data: { title?: string; text?: string; url?: string }): Promise<{ action: string }>;
    }>('Share');

    let copied = '';
    setNavigator({
      canShare: () => false,
      share: async () => {
        throw new Error('should not be called');
      },
      clipboard: {
        writeText: async (text: string) => {
          copied = text;
        },
      },
    });

    expect(await Share.share({ title: 'T', text: 'Read this', url: 'https://example.com/post' })).toEqual({
      action: 'copied',
    });
    expect(copied).toBe('Read this\nhttps://example.com/post');

    setNavigator(undefined);
    await assert.rejects(Share.share({ text: 'no clipboard' }), { code: 'E_UNAVAILABLE' });
  });

  test('rejects empty payloads, non-absolute URLs, and invalid spec types with E_ARGUMENT', async () => {
    await import('../../../registry/modules/share/Share.web.ts');
    const Share = NativeModuleRegistry.getEnforcing<Record<string, (...args: unknown[]) => Promise<unknown>>>('Share');

    let called = false;
    setNavigator({
      share: async () => {
        called = true;
      },
    });

    await assert.rejects(Share.share({}), { code: 'E_ARGUMENT' });
    await assert.rejects(Share.share({ title: 'only a title' }), { code: 'E_ARGUMENT' });
    await assert.rejects(Share.share({ url: '/relative/path' }), { code: 'E_ARGUMENT' });
    await assert.rejects(Share.share({ text: 'hi', url: 'not a url' }), { code: 'E_ARGUMENT' });

    // Spec-enforced argument type checks
    await assert.rejects(Share.share(), { code: 'E_ARGUMENT' });
    await assert.rejects(Share.share('plain'), { code: 'E_ARGUMENT' });
    await assert.rejects(Share.share({ text: 'x', url: 5 }), { code: 'E_ARGUMENT' });
    expect(called).toBe(false);
  });
});
