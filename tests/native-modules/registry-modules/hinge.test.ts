import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, vi } from 'vitest';
import type { ViewRef } from '@bake-native/core';
import { parseModuleSpec, webSpec } from '../../../packages/codegen/src/index.ts';
import { NativeModuleRegistry, hasNative } from '../../../packages/core/src/native.js';
import { webSpec as wrapWebSpec } from '../../../packages/core/src/native-args.js';
import type { Hinge, HingeState } from '../../../registry/modules/hinge/Hinge.native.ts';
import { bindMotion, observeHinge } from '../../../registry/modules/hinge/observer.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const specPath = join(repo, 'registry/modules/hinge/Hinge.native.ts');

function installGeneratedWebSpec(spec: ReturnType<typeof parseModuleSpec>) {
  const source = webSpec(spec);
  const body = source
    .replace(/^import\s+.*$/gm, '')
    .replace(/\bwebSpec\(/g, '__install(');
  const fn = new Function('__install', body);
  fn((name: string, members: Record<string, unknown>) => wrapWebSpec(name, members as any));
}

describe('hinge registry module: spec, web implementation, observer, and fail-closed contract', () => {
  test('Hinge.native.ts parses cleanly and declares expected members', () => {
    const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Hinge.native.ts');
    assert.equal(spec.name, 'Hinge');
    assert.deepEqual(
      spec.members.map((m) => [m.name, m.kind]),
      [
        ['isAvailable', 'function'],
        ['getState', 'function'],
        ['onChange', 'event'],
      ],
    );
  });

  test('hasNative() fails closed before web module registration', async () => {
    const fresh = await import(
      /* @vite-ignore */ new URL('../../../packages/core/src/native.js?hinge-fail-closed', import.meta.url).href
    );
    assert.equal(fresh.hasNative('Hinge'), false);
    assert.equal(fresh.hasNative('Hinge.isAvailable'), false);
    assert.equal(fresh.NativeModuleRegistry.get('Hinge'), null);
    assert.throws(() => fresh.NativeModuleRegistry.getEnforcing('Hinge'), { code: 'E_UNAVAILABLE' });
  });

  test('Hinge.web.ts registers safe unavailable defaults and webSpec enforces arguments', async () => {
    await import('../../../registry/modules/hinge/Hinge.web.ts');
    const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'Hinge.native.ts');
    installGeneratedWebSpec(spec);

    assert.equal(hasNative('Hinge'), true);
    assert.equal(hasNative('Hinge.isAvailable'), true);
    assert.equal(hasNative('Hinge.getState'), true);
    assert.equal(hasNative('Hinge.onChange'), true);
    assert.equal(hasNative('Hinge.unknownMember'), false);

    const hinge = NativeModuleRegistry.getEnforcing<Hinge>('Hinge');
    assert.equal(hinge.isAvailable(), false);
    assert.equal(hinge.getState(), null);

    const received: Array<HingeState | null> = [];
    const unsubscribe = hinge.onChange((state) => received.push(state));
    assert.equal(typeof unsubscribe, 'function');
    unsubscribe();
    unsubscribe(); // idempotent
    assert.deepEqual(received, []);

    // Fail-closed argument & member checks through generated webSpec.
    assert.throws(() => (hinge as any).isAvailable(true), { code: 'E_ARGUMENT' });
    assert.throws(() => (hinge as any).getState('extra'), { code: 'E_ARGUMENT' });
    assert.throws(() => (hinge as any).onChange('not-a-fn'), { code: 'E_ARGUMENT' });
    assert.throws(() => (hinge as any).unknownMember, { code: 'E_UNKNOWN_FUNCTION' });
  });

  test('observeHinge subscribes before sampling and unsubscribes on failed initial read', () => {
    const order: string[] = [];
    let listener: ((state: HingeState | null) => void) | undefined;
    const stop = vi.fn(() => {
      order.push('stop');
      listener = undefined;
    });
    const source: Hinge = {
      isAvailable: () => true,
      getState: () => {
        order.push('getState');
        return { angle: 120, status: 'partiallyOpen' };
      },
      onChange: (cb) => {
        order.push('onChange');
        listener = cb;
        return stop;
      },
    };

    const seen: Array<HingeState | null> = [];
    const unsub = observeHinge(source, (value) => seen.push(value));
    assert.deepEqual(order, ['onChange', 'getState']);
    assert.deepEqual(seen, [{ angle: 120, status: 'partiallyOpen' }]);

    listener?.({ angle: 180, status: 'fullyOpen' });
    assert.equal(seen.length, 2);
    unsub();
    assert.equal(stop.mock.calls.length, 1);

    // If getState throws, observeHinge must clean up the subscription and rethrow.
    const failingStop = vi.fn();
    const broken: Hinge = {
      isAvailable: () => true,
      getState: () => {
        throw new Error('sensor failed');
      },
      onChange: () => failingStop,
    };
    assert.throws(() => observeHinge(broken, () => {}), /sensor failed/);
    assert.equal(failingStop.mock.calls.length, 1);
  });

  test('bindMotion writes only when ref is mounted and stops after unsubscribe', () => {
    let emit: ((state: HingeState | null) => void) | undefined;
    const source: Hinge = {
      isAvailable: () => true,
      getState: () => ({ angle: 0, status: 'closed' }),
      onChange: (cb) => {
        emit = cb;
        return () => {
          emit = undefined;
        };
      },
    };

    const ref: { current: ViewRef | null } = { current: null };
    const writes: Array<[ViewRef, HingeState | null]> = [];
    const stop = bindMotion(source, ref, (view, state) => writes.push([view, state]));
    assert.equal(writes.length, 0);

    const viewA = { id: 'a' } as unknown as ViewRef;
    ref.current = viewA;
    emit?.({ angle: 90, status: 'partiallyOpen' });
    assert.deepEqual(writes, [[viewA, { angle: 90, status: 'partiallyOpen' }]]);

    ref.current = null;
    emit?.({ angle: 180, status: 'fullyOpen' });
    assert.equal(writes.length, 1);

    ref.current = viewA;
    stop();
    emit?.(null);
    assert.equal(writes.length, 1);
  });
});
