import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { loadBakeConfig, normalizeRegistries, quietly } from './loader.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ANDROID_MIN_SDK, ConfigError, IOS_MIN_OS_VERSION } from './types.ts';
import { validateConfig } from './validate.ts';

function makeTempApp(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'bake-cfg-loader-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

describe('validateConfig (in-memory ConfigFs, zero disk I/O)', () => {
  const ROOT = resolve('/virtual/app');

  test('a shared microphone purpose reaches the macOS app without borrowing iOS overrides', () => {
    const fs = createMemoryFs({ root: ROOT, files: { 'bake.config.ts': 'export default {}' } });
    const options = (target: unknown, microphone: string | false) =>
      validateConfig(
        {
          app: { name: 'Demo', appId: 'com.example.demo' },
          targets: [target, { target: 'ios', infoPlist: { NSMicrophoneUsageDescription: 'Phone only' } }],
          permissions: { microphone },
        },
        join(ROOT, 'bake.config.ts'),
        { fs, cwd: ROOT },
      ).desktopPackages.mac;
    assert.equal(options('mac', 'Record notes')?.microphoneUsageDescription, 'Record notes');
    assert.equal(options('mac', false)?.microphoneUsageDescription, undefined);
    assert.equal(
      options({ target: 'mac', microphoneUsageDescription: false }, 'Shared')?.microphoneUsageDescription,
      false,
    );
    assert.equal(
      options({ target: 'mac', microphoneUsageDescription: 'Desktop' }, 'Shared')?.microphoneUsageDescription,
      'Desktop',
    );
  });

  test('reads viewportFit and names the place of a wrong one', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: { 'bake.config.ts': "export default {\n  viewportFit: 'contain',\n};\n" },
    });
    const file = join(ROOT, 'bake.config.ts');
    assert.equal(validateConfig({ viewportFit: 'cover' }, file, { fs, cwd: ROOT }).config.viewportFit, 'cover');
    assert.equal(validateConfig({}, file, { fs, cwd: ROOT }).config.viewportFit, undefined);
    assert.throws(
      () => validateConfig({ viewportFit: 'contain' }, file, { fs, cwd: ROOT }),
      /bake\.config\.ts:2.*viewportFit has no 'contain'/,
    );
  });

  describe('reads the `intl` list', () => {
    const intl = (value: unknown, locales?: string[]) => {
      const config = { ...(locales && { locales }), intl: value };
      const list = (names: unknown) => JSON.stringify(names).replaceAll('"', "'").replaceAll(',', ', ');
      const text = `export default { ${locales ? `locales: ${list(locales)}, ` : ''}intl: ${list(value)} };\n`;
      const fs = createMemoryFs({ root: ROOT, files: { 'bake.config.ts': text } });
      return validateConfig(config, join(ROOT, 'bake.config.ts'), { fs, cwd: ROOT });
    };

    test('with names of APIs that the engine lacks, or none', () => {
      assert.doesNotThrow(() => intl(['PluralRules', 'supportedValuesOf'], ['en']));
      assert.doesNotThrow(() => intl([]));
    });

    test.each<[string, unknown, string[] | undefined, RegExp]>([
      ['no list', 'Locale', ['en'], /:1:35: intl must be an array of names.*not "Locale"/],
      ['a wrong name', ['Locale', 'Plurals'], ['en'], /:1:52: intl\[1\]: "Plurals" is not one of supportedValuesOf, /],
      ['a doubled name', ['Locale', 'Locale'], ['en'], /:1:42: intl\[1\]: "Locale" is listed twice/],
      ['a built-in name', ['NumberFormat'], ['en'], /:1:42: intl\[0\]: every app has Intl\.NumberFormat; leave it out/],
      ['no `locales`', ['Locale'], undefined, /:1:18: intl needs locales, the languages whose data/],
    ])('and names the place of %s', (_, value, locales, error) => {
      assert.throws(() => intl(value, locales), error);
    });
  });

  test('rejects non-object default exports, package.json-only keys, Octane app keys, and unknown keys with line:col', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'bake.config.ts': 'export default {\n  strictAot: true,\n  router: {},\n  bogus: 1,\n};\n',
      },
    });
    const file = join(ROOT, 'bake.config.ts');

    assert.throws(
      () => validateConfig(null, file, { fs, cwd: ROOT }),
      /bake\.config\.ts: .*must be an object.*not null/,
    );
    assert.throws(() => validateConfig([], file, { fs, cwd: ROOT }), /must be an object.*not an array/);
    assert.throws(
      () => validateConfig({ strictAot: true }, file, { fs, cwd: ROOT }),
      /bake\.config\.ts:2:3: "strictAot" is not read from bake\.config\.ts yet/,
    );
    assert.throws(
      () => validateConfig({ router: {} }, file, { fs, cwd: ROOT }),
      /bake\.config\.ts:3:3: "router" belongs to Octane's app bundler integration/,
    );
    assert.throws(
      () => validateConfig({ bogus: 1 }, file, { fs, cwd: ROOT }),
      /bake\.config\.ts:4:3: unknown key "bogus"/,
    );
  });

  test('validates screens, targets, renderer/compiler pairing, android.minSdk, bake/resumable, and desktop app requirements purely in memory', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'bake.config.ts': 'export default {};\n',
        'src/screens/Login.tsx': 'export default () => null;',
        'assets/data.txt': 'hello',
      },
    });
    const file = join(ROOT, 'bake.config.ts');

    // Screen entry and target resources validated through injected ConfigFs
    const withScreens = validateConfig(
      {
        targets: ['web', 'ios'],
        screens: { login: { entry: './src/screens/Login.tsx', default: true } },
      },
      file,
      { fs, cwd: ROOT },
    );
    assert.equal(withScreens.screens?.defaultScreen, 'login');
    assert.equal(withScreens.screens?.entries[0].entry, 'src/screens/Login.tsx');

    assert.throws(() => validateConfig({ renderer: 'vue' }, file, { fs }), /renderer must be 'react' or 'octane'/);
    assert.throws(
      () => validateConfig({ renderer: 'react', compiler: { strong: true } }, file, { fs }),
      /Remove compiler when using the React renderer/,
    );
    assert.throws(
      () => validateConfig({ targets: [{ target: 'android', minSdk: 31 }], android: { minSdk: 33 } }, file, { fs }),
      /conflicts with targets android minSdk/,
    );
    // Same minSdk in both places is allowed
    const matched = validateConfig({ targets: [{ target: 'android', minSdk: 31 }], android: { minSdk: 31 } }, file, {
      fs,
    });
    assert.equal(matched.androidMinSdk, 31);
    assert.equal(matched.androidTarget?.minSdkExplicit, true);

    // bake: false defaults resumable to disabled, but explicit resumable: true conflicts
    const unbaked = validateConfig({ bake: false }, file, { fs });
    assert.deepEqual(unbaked.resumable, { enabled: false, wake: 'frame' });
    assert.throws(
      () => validateConfig({ bake: false, resumable: true }, file, { fs }),
      /resumable requires a baked first screen and conflicts with bake: false/,
    );

    // Desktop packaging requires `app`
    assert.throws(
      () =>
        validateConfig(
          { targets: [{ target: 'mac', dmg: true, resources: { 'data.txt': './assets/data.txt' } }] },
          file,
          { fs },
        ),
      /desktop packaging options in targets require app in bake\.config\.ts/,
    );

    // `app` requires a native target
    assert.throws(
      () => validateConfig({ targets: ['web'], app: { name: 'Demo', appId: 'com.example.demo' } }, file, { fs }),
      /app settings require a native target/,
    );

    // Windows NSIS validates app.name
    assert.throws(
      () =>
        validateConfig(
          { targets: [{ target: 'windows', nsis: true }], app: { name: 'Bad:Name', appId: 'com.example.demo' } },
          file,
          { fs },
        ),
      /not valid for a Windows NSIS installer/,
    );

    // The app's folder has the id as its name, and Windows keeps some names for devices.
    const device = { app: { name: 'Demo', appId: 'con.example' } };
    assert.throws(
      () => validateConfig({ targets: ['windows'], ...device }, file, { fs }),
      /Windows keeps "con" for a device/,
    );
    assert.ok(validateConfig({ targets: ['mac'], ...device }, file, { fs }).app);

    // Default ios & android resolved targets when listed as strings
    const mobile = validateConfig({ targets: ['ios', 'android'] }, file, { fs });
    assert.deepEqual(mobile.iosTarget, {
      minimumOSVersion: IOS_MIN_OS_VERSION,
      minimumOSVersionExplicit: false,
      infoPlist: {},
    });
    assert.deepEqual(mobile.androidTarget, {
      minSdk: ANDROID_MIN_SDK,
      minSdkExplicit: false,
      usesPermissions: [],
      usesFeatures: [],
    });
  });
});

describe('normalizeRegistries & quietly', () => {
  test('normalizeRegistries preserves http/https/file URLs and resolves relative directories', () => {
    const dir = resolve('/apps/demo');
    assert.deepEqual(
      normalizeRegistries(
        {
          remote: 'https://example.com/r',
          plain: 'http://localhost:3000/r',
          fileUrl: 'file:///opt/r',
          local: './my-registry',
          auth: { url: '../shared-reg', headers: { Authorization: 'Bearer x' } },
        },
        dir,
      ),
      {
        remote: 'https://example.com/r',
        plain: 'http://localhost:3000/r',
        fileUrl: 'file:///opt/r',
        local: resolve(dir, './my-registry'),
        auth: { url: resolve(dir, '../shared-reg'), headers: { Authorization: 'Bearer x' } },
      },
    );
  });

  test('quietly suppresses Node type-stripping warnings, forwards others, and restores emitWarning', async () => {
    const original = process.emitWarning;
    const forwarded: string[] = [];
    process.emitWarning = ((warning: string | Error) => {
      forwarded.push(typeof warning === 'string' ? warning : warning.message);
    }) as typeof process.emitWarning;
    try {
      await quietly(async () => {
        process.emitWarning('Type Stripping is an experimental feature');
        process.emitWarning('Reparsing as ES module', { code: 'MODULE_TYPELESS_PACKAGE_JSON' });
        process.emitWarning('Unrelated warning');
      });
      assert.deepEqual(forwarded, ['Unrelated warning']);

      await assert.rejects(
        () =>
          quietly(async () => {
            throw new Error('boom');
          }),
        /boom/,
      );
    } finally {
      process.emitWarning = original;
    }
  });
});

describe('loadBakeConfig', () => {
  test('returns null when no config exists and ignores config files in parent directories', async () => {
    const parent = makeTempApp({ 'bake.config.mjs': "export default { targets: ['web'] };\n" });
    const child = join(parent, 'child');
    mkdirSync(child);

    assert.equal(await loadBakeConfig(child), null);
  });

  test('rejects duplicate config files and missing default export', async () => {
    const dup = makeTempApp({
      'bake.config.ts': "export default { targets: ['web'] };\n",
      'bake.config.mjs': "export default { targets: ['web'] };\n",
    });
    await assert.rejects(() => loadBakeConfig(dup), /two config files/);

    const missingExport = makeTempApp({ 'bake.config.mjs': 'export const x = 1;\n' });
    await assert.rejects(() => loadBakeConfig(missingExport), /no default export/);
  });

  test('runs plugin config() hooks before validation and configResolved() with frozen config after validation', async () => {
    const root = makeTempApp({
      'bake.config.mjs': `
        import { writeFileSync } from 'node:fs';
        import { join } from 'node:path';
        const marker = join(import.meta.dirname, 'resolved-marker.json');
        let seenCommand = null;
        export default {
          targets: ['web'],
          registries: { local: './reg' },
          plugins: [
            {
              name: 'build-only',
              apply: 'build',
              config(cfg, ctx) {
                seenCommand = ctx.command;
                return { locales: ['en', 'ko'] };
              },
              configResolved(cfg) {
                if (!Object.isFrozen(cfg)) throw new Error('expected frozen config in configResolved');
                writeFileSync(
                  marker,
                  JSON.stringify({
                    plugin: 'build-only',
                    seenCommand,
                    frozen: Object.isFrozen(cfg),
                    locales: cfg.locales,
                  }),
                );
              },
            },
            {
              name: 'dev-only',
              apply: 'dev',
              config(cfg, ctx) {
                seenCommand = ctx.command;
                return { locales: ['fr'] };
              },
              configResolved(cfg) {
                if (!Object.isFrozen(cfg)) throw new Error('expected frozen config in dev configResolved');
                writeFileSync(
                  marker,
                  JSON.stringify({
                    plugin: 'dev-only',
                    seenCommand,
                    frozen: Object.isFrozen(cfg),
                    locales: cfg.locales,
                  }),
                );
              },
            },
          ],
        };
      `,
    });

    const loaded = await loadBakeConfig(root, { command: 'build' });
    assert.ok(loaded);
    assert.equal(loaded.name, 'bake.config.mjs');
    assert.deepEqual(loaded.targets, ['web']);
    assert.deepEqual(loaded.locales, ['en', 'ko']);
    assert.equal(loaded.registries.local, resolve(root, './reg'));
    assert.equal(loaded.plugins.length, 1);
    assert.equal(loaded.plugins[0].name, 'build-only');
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'resolved-marker.json'), 'utf8')), {
      plugin: 'build-only',
      seenCommand: 'build',
      frozen: true,
      locales: ['en', 'ko'],
    });

    const devLoaded = await loadBakeConfig(root, { command: 'dev' });
    assert.ok(devLoaded);
    assert.deepEqual(devLoaded.locales, ['fr']);
    assert.equal(devLoaded.plugins.length, 1);
    assert.equal(devLoaded.plugins[0].name, 'dev-only');
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'resolved-marker.json'), 'utf8')), {
      plugin: 'dev-only',
      seenCommand: 'dev',
      frozen: true,
      locales: ['fr'],
    });
  });

  test('wraps plugin config() and configResolved() errors in ConfigError', async () => {
    const badHook = makeTempApp({
      'bake.config.mjs': `
        export default {
          targets: ['web'],
          plugins: [{ name: 'exploder', config() { throw new Error('kaboom'); } }],
        };
      `,
    });
    await assert.rejects(
      () => loadBakeConfig(badHook),
      (e: unknown) => e instanceof ConfigError && /plugin "exploder" config\(\) failed: kaboom/.test(e.message),
    );

    const badResolved = makeTempApp({
      'bake.config.mjs': `
        export default {
          targets: ['web'],
          plugins: [{ name: 'after', configResolved() { throw new Error('post-boom'); } }],
        };
      `,
    });
    await assert.rejects(
      () => loadBakeConfig(badResolved),
      (e: unknown) => e instanceof ConfigError && /plugin "after" configResolved\(\) failed: post-boom/.test(e.message),
    );
  });

  test('loads legacy config filename and emits a rename notice to stderr', async () => {
    const root = makeTempApp({ 'oct.config.mjs': "export default { targets: ['web'] };\n" }); // bake-legacy-name
    const origError = console.error;
    const errors: string[] = [];
    console.error = (...args: unknown[]) => errors.push(args.join(' '));
    try {
      const loaded = await loadBakeConfig(root);
      assert.ok(loaded);
      assert.equal(loaded.name, 'oct.config.mjs'); // bake-legacy-name
      assert.ok(errors.some((m) => /rename to bake\.config\.mjs/.test(m)));
    } finally {
      console.error = origError;
    }
  });
});
