// The permissions of a packaged desktop app. A text in Info.plist, an entitlement and a capability are part of the
// app: an over-the-air update brings JavaScript only and can never add one. So the package has every permission that
// bake.config.ts names, used by today's bundle or not, and says so in BakeNativePackage.json. Signing and installer
// tools are fakes here: nothing is signed, installed or started.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseCheck } from '@bake-native/compiler';
import { describe, expect, test } from 'vitest';
import { loadBakeConfig } from '../cli/config/loader.ts';
import { desktopPackager } from '../cli/desktop-app.ts';
import { tempDir, writeFakeBundle, writeFakeToolchain } from './desktop-app-support.ts';
import { repo } from './native-link-support.ts';

type Desktop = 'mac' | 'windows';
interface Packaged {
  /** By key, the texts of Info.plist. */
  plist: Record<string, string>;
  /** The entitlements that codesign got. */
  entitlements: string;
  /** The AppxManifest.xml that makeappx got. */
  appx: string;
  /** BakeNativePackage.json. */
  pkg: any;
}

const SIGNED = { identity: 'Developer ID Application: Example (TEAM123456)', hardenedRuntime: true, timestamp: true };

/** Packages an app whose config has `permissions` and whose bundle requires `used`. */
async function pack(
  target: Desktop,
  permissions: unknown,
  used: string[] = [],
  /** By name, the values of an own entitlements file; or `local`: no signing. */
  signing: Record<string, boolean> | 'local' = {},
): Promise<Packaged> {
  const root = tempDir('bake-desktop-permissions-');
  const toolchain = join(root, 'toolchain');
  writeFakeToolchain(toolchain, target);
  const settings = { targets: [target], app: { appId: 'com.example.notes', name: 'Notes' }, permissions };
  writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify(settings)};\n`);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'notes', version: '1.0.0', type: 'module' }));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'assets/logo.png'), 'fake-png');
  const own = join(root, 'own.entitlements');
  const keys = Object.entries(signing === 'local' ? {} : signing);
  if (keys.length)
    writeFileSync(own, `<plist><dict>${keys.map(([k, on]) => `<key>${k}</key><${on}/>`).join('\n')}</dict></plist>`);
  const config = (await loadBakeConfig(root))!;
  const found: Partial<Packaged> = {};
  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]!;
  const options = {
    root,
    out: join(root, 'dist'),
    target,
    viewport: '800x600',
    app: {
      appId: 'com.example.notes',
      name: 'Notes',
      window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
    },
    // What the config says about permissions, as `writeMobileApp` gets it.
    permissions: config.permissions,
    macPackage: {
      minimumSystemVersion: '14.0',
      resources: [],
      ...(signing !== 'local' && { signing: { ...SIGNED, ...(keys.length && { entitlements: own }) } }),
    },
    windowsPackage: {
      resources: [],
      msix: {
        publisher: 'CN=Example',
        logo: join(root, 'assets/logo.png'),
        minVersion: '10.0.19041.0',
        maxVersionTested: '10.0.26100.0',
      },
    },
  };
  const run = desktopPackager(options as Parameters<typeof desktopPackager>[0], {
    platform: target === 'mac' ? 'darwin' : 'win32',
    arch: target === 'mac' ? 'arm64' : 'x64',
    env: {},
    toolchainDir: () => toolchain,
    repoCheckout: null,
    exec: ((cmd: string, args: string[]) => {
      if (cmd === 'codesign' && args.includes('--entitlements'))
        found.entitlements = readFileSync(after(args, '--entitlements'), 'utf8');
      if (cmd === 'makeappx') {
        found.appx = readFileSync(join(after(args, '/d'), 'AppxManifest.xml'), 'utf8');
        writeFileSync(after(args, '/p'), 'fake-msix');
      }
      return '';
    }) as any,
  });
  const { output } = await run(writeFakeBundle(join(root, 'dist', target), used.length ? { permissions: used } : {}));
  if (target === 'mac') {
    const plist = readFileSync(join(output, 'Contents/Info.plist'), 'utf8');
    found.plist = Object.fromEntries(
      [...plist.matchAll(/<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>/g)].map(([, key, text]) => [key, text]),
    );
  }
  const pkg = target === 'mac' ? 'Contents/Resources/BakeNativePackage.json' : 'BakeNativePackage.json';
  found.pkg = JSON.parse(readFileSync(join(output, pkg), 'utf8'));
  return found as Packaged;
}

/** Why an update that starts to need `permission` is refused by the installed app. */
function refusals(pkg: any, permission: string): string[] {
  const dir = tempDir('bake-desktop-update-');
  const update = writeFakeBundle(dir, { permissions: [permission] });
  return releaseCheck(JSON.parse(readFileSync(update['manifest.json']!, 'utf8')), pkg).reasons;
}

const NOTE = 'Record a voice note.';

/** The example of the page, as a reader copies it. */
test('the example in the docs loads for all its targets', async () => {
  const page = readFileSync(join(repo, 'docs/content/docs/reference/config-platforms.mdx'), 'utf8');
  const section = page.slice(page.indexOf('[#desktop-permissions]'));
  const code = /```ts title="bake\.config\.ts"\n([\s\S]*?)```/.exec(section)![1]!;
  // A folder for each: Node keeps the first config it loads from one path.
  const load = (config: string) => {
    const root = tempDir('bake-docs-permissions-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'notes', version: '1.0.0', type: 'module' }));
    writeFileSync(join(root, 'bake.config.ts'), config);
    return loadBakeConfig(root);
  };
  const { permissions } = (await load(code))!;
  expect(permissions.iosInfoPlist).toEqual({ NSCameraUsageDescription: 'Scan a receipt.' });
  expect(permissions.androidUsesPermissions).toContain('android.permission.CAMERA');
  expect(permissions.mac).toMatchObject({ infoPlist: { NSCameraUsageDescription: 'Scan a receipt.' } });
  expect(permissions.windows).toMatchObject({ declared: ['camera', 'notifications'], capabilities: ['webcam'] });
  // What the page says about `true`.
  const bare = code.replace("'Scan a receipt.'", 'true').replace("'ios', ", '');
  await expect(load(bare)).rejects.toThrow(/permissions\.camera: macOS requires .*mac: false/);
});

describe('macOS', () => {
  test('Info.plist has the text of a permission that the config names and no code uses yet', async () => {
    const { plist } = await pack('mac', { microphone: NOTE, camera: 'Scan <a> receipt & more.' });
    expect(plist).toMatchObject({
      NSMicrophoneUsageDescription: NOTE,
      NSCameraUsageDescription: 'Scan &lt;a&gt; receipt &amp; more.',
    });
  });

  test('the location has the key that macOS reads, not the one of iOS', async () => {
    const { plist } = await pack('mac', { location: 'Find shops near you.' });
    expect(plist).toHaveProperty('NSLocationUsageDescription', 'Find shops near you.');
    expect(plist).not.toHaveProperty('NSLocationWhenInUseUsageDescription');
  });

  // The hardened runtime closes these resources without the entitlement, whatever Info.plist says.
  test('a signed app has the entitlement of each named permission', async () => {
    const { entitlements } = await pack('mac', { microphone: NOTE, camera: 'Scan it.', location: 'Find shops.' });
    const on = [...entitlements.matchAll(/<key>com\.apple\.security\.([^<]+)<\/key>\s*<true\/>/g)].map(
      ([, key]) => key,
    );
    expect(on.filter((key) => /^(device|personal-information)\./.test(key!)).sort()).toEqual([
      'device.audio-input',
      'device.camera',
      'personal-information.location',
    ]);
  });

  test('an app without permissions gets no text and no entitlement for them', async () => {
    const { plist, entitlements } = await pack('mac', {});
    expect(Object.keys(plist).filter((key) => key.endsWith('UsageDescription'))).toEqual([]);
    expect(entitlements).not.toMatch(/audio-input|device\.camera|personal-information/);
  });

  test('`false` gives no text and no entitlement', async () => {
    const { plist, entitlements } = await pack('mac', { microphone: false });
    expect(plist).not.toHaveProperty('NSMicrophoneUsageDescription');
    expect(entitlements).not.toContain('audio-input');
  });
});

describe('signing on macOS', () => {
  const KEY = 'com.apple.security.device.audio-input';
  test('an app that is only signed for this computer builds, has the text and gets no entitlements', async () => {
    const { plist, entitlements } = await pack('mac', { microphone: NOTE }, [], 'local');
    expect(plist).toHaveProperty('NSMicrophoneUsageDescription', NOTE);
    expect(entitlements).toBeUndefined();
  });

  test('an own entitlements file is used as it is', async () => {
    const { entitlements } = await pack('mac', { microphone: NOTE }, [], { [KEY]: true });
    expect(entitlements).toBe(`<plist><dict><key>${KEY}</key><true/></dict></plist>`);
  });

  test.each([
    ['without the key', { 'com.apple.security.network.client': true }],
    ['with the key set to false', { [KEY]: false }],
  ])('an own file %s stops the packager: file, key and line', async (_, file) => {
    const error = await pack('mac', { microphone: NOTE }, [], file).catch((e: Error) => e.message);
    expect(error).toMatch(/own\.entitlements: .*com\.apple\.security\.device\.audio-input/);
    expect(error).toContain(`<key>${KEY}</key><true/>`);
  });

  test('an own file without the key is fine when the config refuses the permission', async () => {
    await expect(pack('mac', { microphone: false }, [], { [KEY]: false })).resolves.toBeDefined();
  });
});

describe('Windows', () => {
  test('the MSIX declares the capability of each named permission, after the restricted one', async () => {
    const { appx } = await pack('windows', { microphone: NOTE, camera: 'Scan it.', location: 'Find shops.' });
    const names = [...appx.matchAll(/<(?:\w+:)?(?:Device)?Capability Name="([^"]+)" \/>/g)].map(([, name]) => name);
    expect(names[0]).toBe('runFullTrust');
    expect(names.slice(1).sort()).toEqual(['location', 'microphone', 'webcam']);
  });

  test('an app without permissions declares none', async () => {
    const { appx } = await pack('windows', {});
    expect(appx).not.toContain('DeviceCapability');
  });
});

// The whole list: a name too many would let an update pass that the app cannot serve.
describe('the permissions that a package claims', () => {
  const FREE = {
    mac: ['biometrics', 'notifications'],
    windows: ['biometrics', 'bluetooth', 'calendars', 'contacts', 'notifications', 'photos'],
  };
  test.each(['mac', 'windows'] as const)('%s: the named ones and those that need nothing there', async (target) => {
    const claims = async (permissions: object, used: string[] = []) =>
      (await pack(target, permissions, used)).pkg.provides.permissions;
    expect(await claims({})).toEqual(FREE[target]);
    // The first bundle wanted it, and nobody gave it to the app.
    expect(await claims({}, ['microphone'])).toEqual(FREE[target]);
    expect(await claims({ microphone: NOTE })).toEqual([...FREE[target], 'microphone'].sort());
    expect(await claims({ microphone: NOTE, notifications: false })).toEqual(
      [...FREE[target], 'microphone'].filter((name) => name !== 'notifications').sort(),
    );
  });
});

describe.each(['mac', 'windows'] as const)('an update for %s', (target) => {
  test('may start to use a permission that the installed app has', async () => {
    const { pkg } = await pack(target, { microphone: NOTE });
    expect(refusals(pkg, 'microphone')).toEqual([]);
  });

  // The app needs nothing for it, so there is nothing that an installed app can lack.
  test('may start to use one that needs no text and no capability, unless the config says `false`', async () => {
    expect(refusals((await pack(target, {})).pkg, 'notifications')).toEqual([]);
    expect(refusals((await pack(target, { notifications: false })).pkg, 'notifications')).toHaveLength(1);
  });

  test('is refused for one that the installed app lacks', async () => {
    const { pkg } = await pack(target, {});
    expect(refusals(pkg, 'microphone')).toEqual([expect.stringContaining('permission `microphone`')]);
  });
});
