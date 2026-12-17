import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { GPUI_BUILTIN_METHODS, GPUI_BUILTIN_MODULES } from '../desktop-host-plan.ts';
import { computeDesktopHostKey, readDesktopDevManifest, selectDesktopReferencedModules } from './desktop-runner.ts';

describe('readDesktopDevManifest', () => {
  test('reads manifest.json via injected reader and falls back to empty object on missing or invalid JSON', () => {
    const dir = '/virtual/build/1';
    const manifestPath = join(dir, 'manifest.json');
    const files = new Map<string, string>();
    const readFile = (p: string) => {
      const content = files.get(p);
      if (content === undefined) throw new Error(`ENOENT: ${p}`);
      return content;
    };

    assert.deepEqual(readDesktopDevManifest(dir, readFile), {});

    files.set(manifestPath, '{not-json');
    assert.deepEqual(readDesktopDevManifest(dir, readFile), {});

    files.set(manifestPath, JSON.stringify({ requires: { nativeModules: ['CustomAudio'] } }));
    assert.deepEqual(readDesktopDevManifest(dir, readFile), { requires: { nativeModules: ['CustomAudio'] } });
  });
});

describe('selectDesktopReferencedModules', () => {
  test('filters out pure GPUI builtins while preserving custom modules and extended builtins', () => {
    const [builtinWithMethods, builtinMethods] = Object.entries(GPUI_BUILTIN_METHODS)[0];
    const existingMethod = [...builtinMethods][0];
    const pureBuiltin = [...GPUI_BUILTIN_MODULES].find((m) => m !== builtinWithMethods) ?? builtinWithMethods;

    const selected = selectDesktopReferencedModules({
      requires: {
        nativeModules: [pureBuiltin, 'CustomAudio'],
        optionalNativeModules: ['CustomAudio', 'OptionalSensors'],
        native: {
          [`${builtinWithMethods}.${existingMethod}`]: 'call',
          [`${builtinWithMethods}.__customExtendedMethod`]: 'call',
          invalidKeyWithoutDot: 'call',
        },
      },
    });

    assert.deepEqual(selected, ['CustomAudio', 'OptionalSensors', builtinWithMethods]);
  });

  test('excludes builtin module when only builtin methods are referenced', () => {
    const [builtinWithMethods, builtinMethods] = Object.entries(GPUI_BUILTIN_METHODS)[0];
    const existingMethod = [...builtinMethods][0];
    const selected = selectDesktopReferencedModules({
      requires: {
        nativeModules: [builtinWithMethods],
        native: {
          [`${builtinWithMethods}.${existingMethod}`]: 'call',
        },
      },
    });
    assert.deepEqual(selected, []);
  });
});

describe('computeDesktopHostKey', () => {
  test('produces deterministic keys that distinguish plugin modules, fingerprint, and Intl plans', () => {
    const a = computeDesktopHostKey({ pluginModules: ['Audio'], pluginFp: 'fp1', intl: null });
    const b = computeDesktopHostKey({ pluginModules: ['Audio'], pluginFp: 'fp1', intl: null });
    const c = computeDesktopHostKey({ pluginModules: ['Audio'], pluginFp: 'fp2', intl: null });
    const d = computeDesktopHostKey({ pluginModules: ['Audio'], pluginFp: 'fp1', intl: { locales: ['en'] } });
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.notEqual(a, d);
  });
});
