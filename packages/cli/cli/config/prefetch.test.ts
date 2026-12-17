import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { validatePrefetch } from './prefetch.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const VALID_MAPPING = { header: 'Authorization', jsonPath: 'data.access_token' };

describe('validatePrefetch', () => {
  test('handles defaults, booleans, and enabled-only objects', () => {
    assert.deepEqual(validatePrefetch(undefined, '', fail), { enabled: true });
    assert.deepEqual(validatePrefetch(true, '', fail), { enabled: true });
    assert.deepEqual(validatePrefetch(false, '', fail), { enabled: false });
    assert.deepEqual(validatePrefetch({ enabled: false }, '', fail), { enabled: false });
    assert.deepEqual(validatePrefetch({}, '', fail), { enabled: true });
  });

  test('validates tokenRefresh with https, relative, and loopback http URLs', () => {
    const out = validatePrefetch(
      {
        enabled: true,
        tokenRefresh: {
          url: 'https://auth.example.com/refresh',
          headers: { 'Content-Type': 'application/json' },
          body: '{"grant":"refresh"}',
          require: ['kv:refresh_token'],
          mappings: [
            {
              header: 'Authorization',
              jsonPath: 'access_token',
              valueTemplate: 'Bearer ${value}',
              storageKey: 'auth:token',
            },
          ],
        },
      },
      '',
      fail,
    );
    assert.equal(out.enabled, true);
    assert.deepEqual(out.tokenRefresh, {
      url: 'https://auth.example.com/refresh',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"grant":"refresh"}',
      require: ['kv:refresh_token'],
      when: 'on401',
      onFailure: 'useStoredHeaders',
      mappings: [
        {
          header: 'Authorization',
          jsonPath: 'access_token',
          valueTemplate: 'Bearer ${value}',
          storageKey: 'auth:token',
        },
      ],
    });

    // Relative path and loopback HTTP hosts are allowed
    for (const url of [
      '/api/refresh',
      'http://localhost:3000/refresh',
      'http://127.0.0.1/r',
      'http://10.0.2.2:8080/r',
    ]) {
      const r = validatePrefetch(
        { tokenRefresh: { url, method: 'GET', when: 'always', onFailure: 'skip', mappings: [VALID_MAPPING] } },
        '',
        fail,
      );
      assert.equal(r.tokenRefresh?.url, url);
      assert.equal(r.tokenRefresh?.method, 'GET');
      assert.equal(r.tokenRefresh?.when, 'always');
      assert.equal(r.tokenRefresh?.onFailure, 'skip');
    }
  });

  test('rejects invalid prefetch options, unsafe URLs, oversized bodies, and invalid mappings', () => {
    assert.throws(() => validatePrefetch('on', '', fail), /must be true, false, or/);
    assert.throws(() => validatePrefetch({ extra: true }, '', fail), /unknown prefetch option "extra"/);
    assert.throws(() => validatePrefetch({ enabled: 'yes' }, '', fail), /prefetch\.enabled must be true or false/);
    assert.throws(
      () => validatePrefetch({ tokenRefresh: 'bad' }, '', fail),
      /prefetch\.tokenRefresh must be an object/,
    );
    assert.throws(
      () => validatePrefetch({ tokenRefresh: { unknown: 1 } }, '', fail),
      /unknown prefetch\.tokenRefresh option/,
    );
    assert.throws(
      () => validatePrefetch({ tokenRefresh: { url: 'https://${host}/refresh', mappings: [VALID_MAPPING] } }, '', fail),
      /static origin/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'http://api.example.com/refresh', mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /must use https:\/\/ for non-loopback hosts/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://user:pass@example.com/r', mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /without userinfo/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', method: 'PUT', mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /method must be 'GET' or 'POST'/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', method: 'GET', body: 'x', mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /only allowed when method is POST/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', body: 'a'.repeat(65537), mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /<= 64 KiB/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', require: ['invalid'], mappings: [VALID_MAPPING] } },
          '',
          fail,
        ),
      /"<kind>:<key>"/,
    );
    assert.throws(
      () => validatePrefetch({ tokenRefresh: { url: 'https://example.com/r', mappings: [] } }, '', fail),
      /at most 4 mappings/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          {
            tokenRefresh: {
              url: 'https://example.com/r',
              mappings: [VALID_MAPPING, VALID_MAPPING, VALID_MAPPING, VALID_MAPPING, VALID_MAPPING],
            },
          },
          '',
          fail,
        ),
      /at most 4 mappings/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', mappings: [{ header: 'Bad Header', jsonPath: 'a' }] } },
          '',
          fail,
        ),
      /valid HTTP header name/,
    );
    assert.throws(
      () =>
        validatePrefetch(
          { tokenRefresh: { url: 'https://example.com/r', mappings: [{ header: 'Auth', jsonPath: 'a..b' }] } },
          '',
          fail,
        ),
      /dot-separated JSON key path/,
    );
  });
});
