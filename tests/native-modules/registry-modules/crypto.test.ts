// Web + spec contract tests for registry/modules/crypto.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const dir = join(repo, 'registry/modules/crypto');
const specFile = 'Crypto.native.ts';

let cryptoMod: any;
let originalCryptoDescriptor: PropertyDescriptor | undefined;

beforeAll(async () => {
  originalCryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/crypto/Crypto.web.ts');
  cryptoMod = NativeModuleRegistry.getEnforcing('Crypto');
});

afterEach(() => {
  if (originalCryptoDescriptor) {
    Object.defineProperty(globalThis, 'crypto', originalCryptoDescriptor);
  }
});

describe('Crypto registry module on web', () => {
  test('hasNative reports Crypto and all declared members', () => {
    assert.equal(hasNative('Crypto'), true);
    assert.equal(hasNative('Crypto.digestString'), true);
    assert.equal(hasNative('Crypto.hmac'), true);
    assert.equal(hasNative('Crypto.randomBytes'), true);
    assert.equal(hasNative('Crypto.nonExistent'), false);
  });

  test('digestString matches known RFC/NIST vectors in hex and base64 for all 5 algorithms', async () => {
    const vectors: [string, string, string | undefined, string][] = [
      ['SHA-256', '', undefined, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['SHA-256', '', 'base64', '47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='],
      ['SHA-256', 'abc', 'hex', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['SHA-256', 'abc', 'base64', 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='],
      ['SHA-384', 'abc', undefined, 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7'],
      ['SHA-384', 'abc', 'base64', 'ywB1P0WjXou1oD1pmsZQBycsMqsO3tFjGotgWkP/W+2AhgcroefMI1i67KE0yCWn'],
      ['SHA-512', 'abc', undefined, 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'],
      ['SHA-512', 'abc', 'base64', '3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=='],
      ['SHA-1', 'abc', undefined, 'a9993e364706816aba3e25717850c26c9cd0d89d'],
      ['SHA-1', 'abc', 'base64', 'qZk+NkcGgWq6PiVxeFDCbJzQ2J0='],
      ['MD5', '', undefined, 'd41d8cd98f00b204e9800998ecf8427e'],
      ['MD5', 'abc', undefined, '900150983cd24fb0d6963f7d28e17f72'],
      ['MD5', 'abc', 'base64', 'kAFQmDzST7DWlj99KOF/cg=='],
      // Multi-block pure-JS MD5 (> 64 bytes)
      ['MD5', 'a'.repeat(130), 'hex', 'e016e4ccc7fdaea56fc377600b58c4cb'],
    ];

    for (const [alg, data, enc, expected] of vectors) {
      const actual = enc ? await cryptoMod.digestString(alg, data, enc) : await cryptoMod.digestString(alg, data);
      assert.equal(actual, expected, `${alg} (${enc ?? 'default'})`);
    }
  });

  test('hmac matches known RFC vectors in hex and base64 for all 5 algorithms (including >64-byte MD5 key)', async () => {
    const msg = 'The quick brown fox jumps over the lazy dog';
    const vectors: [string, string, string, string | undefined, string][] = [
      ['SHA-256', 'key', msg, undefined, 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8'],
      ['SHA-256', 'key', msg, 'base64', '97yD9DBThCSxMpjmqm+xQ+9NWaFJRhdZl0edvC0aPNg='],
      ['SHA-384', 'key', msg, undefined, 'd7f4727e2c0b39ae0f1e40cc96f60242d5b7801841cea6fc592c5d3e1ae50700582a96cf35e1e554995fe4e03381c237'],
      ['SHA-384', 'key', msg, 'base64', '1/RyfiwLOa4PHkDMlvYCQtW3gBhBzqb8WSxdPhrlBwBYKpbPNeHlVJlf5OAzgcI3'],
      ['SHA-512', 'key', msg, undefined, 'b42af09057bac1e2d41708e48a902e09b5ff7f12ab428a4fe86653c73dd248fb82f948a549f7b791a5b41915ee4d1ec3935357e4e2317250d0372afa2ebeeb3a'],
      ['SHA-512', 'key', msg, 'base64', 'tCrwkFe6weLUFwjkipAuCbX/fxKrQopP6GZTxz3SSPuC+UilSfe3kaW0GRXuTR7Dk1NX5OIxclDQNyr6Lr7rOg=='],
      ['SHA-1', 'key', msg, undefined, 'de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9'],
      ['MD5', 'key', msg, undefined, '80070713463e7749b90c2dc24911e275'],
      ['MD5', 'k'.repeat(100), 'payload', 'hex', '748c356794030c7e2756a3817b71ad90'],
    ];

    for (const [algorithm, key, data, encoding, expected] of vectors) {
      const opts = encoding ? { algorithm, key, data, encoding } : { algorithm, key, data };
      assert.equal(await cryptoMod.hmac(opts), expected, `HMAC-${algorithm} (${encoding ?? 'default'})`);
    }
  });

  test('randomBytes supports hex, base64, chunked >65536 requests, and produces distinct outputs', async () => {
    const h1 = await cryptoMod.randomBytes(1);
    assert.match(h1, /^[0-9a-f]{2}$/);

    const h32a = await cryptoMod.randomBytes(32, 'hex');
    const h32b = await cryptoMod.randomBytes(32, 'hex');
    assert.match(h32a, /^[0-9a-f]{64}$/);
    assert.notEqual(h32a, h32b);

    const b16 = await cryptoMod.randomBytes(16, 'base64');
    assert.equal(Buffer.from(b16, 'base64').length, 16);

    // Exercises the 65536-byte chunk loop (WebCrypto getRandomValues quota per call).
    const chunked = await cryptoMod.randomBytes(70_000, 'base64');
    assert.equal(Buffer.from(chunked, 'base64').length, 70_000);
  });

  test('fails closed with E_ARGUMENT on invalid algorithms, encodings, empty HMAC keys, and bad byteCount', async () => {
    await assert.rejects(() => cryptoMod.digestString('SHA-999', 'abc'), { code: 'E_ARGUMENT' });
    await assert.rejects(() => cryptoMod.digestString('SHA-256', 123), { code: 'E_ARGUMENT' });
    await assert.rejects(() => cryptoMod.digestString('SHA-256', 'abc', 'utf8'), { code: 'E_ARGUMENT' });
    await assert.rejects(() => cryptoMod.hmac({ algorithm: 'SHA-256', key: '', data: 'hello' }), { code: 'E_ARGUMENT' });
    await assert.rejects(() => cryptoMod.hmac({ algorithm: 'SHA-256', key: 'k' }), { code: 'E_ARGUMENT' });
    for (const bad of [0, -1, -100, 1.5, 1_048_577, Number.NaN]) {
      await assert.rejects(() => cryptoMod.randomBytes(bad), { code: 'E_ARGUMENT' });
    }
    await assert.rejects(() => cryptoMod.randomBytes(16, 'latin1'), { code: 'E_ARGUMENT' });
  });

  test('fails closed with E_UNAVAILABLE when WebCrypto APIs are absent and E_FAILED on crypto errors', async () => {
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    await assert.rejects(() => cryptoMod.digestString('SHA-256', 'abc'), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => cryptoMod.hmac({ algorithm: 'SHA-256', key: 'k', data: 'abc' }), {
      code: 'E_UNAVAILABLE',
    });
    await assert.rejects(() => cryptoMod.randomBytes(16), { code: 'E_UNAVAILABLE' });
    // Pure-JS MD5 fallback still works without subtle.
    assert.equal(await cryptoMod.digestString('MD5', 'abc'), '900150983cd24fb0d6963f7d28e17f72');

    Object.defineProperty(globalThis, 'crypto', {
      value: {
        subtle: {
          digest: async () => {
            throw new Error('subtle broken');
          },
          importKey: async () => {
            throw new Error('key broken');
          },
        },
        getRandomValues: () => {
          throw new Error('rng broken');
        },
      },
      configurable: true,
    });
    await assert.rejects(() => cryptoMod.digestString('SHA-256', 'abc'), { code: 'E_FAILED' });
    await assert.rejects(() => cryptoMod.hmac({ algorithm: 'SHA-256', key: 'k', data: 'abc' }), {
      code: 'E_FAILED',
    });
    await assert.rejects(() => cryptoMod.randomBytes(16), { code: 'E_FAILED' });
  });
});
