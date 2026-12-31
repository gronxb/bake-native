import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  describeInstalledApp,
  installedConfiguration,
  iosAppPath,
  iosBuildArguments,
  iosConfiguration,
  iosHooksConfiguration,
} from './ios-configuration.ts';

const asks = (value: string) => ({ E2E_IOS_CONFIGURATION: value });

describe('the configuration of the iOS app', () => {
  it('is Debug unless the variable names another one, and nothing else', () => {
    expect(iosConfiguration({})).toBe('Debug');
    expect(iosConfiguration(asks(' '))).toBe('Debug');
    expect(iosConfiguration(asks('Optimized'))).toBe('Optimized');
    expect(iosConfiguration(asks('Release'))).toBe('Release');
    for (const wrong of ['release', 'toString'])
      expect(() => iosConfiguration(asks(wrong))).toThrow('use Debug, Optimized or Release');
  });

  it('refuses Release for a run that needs the test hooks', () => {
    expect(() => iosHooksConfiguration(asks('Release'))).toThrow('Use Optimized');
    expect(iosHooksConfiguration(asks('Optimized'))).toBe('Optimized');
    expect(iosHooksConfiguration({})).toBe('Debug');
  });

  it('defines DEBUG in the Optimized build only', () => {
    expect(iosBuildArguments('/out', 'Debug')).toEqual(['-configuration', 'Debug', '-derivedDataPath', '/out']);
    expect(iosBuildArguments('/out', 'Release')).toEqual(['-configuration', 'Release', '-derivedDataPath', '/out']);
    expect(iosBuildArguments('/out', 'Optimized')).toEqual([
      '-configuration',
      'Release',
      '-derivedDataPath',
      '/out-optimized',
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG',
    ]);
  });

  it('adds the conditions of the caller', () => {
    const last = (configuration: 'Debug' | 'Optimized') => iosBuildArguments('/out', configuration, ['LINES']).at(-1);
    expect(last('Debug')).toBe('SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) LINES');
    expect(last('Optimized')).toBe('SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG LINES');
  });

  it('gives each one an app of its own', () => {
    const app = (configuration: 'Debug' | 'Optimized' | 'Release') => iosAppPath('/out', configuration, posix.join);
    expect(app('Debug')).toBe('/out/Build/Products/Debug-iphonesimulator/iOSBrownfield.app');
    expect(app('Release')).toBe('/out/Build/Products/Release-iphonesimulator/iOSBrownfield.app');
    expect(app('Optimized')).toBe('/out-optimized/Build/Products/Release-iphonesimulator/iOSBrownfield.app');
  });
});

describe('the installed app', () => {
  it('says its form with its own build settings', () => {
    expect(installedConfiguration('Debug DEBUG BAKE_EMBED\n')).toBe('Debug');
    expect(installedConfiguration('Release  BAKE_EMBED')).toBe('Release');
    expect(installedConfiguration('Release BAKE_EMBED DEBUG')).toBe('Optimized');
    expect(installedConfiguration('')).toBeUndefined();
    expect(installedConfiguration('$(CONFIGURATION)')).toBeUndefined();
  });

  it('is named as the app says it, never as the variable says it', () => {
    expect(describeInstalledApp('Release BAKE_EMBED', asks('Release'))).toBe('Release');
    expect(describeInstalledApp('Release BAKE_EMBED', {})).toBe('Release');
    expect(describeInstalledApp('Release DEBUG', {})).toBe('optimized, DEBUG defined');
    expect(describeInstalledApp('Debug DEBUG', {})).toBe('Debug');
    expect(describeInstalledApp('', {})).toContain('NOT READ');
    expect(describeInstalledApp(undefined, asks('Optimized'))).toBe(
      'not installed yet, this run installs: optimized, DEBUG defined',
    );
  });

  it('stops a run that asks for another form', () => {
    expect(() => describeInstalledApp('Release DEBUG', asks('Release'))).toThrow('optimized, DEBUG defined');
    expect(() => describeInstalledApp('Release', asks('Optimized'))).toThrow('another build of the app (Release)');
    expect(() => describeInstalledApp('Release', asks('Debug'))).toThrow('another build of the app (Release)');
    expect(() => describeInstalledApp('', asks('Release'))).toThrow('does not say how it was built');
  });
});
