import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { hasNative, NativeModuleRegistry, webSpec as registerWebSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = join(repo, 'registry/modules/clipboard/Clipboard.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Clipboard.native.ts');

// Register generated webSpec glue for Clipboard so argument validation runs identically to web builds.
const glueBody = webSpec(spec).replace(/^import .*$/m, '');
new Function('webSpec', glueBody)(registerWebSpec);

describe('Clipboard web module + generated webSpec + hasNative()', () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  function setNavigator(value: unknown) {
    Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
  }

  function setDocument(value: unknown) {
    Object.defineProperty(globalThis, 'document', { value, configurable: true, writable: true });
  }

  beforeEach(() => {
    setNavigator(undefined);
    setDocument(undefined);
  });

  afterEach(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as Record<string, unknown>).navigator;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as Record<string, unknown>).document;
  });

  test('hasNative() is false before web module registration and true after', async () => {
    expect(hasNative('Clipboard')).toBe(false);
    expect(hasNative('Clipboard.writeText')).toBe(false);
    expect(hasNative('Clipboard.readText')).toBe(false);

    await import('../../../registry/modules/clipboard/Clipboard.web.ts');

    expect(hasNative('Clipboard')).toBe(true);
    expect(hasNative('Clipboard.writeText')).toBe(true);
    expect(hasNative('Clipboard.readText')).toBe(true);
    expect(hasNative('Clipboard.nonexistent')).toBe(false);
  });

  test('round-trips writeText and readText through navigator.clipboard', async () => {
    await import('../../../registry/modules/clipboard/Clipboard.web.ts');
    const Clipboard = NativeModuleRegistry.getEnforcing<{
      writeText(text: string): Promise<void>;
      readText(): Promise<string | null>;
    }>('Clipboard');

    let stored = '';
    setNavigator({
      clipboard: {
        writeText: async (text: string) => {
          stored = text;
        },
        readText: async () => stored,
      },
    });

    await Clipboard.writeText('hello 🐙');
    expect(await Clipboard.readText()).toBe('hello 🐙');
    await Clipboard.writeText('');
    expect(await Clipboard.readText()).toBe('');
  });

  test('falls back to document.execCommand("copy") when navigator.clipboard is unavailable or throws', async () => {
    await import('../../../registry/modules/clipboard/Clipboard.web.ts');
    const Clipboard = NativeModuleRegistry.getEnforcing<{
      writeText(text: string): Promise<void>;
    }>('Clipboard');

    let copiedValue = '';
    let restoredFocus = false;
    let removed = false;
    const area = {
      value: '',
      style: { cssText: '' },
      setAttribute: () => {},
      select: () => {
        copiedValue = area.value;
      },
      remove: () => {
        removed = true;
      },
    };
    setDocument({
      activeElement: { focus: () => (restoredFocus = true) },
      body: { appendChild: () => {} },
      createElement: () => area,
      execCommand: (cmd: string) => cmd === 'copy',
    });

    await Clipboard.writeText('fallback text');
    expect(copiedValue).toBe('fallback text');
    expect(removed).toBe(true);
    expect(restoredFocus).toBe(true);
  });

  test('missing browser APIs reject with E_FAILED and denied permissions reject with E_PERMISSION', async () => {
    await import('../../../registry/modules/clipboard/Clipboard.web.ts');
    const Clipboard = NativeModuleRegistry.getEnforcing<{
      writeText(text: string): Promise<void>;
      readText(): Promise<string | null>;
    }>('Clipboard');

    await assert.rejects(Clipboard.writeText('x'), { code: 'E_FAILED' });
    await assert.rejects(Clipboard.readText(), { code: 'E_FAILED' });

    setNavigator({
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
        readText: async () => {
          throw new Error('NotAllowedError');
        },
      },
    });
    await assert.rejects(Clipboard.writeText('x'), { code: 'E_PERMISSION' });
    await assert.rejects(Clipboard.readText(), { code: 'E_PERMISSION' });
  });

  test('generated webSpec rejects invalid arguments with E_ARGUMENT before impl runs', async () => {
    await import('../../../registry/modules/clipboard/Clipboard.web.ts');
    const Clipboard = NativeModuleRegistry.getEnforcing<Record<string, (...args: unknown[]) => Promise<unknown>>>('Clipboard');

    let called = false;
    setNavigator({
      clipboard: {
        writeText: async () => {
          called = true;
        },
        readText: async () => {
          called = true;
          return '';
        },
      },
    });

    await assert.rejects(Clipboard.writeText(), { code: 'E_ARGUMENT' });
    await assert.rejects(Clipboard.writeText(42), { code: 'E_ARGUMENT' });
    await assert.rejects(Clipboard.writeText('a', 'b'), { code: 'E_ARGUMENT' });
    await assert.rejects(Clipboard.readText(true), { code: 'E_ARGUMENT' });
    expect(called).toBe(false);
  });
});
