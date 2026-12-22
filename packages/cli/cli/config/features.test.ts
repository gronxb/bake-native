import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  validateBake,
  validateCss,
  validateDevtools,
  validateDirect,
  validateFirstScreen,
  validateLocales,
  validateRegistries,
  validateResumable,
  validateSourcemap,
} from './features.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

describe('validateFirstScreen', () => {
  const check = (config: object) => () => validateFirstScreen(config, '', fail);
  test("the app's one screen may be empty on purpose", () => {
    check({})();
    check({ firstScreen: 'empty' })();
    check({ firstScreen: { android: 'empty' } })();
    assert.throws(check({ firstScreen: false }), /firstScreen must be 'empty', .* not false/);
    assert.throws(check({ firstScreen: 'empty', screens: ['a'] }), /set it on the screen that is empty/);
    assert.throws(check({ firstScreen: 'empty', bake: false }), /has no effect with bake: false/);
  });
});

describe('validateSourcemap & validateDevtools', () => {
  test('validateSourcemap accepts undefined, true, false, and "hidden"', () => {
    assert.equal(validateSourcemap(undefined, '', fail), true);
    assert.equal(validateSourcemap(true, '', fail), true);
    assert.equal(validateSourcemap('hidden', '', fail), true);
    assert.equal(validateSourcemap(false, '', fail), false);
    assert.throws(() => validateSourcemap('inline', '', fail), /must be true, false, or "hidden"/);
  });

  test('validateDevtools normalizes boolean and object forms and validates port range', () => {
    assert.equal(validateDevtools(undefined, '', fail), undefined);
    assert.deepEqual(validateDevtools(true, '', fail), { enabled: true, open: true });
    assert.deepEqual(validateDevtools(false, '', fail), { enabled: false, open: false });
    assert.deepEqual(validateDevtools({ enabled: false }, '', fail), {
      enabled: false,
      open: false,
      port: undefined,
    });
    assert.deepEqual(validateDevtools({ port: 8097, open: false }, '', fail), {
      enabled: true,
      open: false,
      port: 8097,
    });

    assert.throws(() => validateDevtools('on', '', fail), /must be a boolean or an object/);
    assert.throws(() => validateDevtools({ host: '0.0.0.0' }, '', fail), /devtools: unknown key "host"/);
    assert.throws(() => validateDevtools({ enabled: 'yes' }, '', fail), /devtools\.enabled must be a boolean/);
    assert.throws(() => validateDevtools({ port: 70000 }, '', fail), /integer between 0 and 65535/);
    assert.throws(() => validateDevtools({ port: 80.5 }, '', fail), /integer between 0 and 65535/);
  });
});

describe('validateDirect, validateCss, validateRegistries', () => {
  test('validateDirect handles booleans and exclude globs', () => {
    assert.deepEqual(validateDirect(undefined, '', fail), { on: true, exclude: [] });
    assert.deepEqual(validateDirect(true, '', fail), { on: true, exclude: [] });
    assert.deepEqual(validateDirect(false, '', fail), { on: false, exclude: [] });
    assert.deepEqual(validateDirect({ exclude: ['src/legacy/**'] }, '', fail), {
      on: true,
      exclude: ['src/legacy/**'],
    });
    assert.throws(() => validateDirect({ unknown: true }, '', fail), /direct must be true, false or/);
    assert.throws(() => validateDirect({ exclude: [''] }, '', fail), /direct\.exclude must be an array of globs/);
  });

  test('validateCss trims webOnly entries and rejects invalid values', () => {
    assert.deepEqual(validateCss(undefined, '', fail), { webOnly: [] });
    assert.deepEqual(validateCss({ webOnly: [' :has() ', 'background-clip'] }, '', fail), {
      webOnly: [':has()', 'background-clip'],
    });
    assert.throws(() => validateCss({ other: [] }, '', fail), /css must be \{ webOnly/);
    assert.throws(() => validateCss({ webOnly: ['   '] }, '', fail), /css\.webOnly must be an array/);
  });

  test('validateRegistries validates alias format and string or { url, headers } entries', () => {
    assert.doesNotThrow(() => validateRegistries(undefined, '', fail));
    assert.doesNotThrow(() =>
      validateRegistries(
        {
          acme: 'https://example.com/r',
          'local-1': './registry',
          private: { url: 'https://priv.example.com', headers: { Authorization: 'Bearer tok' } },
        },
        '',
        fail,
      ),
    );
    assert.throws(() => validateRegistries([], '', fail), /registries must be an object/);
    assert.throws(() => validateRegistries({ BadAlias: './r' }, '', fail), /is not an alias/);
    assert.throws(
      () => validateRegistries({ acme: { url: 'https://x', headers: { A: 1 } } }, '', fail),
      /must be a URL or a directory/,
    );
  });
});

describe('validateLocales, validateBake, validateResumable', () => {
  test('validateLocales validates BCP 47 tags, duplicates, and RTL target restrictions', () => {
    assert.doesNotThrow(() => validateLocales(undefined, ['windows'], '', fail));
    assert.doesNotThrow(() => validateLocales(['en', 'ko', 'zh-Hant', 'pt-BR'], ['web', 'windows'], '', fail));
    assert.doesNotThrow(() => validateLocales(['en', 'ar'], ['web', 'ios', 'android', 'mac'], '', fail));

    assert.throws(() => validateLocales([], ['web'], '', fail), /non-empty array/);
    assert.throws(() => validateLocales(['not_a_tag'], ['web'], '', fail), /not a BCP 47 language tag/);
    assert.throws(() => validateLocales(['en-US', 'en-us'], ['web'], '', fail), /listed twice/);
    assert.throws(
      () => validateLocales(['en', 'ar'], ['web', 'windows'], '', fail),
      /written right to left, and windows does not lay out right-to-left text yet/,
    );
  });

  test('validateBake & validateResumable', () => {
    assert.doesNotThrow(() => validateBake(undefined, '', fail));
    assert.doesNotThrow(() => validateBake(false, '', fail));
    assert.throws(() => validateBake('false', '', fail), /bake must be true or false/);

    assert.deepEqual(validateResumable(true, '', fail), { enabled: true, wake: 'frame' });
    assert.deepEqual(validateResumable(false, '', fail), { enabled: false, wake: 'frame' });
    assert.deepEqual(validateResumable('interaction', '', fail), { enabled: true, wake: 'interaction' });
    assert.throws(() => validateResumable('lazy', '', fail), /resumable must be true/);
  });
});
