import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { hasNative, NativeModuleRegistry, webSpec as registerWebSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = join(repo, 'registry/modules/haptics/Haptics.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Haptics.native.ts');

const glueBody = webSpec(spec).replace(/^import .*$/m, '');
new Function('webSpec', glueBody)(registerWebSpec);

describe('Haptics web module + generated webSpec + fail-closed / noop contract', () => {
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

  test('haptics intentionally has no Windows .rs implementation and fails closed via hasNative() before registration', async () => {
    expect(existsSync(join(repo, 'registry/modules/haptics/haptics.rs'))).toBe(false);

    // Before Haptics.web.ts registers, hasNative() is false (fail-closed feature detection)
    // while getEnforcing(..., { unsupported: 'noop' }) returns safe no-op functions (as on Windows).
    expect(hasNative('Haptics')).toBe(false);
    expect(hasNative('Haptics.impact')).toBe(false);
    expect(NativeModuleRegistry.get('Haptics')).toBeNull();

    const { Haptics } = await import('../../../registry/modules/haptics/Haptics.native.ts');
    expect(() => Haptics.impact('light')).not.toThrow();
    expect(() => Haptics.notification('success')).not.toThrow();
    expect(() => Haptics.selection()).not.toThrow();

    // Without unsupported: 'noop', requesting an unregistered module fails closed immediately with E_UNAVAILABLE.
    assert.throws(() => NativeModuleRegistry.getEnforcing('Haptics'), { code: 'E_UNAVAILABLE' });

    await import('../../../registry/modules/haptics/Haptics.web.ts');
    expect(hasNative('Haptics')).toBe(true);
    expect(hasNative('Haptics.impact')).toBe(true);
    expect(hasNative('Haptics.notification')).toBe(true);
    expect(hasNative('Haptics.selection')).toBe(true);
    expect(hasNative('Haptics.other')).toBe(false);
  });

  test('dispatches expected vibration patterns to navigator.vibrate', async () => {
    await import('../../../registry/modules/haptics/Haptics.web.ts');
    const Haptics = NativeModuleRegistry.getEnforcing<{
      impact(style?: string): void;
      notification(type?: string): void;
      selection(): void;
    }>('Haptics');

    const patterns: (number | number[])[] = [];
    setNavigator({
      vibrate: (p: number | number[]) => {
        patterns.push(p);
        return true;
      },
    });

    Haptics.impact();
    Haptics.impact('light');
    Haptics.impact('medium');
    Haptics.impact('heavy');
    Haptics.impact('soft');
    Haptics.impact('rigid');
    Haptics.notification();
    Haptics.notification('success');
    Haptics.notification('warning');
    Haptics.notification('error');
    Haptics.selection();

    expect(patterns).toEqual([
      20,
      10,
      20,
      35,
      15,
      25,
      [20, 60, 20],
      [20, 60, 20],
      [30, 80, 30],
      [40, 60, 40, 60, 40],
      5,
    ]);
  });

  test('is a safe no-op when navigator.vibrate is absent or throws', async () => {
    await import('../../../registry/modules/haptics/Haptics.web.ts');
    const Haptics = NativeModuleRegistry.getEnforcing<{
      impact(style?: string): void;
      notification(type?: string): void;
      selection(): void;
    }>('Haptics');

    expect(() => Haptics.impact('heavy')).not.toThrow();
    expect(() => Haptics.notification('error')).not.toThrow();
    expect(() => Haptics.selection()).not.toThrow();

    setNavigator({
      vibrate: () => {
        throw new Error('blocked');
      },
    });
    expect(() => Haptics.impact('light')).not.toThrow();
    expect(() => Haptics.notification('warning')).not.toThrow();
    expect(() => Haptics.selection()).not.toThrow();
  });

  test('generated webSpec rejects invalid enum values and extra arguments synchronously with E_ARGUMENT', async () => {
    await import('../../../registry/modules/haptics/Haptics.web.ts');
    const Haptics = NativeModuleRegistry.getEnforcing<Record<string, (...args: unknown[]) => unknown>>('Haptics');

    let vibrated = false;
    setNavigator({
      vibrate: () => {
        vibrated = true;
      },
    });

    assert.throws(() => Haptics.impact('extreme'), { code: 'E_ARGUMENT' });
    assert.throws(() => Haptics.impact(123), { code: 'E_ARGUMENT' });
    assert.throws(() => Haptics.impact('light', 'extra'), { code: 'E_ARGUMENT' });
    assert.throws(() => Haptics.notification('info'), { code: 'E_ARGUMENT' });
    assert.throws(() => Haptics.notification(false), { code: 'E_ARGUMENT' });
    assert.throws(() => Haptics.selection('unexpected'), { code: 'E_ARGUMENT' });
    expect(vibrated).toBe(false);
  });
});
