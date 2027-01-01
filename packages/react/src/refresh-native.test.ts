import assert from 'node:assert/strict';
import { onTestFinished, test, vi } from 'vitest';
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
import { registerExportsForReactRefresh } from './refresh-native.js';

test('Fast Refresh can inspect an exported native handle without reading it during the first render', () => {
  const reads: string[] = [];
  vi.stubGlobal('__bakeBaking', true);
  vi.stubGlobal('__bakeBake', { recordRead: (key: string) => reads.push(key) });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const Linking = NativeModuleRegistry.getEnforcing<NativeModule & { openURL(url: string): void }>('Linking');
  registerExportsForReactRefresh('native/linking/Linking.native.ts', { Linking });
  assert.deepEqual(reads, []);
  Linking.openURL('https://example.com');
  assert.deepEqual(reads, ['native.Linking.openURL']);
});
