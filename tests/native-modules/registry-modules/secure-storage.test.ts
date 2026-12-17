import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { parseModuleSpec, webSpec as generateWebSpec } from '../../../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specPath = resolve(repo, 'registry/modules/secure-storage/SecureStorage.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'SecureStorage.native.ts');
const specGlueBody = generateWebSpec(spec).replace(/^import .*$/m, '');

async function loadSecureStorage() {
  vi.resetModules();
  const core = await import('@bake-native/core');
  new Function('webSpec', specGlueBody)(core.webSpec);
  await import('../../../registry/modules/secure-storage/SecureStorage.web.ts');
  const mod = await import('../../../registry/modules/secure-storage/SecureStorage.native.ts');
  return { SecureStorage: mod.SecureStorage, core };
}

describe('SecureStorage web module', () => {
  test('every member fails closed with E_UNAVAILABLE on the web', async () => {
    const { SecureStorage } = await loadSecureStorage();

    await expect(SecureStorage.getItem('token')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
    await expect(SecureStorage.getItem('token', { service: 'auth', format: 'expo-secure-store' })).rejects.toMatchObject({
      code: 'E_UNAVAILABLE',
    });
    expect(() => SecureStorage.getItemSync('token')).toThrowError(
      expect.objectContaining({ code: 'E_UNAVAILABLE' }),
    );
    await expect(
      SecureStorage.setItem('token', 'secret', { accessible: 'afterFirstUnlock', accessGroup: 'group.app' }),
    ).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
    await expect(SecureStorage.deleteItem('token')).rejects.toMatchObject({ code: 'E_UNAVAILABLE' });
  });

  test('invalid arguments are rejected with E_ARGUMENT before hitting the implementation', async () => {
    const { SecureStorage } = await loadSecureStorage();
    const raw = SecureStorage as unknown as Record<string, (...args: unknown[]) => unknown>;

    // Sync member rejects bad arguments synchronously.
    expect(() => raw.getItemSync()).toThrowError(expect.objectContaining({ code: 'E_ARGUMENT' }));
    expect(() => raw.getItemSync(123)).toThrowError(expect.objectContaining({ code: 'E_ARGUMENT' }));
    expect(() => raw.getItemSync('k', { format: 'invalid' })).toThrowError(
      expect.objectContaining({ code: 'E_ARGUMENT' }),
    );
    expect(() => raw.getItemSync('k', { accessible: 'bogus' })).toThrowError(
      expect.objectContaining({ code: 'E_ARGUMENT' }),
    );
    expect(() => raw.getItemSync('k', {}, 'extra')).toThrowError(expect.objectContaining({ code: 'E_ARGUMENT' }));

    // Async members reject with E_ARGUMENT as a rejected Promise.
    const badAsyncCalls: Array<[string, unknown[]]> = [
      ['getItem', []],
      ['getItem', [null]],
      ['getItem', ['k', 'not-an-object']],
      ['getItem', ['k', { format: 'unknown' }]],
      ['getItem', ['k', { service: 42 }]],
      ['getItem', ['k', {}, 'extra']],
      ['setItem', ['k']],
      ['setItem', [123, 'v']],
      ['setItem', ['k', 456]],
      ['setItem', ['k', 'v', { accessible: 'never' }]],
      ['setItem', ['k', 'v', { accessGroup: 1 }]],
      ['deleteItem', []],
      ['deleteItem', [false]],
      ['deleteItem', ['k', { format: 'bad' }]],
    ];

    for (const [method, args] of badAsyncCalls) {
      const result = raw[method](...args);
      expect(result).toBeInstanceOf(Promise);
      await expect(result, `${method}(${JSON.stringify(args)})`).rejects.toMatchObject({ code: 'E_ARGUMENT' });
    }
  });

  test('hasNative and proxy fail closed for unknown and Object.prototype members', async () => {
    const { SecureStorage, core } = await loadSecureStorage();

    expect(core.hasNative('SecureStorage')).toBe(true);
    for (const member of spec.members) {
      expect(core.hasNative(`SecureStorage.${member.name}`)).toBe(true);
    }
    for (const bad of ['noSuchMember', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
      expect(core.hasNative(`SecureStorage.${bad}`)).toBe(false);
    }
    expect(() => (SecureStorage as unknown as Record<string, unknown>).noSuchMember).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
  });
});
