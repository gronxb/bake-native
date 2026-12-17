import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, test } from 'vitest';
import {
  validateDmg,
  validateMsix,
  validateNsis,
  validatePoint,
  validateResources,
  validateWindowsProductName,
} from './desktop-packaging.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const ROOT = resolve('/virtual/app');

describe('validateWindowsProductName', () => {
  test('accepts valid product names', () => {
    assert.doesNotThrow(() => validateWindowsProductName('Bake Demo App', '', fail));
    assert.doesNotThrow(() => validateWindowsProductName('A'.repeat(64), '', fail));
  });

  test('rejects overlong, reserved, control-char, forbidden-char, and trailing dot/space names', () => {
    for (const bad of [
      'A'.repeat(65),
      'Bad"Name',
      'Bad$Name',
      'Bad:Name',
      'Bad\\Name',
      'BadName.',
      'BadName ',
      'CON',
      'nul.exe',
      'COM1',
      'LPT9',
    ]) {
      assert.throws(() => validateWindowsProductName(bad, '', fail), /not valid for a Windows NSIS installer/, bad);
    }
  });
});

describe('validatePoint', () => {
  test('rounds finite [x, y] pairs and rejects invalid values', () => {
    assert.equal(validatePoint(undefined, 'pos', '', fail), undefined);
    assert.deepEqual(validatePoint([120.4, 240.6], 'pos', '', fail), [120, 241]);
    for (const bad of [[1], [1, 2, 3], [-1, 10], [10, 9000], [Number.NaN, 1], '10,20']) {
      assert.throws(() => validatePoint(bad, 'pos', '', fail), /must be a \[x, y\] pair/);
    }
  });
});

describe('validateResources (in-memory ConfigFs)', () => {
  test('resolves files and non-empty directories', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: { 'readme.txt': 'hi', 'models/weights.bin': 'data' },
    });

    const res = validateResources(
      { 'docs/readme.txt': './readme.txt', models: './models' },
      'mac',
      'targets[0]',
      ROOT,
      '',
      fail,
      fs,
    );
    assert.deepEqual(res, [
      { dest: 'docs/readme.txt', src: join(ROOT, 'readme.txt'), isDir: false },
      { dest: 'models', src: join(ROOT, 'models'), isDir: true },
    ]);
  });

  test('rejects invalid dest keys, reserved bundle paths, case collisions, overlapping paths, and empty dirs', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: { 'a.txt': 'a' },
      dirs: ['empty-dir'],
    });

    assert.throws(() => validateResources([], 'mac', 't', ROOT, '', fail, fs), /must be an object/);
    assert.throws(
      () => validateResources({ './a.txt': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /destination key must be a clean relative path/,
    );
    assert.throws(
      () => validateResources({ 'a/*.txt': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /destination key must be a clean relative path/,
    );
    assert.throws(
      () => validateResources({ 'bad seg': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /invalid destination segment/,
    );
    assert.throws(
      () => validateResources({ CON: 'a.txt' }, 'windows', 't', ROOT, '', fail, fs),
      /invalid destination segment/,
    );
    assert.throws(
      () => validateResources({ 'Bundle/x.txt': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /collides with a reserved mac bundle path/,
    );
    assert.throws(
      () => validateResources({ 'hermesvm.dll': 'a.txt' }, 'windows', 't', ROOT, '', fail, fs),
      /collides with a reserved windows bundle path/,
    );
    assert.throws(
      () => validateResources({ 'Data.txt': 'a.txt', 'data.txt': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /duplicate destination path/,
    );
    assert.throws(
      () => validateResources({ assets: 'a.txt', 'assets/sub.txt': 'a.txt' }, 'mac', 't', ROOT, '', fail, fs),
      /overlaps with resource destination/,
    );
    assert.throws(
      () => validateResources({ empty: './empty-dir' }, 'mac', 't', ROOT, '', fail, fs),
      /directory cannot be empty/,
    );
  });
});

describe('validateDmg (in-memory ConfigFs)', () => {
  test('handles boolean shorthand and styled options with window defaults', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'bg.png': 'png' } });

    assert.equal(validateDmg(undefined, 't', ROOT, '', fail, fs), undefined);
    assert.equal(validateDmg(false, 't', ROOT, '', fail, fs), undefined);
    assert.deepEqual(validateDmg(true, 't', ROOT, '', fail, fs), { styled: false });
    assert.deepEqual(validateDmg({ volumeName: 'My App' }, 't', ROOT, '', fail, fs), {
      volumeName: 'My App',
      background: undefined,
      window: undefined,
      iconSize: undefined,
      textSize: undefined,
      appPosition: undefined,
      applicationsPosition: undefined,
      styled: false,
    });

    const styled = validateDmg(
      {
        volumeName: 'My App',
        background: './bg.png',
        window: { width: 640, height: 400 },
        iconSize: 128,
        textSize: 12,
        appPosition: [180, 200],
        applicationsPosition: [460, 200],
      },
      't',
      ROOT,
      '',
      fail,
      fs,
    );
    assert.equal(styled?.styled, true);
    assert.deepEqual(styled?.window, { x: 200, y: 120, width: 640, height: 400 });
    assert.equal(styled?.background, join(ROOT, 'bg.png'));
  });

  test('rejects invalid dmg options and out-of-range dimensions', () => {
    const fs = createMemoryFs({ root: ROOT });
    assert.throws(() => validateDmg('yes', 't', ROOT, '', fail, fs), /must be true, false, or an options object/);
    assert.throws(() => validateDmg({ nope: 1 }, 't', ROOT, '', fail, fs), /unknown key t\.dmg\.nope/);
    assert.throws(() => validateDmg({ volumeName: 'bad/name' }, 't', ROOT, '', fail, fs), /volumeName must be 1-64/);
    assert.throws(() => validateDmg({ window: { width: 100, height: 200 } }, 't', ROOT, '', fail, fs), /width must be/);
    assert.throws(
      () => validateDmg({ window: { width: 300, height: 100 } }, 't', ROOT, '', fail, fs),
      /height must be/,
    );
    assert.throws(
      () => validateDmg({ window: { width: 300, height: 200, extra: 1 } }, 't', ROOT, '', fail, fs),
      /unknown key t\.dmg\.window\.extra/,
    );
    assert.throws(() => validateDmg({ iconSize: 12 }, 't', ROOT, '', fail, fs), /iconSize must be/);
    assert.throws(() => validateDmg({ textSize: 20 }, 't', ROOT, '', fail, fs), /textSize must be/);
  });
});

describe('validateNsis (in-memory ConfigFs)', () => {
  test('supports boolean, generated mode with hooks, and custom script mode', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'custom.nsi': 'Name "Demo"',
        'hooks.nsh': '!macro NSIS_HOOK_POSTINSTALL\n!macroend\n',
        'empty.nsh': '; no macros\n',
      },
    });

    assert.equal(validateNsis(false, 't', ROOT, '', fail, fs), undefined);
    assert.deepEqual(validateNsis(true, 't', ROOT, '', fail, fs), { mode: 'generated', installMode: 'perUser' });
    assert.deepEqual(validateNsis({ installMode: 'perMachine', hooks: './hooks.nsh' }, 't', ROOT, '', fail, fs), {
      mode: 'generated',
      installMode: 'perMachine',
      hooks: join(ROOT, 'hooks.nsh'),
    });
    assert.deepEqual(validateNsis({ script: './custom.nsi' }, 't', ROOT, '', fail, fs), {
      mode: 'script',
      script: join(ROOT, 'custom.nsi'),
    });

    assert.throws(
      () => validateNsis({ script: './custom.nsi', installMode: 'perUser' }, 't', ROOT, '', fail, fs),
      /cannot be combined with installMode or hooks/,
    );
    assert.throws(
      () => validateNsis({ installMode: 'global' }, 't', ROOT, '', fail, fs),
      /must be 'perUser' or 'perMachine'/,
    );
    assert.throws(
      () => validateNsis({ hooks: './empty.nsh' }, 't', ROOT, '', fail, fs),
      /must define at least one of NSIS_HOOK_PREINSTALL/,
    );
  });
});

describe('validateMsix (in-memory ConfigFs)', () => {
  test('validates publisher, identityName, logo, and default Windows versions', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'logo.png': 'png' } });

    const resolved = validateMsix(
      {
        publisher: 'CN=Example Studio',
        identityName: 'Example.App',
        publisherDisplayName: ' Example Studio ',
        logo: './logo.png',
      },
      't',
      ROOT,
      '',
      fail,
      fs,
    );
    assert.deepEqual(resolved, {
      identityName: 'Example.App',
      publisher: 'CN=Example Studio',
      publisherDisplayName: 'Example Studio',
      logo: join(ROOT, 'logo.png'),
      minVersion: '10.0.19041.0',
      maxVersionTested: '10.0.26100.0',
    });

    assert.throws(() => validateMsix({}, 't', ROOT, '', fail, fs), /publisher must be an X\.500 distinguished name/);
    assert.throws(
      () => validateMsix({ publisher: 'CN=Test', identityName: 'a' }, 't', ROOT, '', fail, fs),
      /identityName must be 3-50/,
    );
    assert.throws(
      () => validateMsix({ publisher: 'CN=Test', minVersion: '10.0' }, 't', ROOT, '', fail, fs),
      /minVersion must be a 4-part Windows version/,
    );
    assert.throws(
      () => validateMsix({ publisher: 'CN=Test', maxVersionTested: 'bad' }, 't', ROOT, '', fail, fs),
      /maxVersionTested must be a 4-part Windows version/,
    );
  });
});
