import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, test } from 'vitest';
import { DEFAULT_WINDOWS_TIMESTAMP_URL } from '../../src/desktop-signing.ts';
import {
  validateDesktopUpdates,
  validateMacNotarize,
  validateMacSigning,
  validateWindowsSigning,
} from './desktop-signing.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const ROOT = resolve('/virtual/app');

describe('validateMacSigning (in-memory ConfigFs)', () => {
  test('applies defaults and validates identity, entitlements, and flags', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'entitlements.plist': '<plist/>' } });

    assert.equal(validateMacSigning(undefined, 't', ROOT, '', fail, fs), undefined);
    assert.deepEqual(validateMacSigning({}, 't', ROOT, '', fail, fs), {
      identity: undefined,
      entitlements: undefined,
      hardenedRuntime: true,
      timestamp: true,
    });
    assert.deepEqual(
      validateMacSigning(
        {
          identity: ' Developer ID Application: Example ',
          entitlements: './entitlements.plist',
          hardenedRuntime: false,
          timestamp: false,
        },
        't',
        ROOT,
        '',
        fail,
        fs,
      ),
      {
        identity: 'Developer ID Application: Example',
        entitlements: join(ROOT, 'entitlements.plist'),
        hardenedRuntime: false,
        timestamp: false,
      },
    );

    assert.throws(() => validateMacSigning('id', 't', ROOT, '', fail, fs), /must be an object/);
    assert.throws(() => validateMacSigning({ extra: true }, 't', ROOT, '', fail, fs), /unknown key t\.signing\.extra/);
    assert.throws(() => validateMacSigning({ identity: 'line1\nline2' }, 't', ROOT, '', fail, fs), /single-line/);
    assert.throws(() => validateMacSigning({ hardenedRuntime: 'yes' }, 't', ROOT, '', fail, fs), /must be a boolean/);
    assert.throws(() => validateMacSigning({ timestamp: 1 }, 't', ROOT, '', fail, fs), /must be a boolean/);
  });
});

describe('validateMacNotarize (in-memory ConfigFs)', () => {
  test('supports boolean shorthand and full credentials object', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'AuthKey.p8': 'key' } });

    assert.equal(validateMacNotarize(false, 't', ROOT, '', fail, fs), undefined);
    assert.deepEqual(validateMacNotarize(true, 't', ROOT, '', fail, fs), { passwordEnv: 'BAKE_APPLE_PASSWORD' });
    assert.deepEqual(
      validateMacNotarize(
        {
          keychainProfile: 'AC_PROFILE',
          apiKey: './AuthKey.p8',
          apiKeyId: 'KEY123',
          apiIssuer: 'ISSUER456',
          passwordEnv: 'CUSTOM_APPLE_PW',
        },
        't',
        ROOT,
        '',
        fail,
        fs,
      ),
      {
        keychainProfile: 'AC_PROFILE',
        appleId: undefined,
        teamId: undefined,
        passwordEnv: 'CUSTOM_APPLE_PW',
        apiKey: join(ROOT, 'AuthKey.p8'),
        apiKeyId: 'KEY123',
        apiIssuer: 'ISSUER456',
      },
    );

    assert.throws(
      () => validateMacNotarize({ passwordEnv: '123BAD' }, 't', ROOT, '', fail, fs),
      /environment variable/,
    );
    assert.throws(() => validateMacNotarize({ nope: 1 }, 't', ROOT, '', fail, fs), /unknown key t\.notarize\.nope/);
  });
});

describe('validateWindowsSigning (in-memory ConfigFs)', () => {
  test('applies defaults and validates certificate sources, digest, timestamp, and signCommand', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'cert.pfx': 'pfx' } });

    const basic = validateWindowsSigning({ certificateFile: './cert.pfx' }, 't', ROOT, '', fail, fs);
    assert.deepEqual(basic, {
      certificateFile: join(ROOT, 'cert.pfx'),
      certificatePasswordEnv: 'BAKE_WINDOWS_CERT_PASSWORD',
      certificateSha1: undefined,
      certificateSubjectName: undefined,
      digestAlgorithm: 'sha256',
      timestampUrl: DEFAULT_WINDOWS_TIMESTAMP_URL,
      description: undefined,
      descriptionUrl: undefined,
      signCommand: undefined,
    });

    const custom = validateWindowsSigning(
      {
        certificateSha1: 'a'.repeat(40),
        digestAlgorithm: 'sha512',
        timestampUrl: false,
        description: 'My App',
        descriptionUrl: 'https://example.com',
        signCommand: ['signtool', 'sign', '{file}'],
      },
      't',
      ROOT,
      '',
      fail,
      fs,
    );
    assert.equal(custom?.timestampUrl, undefined);
    assert.equal(custom?.digestAlgorithm, 'sha512');
    assert.deepEqual(custom?.signCommand, ['signtool', 'sign', '{file}']);

    assert.throws(
      () => validateWindowsSigning({ certificateSha1: 'short' }, 't', ROOT, '', fail, fs),
      /40-character hex SHA-1/,
    );
    assert.throws(
      () => validateWindowsSigning({ digestAlgorithm: 'md5' }, 't', ROOT, '', fail, fs),
      /must be 'sha256', 'sha384', or 'sha512'/,
    );
    assert.throws(
      () => validateWindowsSigning({ signCommand: ['signtool', 'sign'] }, 't', ROOT, '', fail, fs),
      /must include the "\{file\}" placeholder/,
    );
    assert.throws(
      () =>
        validateWindowsSigning(
          { certificateFile: './cert.pfx', certificateSha1: 'a'.repeat(40) },
          't',
          ROOT,
          '',
          fail,
          fs,
        ),
      /accepts only one of certificateFile, certificateSha1, or certificateSubjectName/,
    );
  });
});

describe('validateDesktopUpdates', () => {
  test('normalizes trailing slashes and assigns target-specific default manifests', () => {
    assert.deepEqual(validateDesktopUpdates({ url: 'https://releases.example.com/app///' }, 'mac', 't', '', fail), {
      url: 'https://releases.example.com/app',
      channel: 'stable',
      pubKey: undefined,
      manifest: 'latest-mac.json',
    });
    assert.deepEqual(
      validateDesktopUpdates(
        { url: 'https://releases.example.com', channel: 'beta', pubKey: ' key123 ', manifest: 'win.json' },
        'windows',
        't',
        '',
        fail,
      ),
      {
        url: 'https://releases.example.com',
        channel: 'beta',
        pubKey: 'key123',
        manifest: 'win.json',
      },
    );
    assert.equal(
      validateDesktopUpdates({ url: 'https://releases.example.com' }, 'windows', 't', '', fail)?.manifest,
      'latest-windows.json',
    );
  });

  test('rejects non-https URLs, URLs with query/hash, invalid channels, and invalid manifest names', () => {
    assert.throws(
      () => validateDesktopUpdates({ url: 'http://example.com' }, 'mac', 't', '', fail),
      /must be an https:\/\/ base URL/,
    );
    assert.throws(
      () => validateDesktopUpdates({ url: 'https://example.com?a=1' }, 'mac', 't', '', fail),
      /without query or fragment/,
    );
    assert.throws(
      () => validateDesktopUpdates({ url: 'https://example.com', channel: '1beta' }, 'mac', 't', '', fail),
      /simple channel name/,
    );
    assert.throws(
      () => validateDesktopUpdates({ url: 'https://example.com', manifest: '../a.json' }, 'mac', 't', '', fail),
      /plain \.json filename/,
    );
  });
});
