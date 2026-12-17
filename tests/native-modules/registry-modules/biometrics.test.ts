// Web, webSpec glue, and hasNative() fail-closed tests for registry/modules/biometrics.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(repo, 'registry/modules/biometrics');
const specFile = 'Biometrics.native.ts';

const raw: Record<string, any> = vi.hoisted(() => ({}));
vi.mock('@bake-native/core', async (original) => {
  const core: any = await original();
  return {
    ...core,
    registerWebModule(name: string, impl: unknown) {
      raw[name] = impl;
      core.registerWebModule(name, impl);
    },
  };
});

let biometrics: any;

async function rejected(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await fn();
  } catch (e: any) {
    return { code: e?.code, message: e?.message };
  }
  assert.fail('expected rejection');
}

beforeAll(async () => {
  assert.equal(hasNative('Biometrics'), false);
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/biometrics/Biometrics.web.ts');
  biometrics = NativeModuleRegistry.getEnforcing('Biometrics');
});

describe('Biometrics on web', () => {
  test('hasNative reports module and members after registration', () => {
    assert.equal(hasNative('Biometrics'), true);
    assert.equal(hasNative('Biometrics.isAvailable'), true);
    assert.equal(hasNative('Biometrics.isEnrolled'), true);
    assert.equal(hasNative('Biometrics.supportedTypes'), true);
    assert.equal(hasNative('Biometrics.authenticate'), true);
    assert.equal(hasNative('Biometrics.missing'), false);
  });

  test('availability checks fail closed honestly and authenticate reports unavailable', async () => {
    assert.equal(await biometrics.isAvailable(), false);
    assert.equal(await biometrics.isEnrolled(), false);
    assert.deepEqual(await biometrics.supportedTypes(), []);

    const res = await biometrics.authenticate({
      promptMessage: 'Unlock vault',
      cancelLabel: 'Cancel',
      disableDeviceFallback: true,
    });
    assert.equal(res.success, false);
    assert.equal(res.code, 'unavailable');
    assert.equal(typeof res.error, 'string');
    assert.ok(res.error.length > 0);
  });

  test('webSpec and raw implementation reject invalid arguments with E_ARGUMENT', async () => {
    assert.equal((await rejected(() => biometrics.authenticate({ promptMessage: '' }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => biometrics.authenticate({ promptMessage: '  \t\n ' }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => biometrics.authenticate())).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => biometrics.authenticate({ promptMessage: 123 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => biometrics.isAvailable('extra'))).code, 'E_ARGUMENT');

    assert.equal((await rejected(() => raw.Biometrics.authenticate(null))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Biometrics.authenticate({ promptMessage: 42 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Biometrics.authenticate({ promptMessage: '   ' }))).code, 'E_ARGUMENT');
  });
});
