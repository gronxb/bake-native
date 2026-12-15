import { describe, expect, it } from 'vitest';
import { defaultJobs, parseArgs, usage } from './args.ts';

const ok = (...argv: string[]) => {
  const parsed = parseArgs(argv, 12);
  if (!parsed.ok) throw new Error(parsed.message ?? 'help');
  return parsed.options;
};
const error = (...argv: string[]) => {
  const parsed = parseArgs(argv, 12);
  return parsed.ok ? null : parsed.message;
};

describe('parseArgs', () => {
  it('reads a platform with the defaults', () => {
    expect(ok('web')).toEqual({
      platform: 'web',
      only: [],
      skipHost: false,
      skipBundles: false,
      jobs: 6,
      force: false,
      list: false,
    });
  });

  it('reads every option, before or after the platform', () => {
    expect(
      ok('--force', 'windows', '--skip-host', '--jobs', '3', '--list', '--only', 'examples/app, react/router'),
    ).toEqual({
      platform: 'windows',
      only: ['examples/app', 'react/router'],
      skipHost: true,
      skipBundles: false,
      jobs: 3,
      force: true,
      list: true,
    });
  });

  it('reads --name=value, repeated --only and the `--` pnpm puts before forwarded arguments', () => {
    expect(ok('--', 'macos', '--only=examples/app', '--only', 'react/router', '--jobs=2')).toMatchObject({
      platform: 'macos',
      only: ['examples/app', 'react/router'],
      jobs: 2,
    });
  });

  it('reads --skip-bundles and the android ABIs', () => {
    expect(ok('android', '--skip-bundles', '--abis', 'arm64-v8a, x86_64')).toMatchObject({
      skipBundles: true,
      abis: 'arm64-v8a,x86_64',
    });
  });

  it('asks for help', () => {
    expect(parseArgs(['--help'], 12)).toEqual({ ok: false, help: true });
    expect(parseArgs(['web', '-h'], 12)).toEqual({ ok: false, help: true });
  });

  it('refuses what it cannot run, in one line', () => {
    expect(error()).toBe('name a platform: web, macos, windows, ios, android');
    expect(error('linux')).toBe('unknown platform linux (web, macos, windows, ios, android)');
    expect(error('web', 'ios')).toBe('one platform at a time (got web and ios)');
    expect(error('web', '--fast')).toBe('unknown option --fast');
    expect(error('web', '--jobs', '0')).toBe('--jobs needs a whole number above 0');
    expect(error('web', '--jobs', '1.5')).toBe('--jobs needs a whole number above 0');
    expect(error('web', '--jobs')).toBe('--jobs needs a whole number above 0');
    expect(error('web', '--only')).toBe('--only needs a list: --only examples/router,react/router');
    expect(error('web', '--only', '--force')).toBe('--only needs a list: --only examples/router,react/router');
    expect(error('android', '--abis=')).toBe('--abis needs a list: --abis arm64-v8a,x86_64');
    expect(error('windows', '--abis', 'x86_64')).toBe('--abis is an android option');
    expect(error('windows', '--skip-host', '--skip-bundles')).toBe(
      '--skip-host with --skip-bundles leaves nothing to build',
    );
    expect(error('web', '--skip-bundles')).toBe('web has no host: --skip-bundles leaves nothing to build');
  });
});

describe('defaultJobs', () => {
  it('is half the cores, between one and six', () => {
    expect([1, 2, 4, 8, 12, 16, 64].map(defaultJobs)).toEqual([1, 1, 2, 4, 6, 6, 6]);
  });
});

describe('usage', () => {
  it('names every platform, every option and the default job count', () => {
    const text = usage(4);
    for (const word of ['web', 'macos', 'windows', 'ios', 'android']) expect(text).toContain(`  ${word} `);
    for (const flag of ['--only', '--skip-host', '--skip-bundles', '--jobs', '--force', '--list', '--abis', '--help'])
      expect(text).toContain(flag);
    expect(text).toContain('(default 4;');
  });
});
