import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeInstalledApp, iosAppPath, iosBuildArguments, iosConfiguration } from './ios-configuration.ts';

const release = { E2E_IOS_CONFIGURATION: 'Release' };

describe('the configuration of the iOS app', () => {
  it('is Debug unless the variable names Release, and nothing else', () => {
    expect(iosConfiguration({})).toBe('Debug');
    expect(iosConfiguration({ E2E_IOS_CONFIGURATION: ' ' })).toBe('Debug');
    expect(iosConfiguration(release)).toBe('Release');
    expect(() => iosConfiguration({ E2E_IOS_CONFIGURATION: 'release' })).toThrow('use Debug or Release');
  });

  it('keeps the test hooks in a Release build', () => {
    expect(iosBuildArguments({})).toEqual(['-configuration', 'Debug']);
    expect(iosBuildArguments(release)).toEqual([
      '-configuration',
      'Release',
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG',
    ]);
  });

  it('adds the conditions of the caller in both', () => {
    expect(iosBuildArguments({}, ['LINES'])[2]).toBe('SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) LINES');
    expect(iosBuildArguments(release, ['LINES'])[2]).toBe(
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG LINES',
    );
  });

  it('is in the path of the app', () => {
    expect(iosAppPath('/out', {}, posix.join)).toBe('/out/Build/Products/Debug-iphonesimulator/iOSBrownfield.app');
    expect(iosAppPath('/out', release, posix.join)).toBe(
      '/out/Build/Products/Release-iphonesimulator/iOSBrownfield.app',
    );
  });
});

describe('the installed app', () => {
  it('is named as the app says it, never as the variable says it', () => {
    expect(describeInstalledApp('Release', release)).toBe('Release');
    expect(describeInstalledApp('Release', {})).toBe('Release');
    expect(describeInstalledApp('Debug', {})).toBe('Debug');
    expect(describeInstalledApp('', {})).toContain('NOT READ');
    expect(describeInstalledApp(undefined, release)).toBe('not installed yet, this run installs a Release build');
  });

  it('stops a run that asks for the other configuration', () => {
    expect(() => describeInstalledApp('Debug', release)).toThrow('has a Debug build of the app');
    expect(() => describeInstalledApp('', release)).toThrow('does not name its configuration');
    expect(() => describeInstalledApp('Release', { E2E_IOS_CONFIGURATION: 'Debug' })).toThrow('has a Release build');
  });
});
