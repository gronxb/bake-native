// pnpm exec vitest run packages/testing/src/windows/options.test.ts
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { checkOptions, launchArguments, launchPlan, linkArguments } from './options.ts';

describe('options', () => {
  test('exe is required; the rest has defaults', () => {
    expect(checkOptions({ exe: 'a.exe' })).toEqual({
      exe: 'a.exe',
      args: [],
      env: {},
      ready: 'content',
      platform: 'windows',
      launchTimeoutMs: 30000,
    });
    const all = {
      exe: 'a.exe',
      probe: 'p.exe',
      args: ['--x'],
      env: { A: '1' },
      ready: 'window',
      platform: 'windows-parity5',
      launchTimeoutMs: 5,
    };
    expect(checkOptions(all)).toEqual(all);
    for (const options of [undefined, null, 'a.exe', [], {}, { exe: '' }, { exe: 1 }])
      expect(() => checkOptions(options as any), JSON.stringify(options)).toThrow(TypeError);
  });

  test('a wrong option fails closed', () => {
    expect(() => checkOptions({ exe: 'a.exe', probe: '' })).toThrow(/probe must be/);
    expect(() => checkOptions({ exe: 'a.exe', args: '--x' })).toThrow(/args must be a list of strings/);
    expect(() => checkOptions({ exe: 'a.exe', args: ['--width', 402] })).toThrow(/args must be/);
    expect(() => checkOptions({ exe: 'a.exe', env: { A: 1 } })).toThrow(/env must be/);
    expect(() => checkOptions({ exe: 'a.exe', launchTimeoutMs: 0 })).toThrow(/launchTimeoutMs must be/);
  });

  test('ready is content or window; the readiness of the engine this one replaced is refused by name', () => {
    expect(checkOptions({ exe: 'a.exe', ready: 'content' }).ready).toBe('content');
    expect(checkOptions({ exe: 'a.exe', ready: 'window' }).ready).toBe('window');
    for (const ready of ['inspect', 'hidden-window', '', { file: 'ready' }, null, 1])
      expect(() => checkOptions({ exe: 'a.exe', ready }), JSON.stringify(ready)).toThrow(
        /ready must be one of content, window, not /,
      );
  });

  test('platform is windows, or windows-<leg> for a target only the tests of that leg run on', () => {
    for (const platform of ['windows', 'windows-parity5', 'windows-a11y', 'windows-first-frame'])
      expect(checkOptions({ exe: 'a.exe', platform }).platform, platform).toBe(platform);
    // A label is not another engine's platform, and `platforms: [...]` in a test matches it exactly.
    for (const platform of ['ios', 'web', 'Windows', 'windows-', 'windows_a11y', 'windows-A11y', '', 1, null])
      expect(() => checkOptions({ exe: 'a.exe', platform }), JSON.stringify(platform)).toThrow(
        /platform must be windows, or windows-<leg> in lower case, not /,
      );
  });

  test('an unknown option fails closed and says what the engine takes', () => {
    // Options of the engine this one replaced: a config that still passes one must not load.
    for (const dead of ['tree', 'input', 'launch', 'driven', 'tapOffset'])
      expect(() => checkOptions({ exe: 'a.exe', [dead]: 'x' }), dead).toThrow(
        `unknown option ${dead} (it takes exe, probe, args, env, ready, platform, launchTimeoutMs)`,
      );
    expect(() => checkOptions({ exe: 'a.exe', tree: 'uia', input: 'post' })).toThrow(/unknown option tree, input /);
  });

  test("the options are copied: a later change to the caller's list does not reach a launch", () => {
    const args = ['--a'];
    const env = { A: '1' };
    const checked = checkOptions({ exe: 'a.exe', args, env });
    args.push('--b');
    env.A = '2';
    expect(checked).toMatchObject({ args: ['--a'], env: { A: '1' } });
  });
});

describe('the launch plan', () => {
  const root = resolve('/project');

  test('the exe runs with the arguments as given, the probe from next to it', () => {
    const plan = launchPlan(
      { exe: '.out/app.exe', args: ['--args-file', 'launch.json', '--width', '402'], env: { B: 'option', C: 'c' } },
      root,
      { A: 'worker', B: 'worker', GONE: undefined },
    );
    expect(plan).toEqual({
      exe: resolve(root, '.out/app.exe'),
      probe: resolve(root, '.out/bakenative-win-probe.exe'),
      args: ['--args-file', 'launch.json', '--width', '402'],
      env: { A: 'worker', B: 'option', C: 'c' },
      ready: 'content',
      launchTimeoutMs: 30000,
    });
  });

  test('an absolute exe stays where it is, and a probe of its own is against the project root', () => {
    const absolute = resolve('/elsewhere/app.exe');
    expect(launchPlan({ exe: absolute, probe: 'tools/probe.exe', ready: 'window' }, root)).toMatchObject({
      exe: absolute,
      probe: resolve(root, 'tools/probe.exe'),
      env: {},
      ready: 'window',
    });
    expect(launchPlan({ exe: absolute }, root).probe).toBe(resolve('/elsewhere/bakenative-win-probe.exe'));
  });
});

describe('a link as arguments', () => {
  test("the query's entries are the arguments, in the link's order", () => {
    expect(linkArguments('bake-parity5://cell?bundle=C%3A%5Cout%5Cdist&size=390x844&scheme=light')).toEqual([
      '--bundle',
      'C:\\out\\dist',
      '--size',
      '390x844',
      '--scheme',
      'light',
    ]);
  });

  test('an entry with no value is a flag', () => {
    expect(linkArguments('bake-parity5://cell?inner-scroll=&out=raw&external-capture')).toEqual([
      '--inner-scroll',
      '--out',
      'raw',
      '--external-capture',
    ]);
  });

  test('values arrive decoded, and a repeated name is passed each time', () => {
    expect(linkArguments('app://open?actions=tap%3ASave%2Ctype%3Ahi+there&font=a&font=b')).toEqual([
      '--actions',
      'tap:Save,type:hi there',
      '--font',
      'a',
      '--font',
      'b',
    ]);
  });

  test('a link with no query adds nothing: what comes before the query only names the launch', () => {
    expect(linkArguments('app://cell')).toEqual([]);
    expect(linkArguments('app://a11y/variant')).toEqual([]);
  });

  test('what is not a link, or names no argument, is refused', () => {
    expect(() => linkArguments('cell?size=1x1')).toThrow(expect.objectContaining({ code: 'INVALID_STATE' }));
    expect(() => linkArguments('app://cell?=390x844')).toThrow(/a query entry without a name is no argument/);
    expect(() => linkArguments('file:///C:/app.exe?x=1')).toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
    expect(() => linkArguments('javascript:alert(1)?x=1')).toThrow(expect.objectContaining({ code: 'POLICY_DENIED' }));
  });

  test("a launch's arguments are the options' and then the link's", () => {
    expect(launchArguments(['--font', 'inter.ttf'])).toEqual(['--font', 'inter.ttf']);
    expect(launchArguments(['--font', 'inter.ttf'], 'app://cell?size=390x844&hold')).toEqual([
      '--font',
      'inter.ttf',
      '--size',
      '390x844',
      '--hold',
    ]);
    const args = ['--a'];
    expect(launchArguments(args)).not.toBe(args);
  });
});
