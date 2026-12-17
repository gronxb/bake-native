import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { parseModuleSpec, webSpec as generateWebSpec } from '../../../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specPath = resolve(repo, 'registry/modules/store-review/StoreReview.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'StoreReview.native.ts');
const specGlueBody = generateWebSpec(spec).replace(/^import .*$/m, '');

async function loadStoreReview() {
  vi.resetModules();
  const core = await import('@bake-native/core');
  new Function('webSpec', specGlueBody)(core.webSpec);
  await import('../../../registry/modules/store-review/StoreReview.web.ts');
  const mod = await import('../../../registry/modules/store-review/StoreReview.native.ts');
  return { StoreReview: mod.StoreReview, core };
}

describe('StoreReview web module', () => {
  test('isAvailable resolves false and requestReview rejects with E_UNAVAILABLE', async () => {
    const { StoreReview } = await loadStoreReview();

    await expect(StoreReview.isAvailable()).resolves.toBe(false);
    await expect(StoreReview.requestReview()).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
  });

  test('unexpected arguments are rejected with E_ARGUMENT through generated webSpec', async () => {
    const { StoreReview } = await loadStoreReview();
    const raw = StoreReview as unknown as Record<string, (...args: unknown[]) => unknown>;

    const r1 = raw.isAvailable('extra');
    expect(r1).toBeInstanceOf(Promise);
    await expect(r1).rejects.toMatchObject({ code: 'E_ARGUMENT' });

    const r2 = raw.requestReview(123);
    expect(r2).toBeInstanceOf(Promise);
    await expect(r2).rejects.toMatchObject({ code: 'E_ARGUMENT' });
  });

  test('hasNative and proxy fail closed for unknown and Object.prototype members', async () => {
    const { StoreReview, core } = await loadStoreReview();

    expect(core.hasNative('StoreReview')).toBe(true);
    for (const member of spec.members) {
      expect(core.hasNative(`StoreReview.${member.name}`)).toBe(true);
    }
    for (const bad of ['noSuchMember', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
      expect(core.hasNative(`StoreReview.${bad}`)).toBe(false);
    }
    expect(() => (StoreReview as unknown as Record<string, unknown>).noSuchMember).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
  });
});
