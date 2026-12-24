import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type MobileContext, iosDestination, mobileHostPlan } from './mobile-host.ts';

const mac: MobileContext = {
  repo: '/Users/dev/bake',
  node: '/usr/local/bin/node',
  path: posix,
  hostOs: 'darwin',
  env: {},
};
const pc: MobileContext = {
  repo: 'C:\\src\\bake',
  node: 'C:\\Program Files\\nodejs\\node.exe',
  path: win32,
  hostOs: 'win32',
  env: {},
};
const all = { skipHost: false, skipBundles: false, onlyBundles: [] };

describe('the ios host', () => {
  it('bundles the catalog with build-octane.sh, builds the Rust core, generates the project, then the Debug app for the simulator', () => {
    const { plan, problems } = mobileHostPlan('ios', all, mac);
    expect(problems).toEqual([]);
    expect(plan.steps).toEqual([
      {
        id: 'build-octane.sh',
        command: 'sh',
        args: ['/Users/dev/bake/examples/ios-brownfield/build-octane.sh'],
        cwd: '/Users/dev/bake',
      },
      {
        id: 'build-rust-apple.sh',
        command: 'sh',
        args: ['/Users/dev/bake/tools/build-rust-apple.sh'],
        cwd: '/Users/dev/bake',
      },
      { id: 'xcodegen', command: 'xcodegen', args: ['generate'], cwd: '/Users/dev/bake/examples/ios-brownfield' },
      {
        id: 'xcodebuild',
        command: 'xcodebuild',
        args: [
          '-quiet',
          '-project',
          '/Users/dev/bake/examples/ios-brownfield/iOSBrownfield.xcodeproj',
          '-scheme',
          'iOSBrownfield',
          '-configuration',
          'Debug',
          '-destination',
          'generic/platform=iOS Simulator',
          '-derivedDataPath',
          '/Users/dev/bake/tests/e2e/.out/ios-build',
          'build',
        ],
        cwd: '/Users/dev/bake',
      },
    ]);
    expect(plan.artifact).toEqual({
      path: '/Users/dev/bake/tests/e2e/.out/ios-build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app',
    });
  });

  it('builds for the one simulator of E2E_IOS_DEVICE, and for any when sessions are leased', () => {
    expect(iosDestination({})).toBe('generic/platform=iOS Simulator');
    expect(iosDestination({ E2E_IOS_DEVICE: ' ABCD-1234 ' })).toBe('platform=iOS Simulator,id=ABCD-1234');
    expect(iosDestination({ E2E_IOS_DEVICE: 'A,B' })).toBe('generic/platform=iOS Simulator');
    expect(iosDestination({ E2E_IOS_DEVICE: 'ABCD', E2E_IOS_CLOUD_SESSIONS: 's1' })).toBe(
      'generic/platform=iOS Simulator',
    );
  });

  it('builds and names the Release app for E2E_IOS_CONFIGURATION=Release', () => {
    const { plan } = mobileHostPlan('ios', all, { ...mac, env: { E2E_IOS_CONFIGURATION: 'Release' } });
    const args = plan.steps.at(-1)!.args;
    expect(args[args.indexOf('-configuration') + 1]).toBe('Release');
    expect(args).toContain('SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG');
    expect(plan.artifact?.path).toMatch(/\/Release-iphonesimulator\/iOSBrownfield\.app$/);
  });

  it('--skip-bundles reuses the bundles in the app, --skip-host builds only them', () => {
    expect(mobileHostPlan('ios', { ...all, skipBundles: true }, mac).plan.steps.map((s) => s.id)).toEqual([
      'build-rust-apple.sh',
      'xcodegen',
      'xcodebuild',
    ]);
    const bundles = mobileHostPlan('ios', { ...all, skipHost: true }, mac).plan;
    expect(bundles.steps.map((s) => s.id)).toEqual(['build-octane.sh']);
    expect(bundles.artifact).toBeUndefined();
  });

  it('is a one-line problem anywhere but macOS', () => {
    expect(mobileHostPlan('ios', all, pc).problems).toEqual([
      'ios: the Brownfield host builds on macOS only (xcodebuild; this machine is win32)',
    ]);
  });

  it('cannot build part of the catalog', () => {
    expect(mobileHostPlan('ios', { ...all, onlyBundles: ['router'] }, mac).problems).toEqual([
      'ios: --only is not supported: build-octane.sh always builds every catalog bundle (--skip-bundles reuses the ones in examples/ios-brownfield/App)',
    ]);
  });
});

describe('the android host', () => {
  it('is make.ts with the e2e rows and no device, on any machine', () => {
    const { plan, problems } = mobileHostPlan('android', all, pc);
    expect(problems).toEqual([]);
    expect(plan.steps).toEqual([
      {
        id: 'make.ts',
        command: 'C:\\Program Files\\nodejs\\node.exe',
        args: ['C:\\src\\bake\\examples\\android-brownfield\\make.ts', '--e2e', '--no-run'],
        cwd: 'C:\\src\\bake',
      },
    ]);
    expect(plan.artifact).toEqual({
      path: 'C:\\src\\bake\\examples\\android-brownfield\\app\\build\\outputs\\apk\\release',
      suffix: '.apk',
    });
  });

  it('passes on the ABIs, the bundle names of --only and --skip-bundles', () => {
    const { plan } = mobileHostPlan(
      'android',
      { skipHost: false, skipBundles: true, onlyBundles: ['router', 'app'], abis: 'arm64-v8a,x86_64' },
      mac,
    );
    expect(plan.steps[0].args).toEqual([
      '/Users/dev/bake/examples/android-brownfield/make.ts',
      '--e2e',
      '--no-run',
      '--skip-bundles',
      '--only',
      'router,app',
      '--abis',
      'arm64-v8a,x86_64',
    ]);
  });

  it('--skip-host stops make.ts after the bundles: no APK to install', () => {
    const { plan } = mobileHostPlan('android', { ...all, skipHost: true }, mac);
    expect(plan.steps[0].args.slice(1)).toEqual(['--e2e', '--bundles-only']);
    expect(plan.artifact).toBeUndefined();
  });
});
