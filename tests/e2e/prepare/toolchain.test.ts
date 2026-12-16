import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NATIVE_TOOLS,
  msvcFirst,
  parseEnvLines,
  parseNativeTools,
  pathKey,
  pathWithFirst,
  toolEnvironment,
  toolVariable,
  whereOnPath,
} from './toolchain.ts';

const MSVC = 'D:\\toolchains\\msvc\\VC\\Tools\\MSVC\\14.52\\bin\\Hostx64\\x64';
const GIT = 'C:\\Program Files\\Git\\usr\\bin';
const has =
  (...files: string[]) =>
  (file: string) =>
    files.includes(file);

describe('PATH on Windows', () => {
  it('is found under the name the environment gives it', () => {
    expect(pathKey({ Path: 'a', HOME: 'b' })).toBe('Path');
    expect(pathKey({ PATH: 'a' })).toBe('PATH');
    expect(pathKey({})).toBe('PATH');
  });

  it('finds the first directory that has a file', () => {
    const value = `${GIT};;${MSVC};C:\\other`;
    expect(whereOnPath(value, 'cl.exe', win32, has(`${MSVC}\\cl.exe`, 'C:\\other\\cl.exe'))).toBe(MSVC);
    expect(whereOnPath(value, 'cl.exe', win32, has())).toBeNull();
    expect(whereOnPath('/usr/bin:/opt/bin', 'cc', posix, has('/opt/bin/cc'))).toBe('/opt/bin');
  });

  it('moves a directory to the front once, whatever its case or trailing separator further on', () => {
    expect(pathWithFirst(`${GIT};${MSVC.toUpperCase()}\\;C:\\other`, MSVC, win32)).toBe(`${MSVC};${GIT};C:\\other`);
    expect(pathWithFirst('', MSVC, win32)).toBe(MSVC);
  });

  it('puts MSVC’s tools ahead of Git’s link for cargo', () => {
    const env = { Path: `${GIT};${MSVC};C:\\Windows`, CARGO_TARGET_DIR: 'C:\\t' };
    expect(msvcFirst(env, win32, has(`${MSVC}\\cl.exe`))).toEqual({
      Path: `${MSVC};${GIT};C:\\Windows`,
      CARGO_TARGET_DIR: 'C:\\t',
    });
  });

  it('leaves an environment without cl.exe as it is', () => {
    const env = { Path: `${GIT};C:\\Windows` };
    expect(msvcFirst(env, win32, has())).toBe(env);
  });

  it('reads the lines of `set` as an environment', () => {
    expect(parseEnvLines('Path=C:\\a;C:\\b\r\nFLAGS=-a=b\r\n=C:=C:\\src\r\n\r\nnoise')).toEqual({
      Path: 'C:\\a;C:\\b',
      FLAGS: '-a=b',
    });
  });
});

describe('the native tools', () => {
  it('are named to bake by the CLI’s variables', () => {
    expect(NATIVE_TOOLS.map(toolVariable)).toEqual(['BAKE_CSS_LINT']);
  });

  it('are read from the resolver’s last marked line', () => {
    const stdout = [
      '   Compiling bake-css-lint v0.2.0',
      'prepare-native-tools:{"hermesc":"old","tools":{}}',
      'prepare-native-tools:{"hermesc":"C:\\\\h\\\\hermesc.exe","tools":{"bake-css-lint":"C:\\\\t\\\\lint.exe"}}',
      '',
    ].join('\r\n');
    const found = parseNativeTools(stdout);
    expect(found).toEqual({
      hermesc: 'C:\\h\\hermesc.exe',
      tools: { 'bake-css-lint': 'C:\\t\\lint.exe' },
    });
    expect(toolEnvironment(found!)).toEqual({ BAKE_CSS_LINT: 'C:\\t\\lint.exe' });
  });

  it('are not there when the resolver said nothing usable', () => {
    expect(parseNativeTools('')).toBeNull();
    expect(parseNativeTools('prepare-native-tools:{not json')).toBeNull();
    expect(parseNativeTools('prepare-native-tools:{"tools":{}}')).toBeNull();
  });
});
