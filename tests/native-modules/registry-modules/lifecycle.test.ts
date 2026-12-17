// Web + spec contract tests for registry/modules/lifecycle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const dir = join(repo, 'registry/modules/lifecycle');
const specFile = 'Lifecycle.native.ts';

let lifecycleMod: any;
let origDocDesc: PropertyDescriptor | undefined;
let origWinDesc: PropertyDescriptor | undefined;

beforeAll(async () => {
  origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  origWinDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/lifecycle/Lifecycle.web.ts');
  lifecycleMod = NativeModuleRegistry.getEnforcing('Lifecycle');
});

afterEach(() => {
  if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
  else delete (globalThis as any).document;
  if (origWinDesc) Object.defineProperty(globalThis, 'window', origWinDesc);
  else delete (globalThis as any).window;
});

describe('Lifecycle registry module on web', () => {
  test('hasNative reports Lifecycle and declared members', () => {
    assert.equal(hasNative('Lifecycle'), true);
    assert.equal(hasNative('Lifecycle.getState'), true);
    assert.equal(hasNative('Lifecycle.onStateChange'), true);
    assert.equal(hasNative('Lifecycle.missing'), false);
  });

  test('getState falls back to active without document and reflects visibility/focus transitions', () => {
    delete (globalThis as any).document;
    assert.equal(lifecycleMod.getState(), 'active');

    let visibilityState: 'visible' | 'hidden' = 'visible';
    let focused = true;
    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<() => void>>();

    const add = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type)!.add(fn);
    };
    const remove = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
      map.get(type)?.delete(fn);
    };
    const fire = (map: Map<string, Set<() => void>>, type: string) => {
      for (const fn of [...(map.get(type) ?? [])]) fn();
    };

    Object.defineProperty(globalThis, 'document', {
      value: {
        get visibilityState() {
          return visibilityState;
        },
        hasFocus: () => focused,
        addEventListener: (t: string, fn: () => void) => add(docListeners, t, fn),
        removeEventListener: (t: string, fn: () => void) => remove(docListeners, t, fn),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: (t: string, fn: () => void) => add(winListeners, t, fn),
        removeEventListener: (t: string, fn: () => void) => remove(winListeners, t, fn),
      },
      configurable: true,
    });

    assert.equal(lifecycleMod.getState(), 'active');

    const seen: string[] = [];
    const off = lifecycleMod.onStateChange((s: string) => seen.push(s));

    focused = false;
    fire(winListeners, 'blur');
    fire(winListeners, 'blur'); // duplicate suppressed
    assert.equal(lifecycleMod.getState(), 'inactive');

    visibilityState = 'hidden';
    fire(docListeners, 'visibilitychange');
    assert.equal(lifecycleMod.getState(), 'background');

    visibilityState = 'visible';
    focused = true;
    fire(docListeners, 'visibilitychange');
    assert.equal(lifecycleMod.getState(), 'active');

    off();
    // Listeners removed and no further events emitted
    assert.equal(docListeners.get('visibilitychange')?.size ?? 0, 0);
    assert.equal(winListeners.get('focus')?.size ?? 0, 0);
    assert.equal(winListeners.get('blur')?.size ?? 0, 0);

    visibilityState = 'hidden';
    fire(docListeners, 'visibilitychange');
    assert.deepEqual(seen, ['inactive', 'background', 'active']);
  });

  test('fails closed with E_ARGUMENT on invalid arguments and non-function listener', () => {
    assert.throws(() => lifecycleMod.getState('extra'), { code: 'E_ARGUMENT' });
    assert.throws(() => lifecycleMod.onStateChange('not-a-function'), { code: 'E_ARGUMENT' });
  });
});
