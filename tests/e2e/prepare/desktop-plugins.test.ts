import { readFileSync } from 'node:fs';
import { join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
// The CLI's dependency, from its sources (tests/e2e does not depend on it).
import { appModules, appViewModules } from '../../../packages/codegen/src/index.ts';
import { describe, expect, it } from 'vitest';
import { inspectDesktopCustomRequirements } from '../../../packages/cli/src/desktop-host-plan.ts';
import {
  MAC_DESKTOP_PLUGIN_FILE,
  WINDOWS_DESKTOP_PLUGIN_FILE,
  resolveDesktopPluginUnits,
} from '../../../packages/cli/src/desktop-plugin-build.ts';
import {
  type PluginCli,
  type PluginOutcome,
  PLUGIN_FILE,
  RESULT_MARK,
  decidePlugin,
  type InstallDeps,
  installPlugin,
  parseOutcome,
  planPlugins,
  pluginDecision,
  pluginLine,
  resultLine,
} from './desktop-plugins.ts';
import { type CatalogRow, planBundles } from './plan.ts';

const repo = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

const ROWS: CatalogRow[] = [
  { id: 'app', renderer: 'octane', example: 'examples/app', bundle: 'app' },
  { id: 'registry-modules', renderer: 'octane', example: 'tests/registry-modules', bundle: 'registry-modules' },
  { id: 'relay', renderer: 'octane', example: 'examples/codex-relay', bundle: 'relay' },
];

describe('planPlugins', () => {
  const ctx = { repo: '/repo', node: '/bin/node', path: posix };
  const bundles = (platform: 'macos' | 'windows' | 'web') => planBundles(platform, ROWS, [], ctx).bundles;

  it('checks the desktop bundles whose example has a native/ folder', () => {
    const has = new Set(['/repo/tests/registry-modules/native', '/repo/examples/codex-relay/native']);
    const steps = planPlugins(bundles('windows'), ctx, (path) => has.has(path));
    expect(steps.map((step) => step.id)).toEqual([
      'plugin windows tests/registry-modules',
      'plugin windows examples/codex-relay',
    ]);
    expect(steps[0]).toMatchObject({
      example: 'tests/registry-modules',
      target: 'windows',
      root: '/repo/tests/registry-modules',
      bundleDir: '/repo/tests/registry-modules/dist/windows',
      installed: '/repo/tests/registry-modules/dist/windows/bake_app_modules.dll',
      command: '/bin/node',
      cwd: '/repo',
    });
    // The CLI's sources run untranspiled: the job needs the type transform.
    expect(steps[0].args).toEqual([
      '--experimental-transform-types',
      '--disable-warning=ExperimentalWarning',
      '/repo/tests/e2e/prepare/desktop-plugin-job.ts',
      '--root',
      '/repo/tests/registry-modules',
      '--target',
      'windows',
      '--bundle',
      '/repo/tests/registry-modules/dist/windows',
    ]);
  });

  it('puts a mac plugin beside the mac bundle as the dylib', () => {
    const steps = planPlugins(bundles('macos'), ctx, (path) => path === '/repo/examples/app/native');
    expect(steps.map((step) => [step.id, step.installed])).toEqual([
      ['plugin mac examples/app', '/repo/examples/app/dist/mac/libBakeAppModules.dylib'],
    ]);
  });

  it('checks a bundle that has a plugin from an earlier prepare, so a stale one is removed', () => {
    const stale = '/repo/examples/app/dist/windows/bake_app_modules.dll';
    expect(planPlugins(bundles('windows'), ctx, (path) => path === stale).map((step) => step.id)).toEqual([
      'plugin windows examples/app',
    ]);
  });

  it('leaves a bundle that failed to build, and its plugin, alone', () => {
    const stale = '/repo/examples/app/dist/mac/libBakeAppModules.dylib';
    const has = new Set([stale, '/repo/tests/registry-modules/native']);
    const steps = planPlugins(bundles('macos'), ctx, (path) => has.has(path), ['mac examples/app']);
    expect(steps.map((step) => step.id)).toEqual(['plugin mac tests/registry-modules']);
  });

  it('plans nothing for web bundles or examples without native modules', () => {
    expect(planPlugins(bundles('web'), ctx, () => true)).toEqual([]);
    expect(planPlugins(bundles('windows'), ctx, () => false)).toEqual([]);
  });

  it('builds Windows paths with the Windows path flavour', () => {
    const win = { repo: 'C:\\src\\bake', node: 'node.exe', path: win32 };
    const [step] = planPlugins(planBundles('windows', ROWS.slice(0, 1), [], win).bundles, win, () => true);
    expect(step.installed).toBe('C:\\src\\bake\\examples\\app\\dist\\windows\\bake_app_modules.dll');
    expect(step.args[2]).toBe('C:\\src\\bake\\tests\\e2e\\prepare\\desktop-plugin-job.ts');
  });
});

describe('PLUGIN_FILE', () => {
  it('names the files the CLI builds and the host loads', () => {
    expect(PLUGIN_FILE).toEqual({ mac: MAC_DESKTOP_PLUGIN_FILE, windows: WINDOWS_DESKTOP_PLUGIN_FILE });
  });
});

describe('pluginDecision', () => {
  const none = { pluginModules: [], unimplementedModules: [], customViews: [], hasIntl: false };

  it('compiles the plugin modules, sorted, and reports nothing missing', () => {
    expect(pluginDecision({ ...none, pluginModules: ['Sqlite', 'AppInfo'] }, 'windows')).toEqual({
      modules: ['AppInfo', 'Sqlite'],
      gaps: [],
    });
  });

  it('reports what the stock host cannot run even with a plugin', () => {
    const decision = pluginDecision(
      { pluginModules: [], unimplementedModules: ['Haptics'], customViews: ['Map'], hasIntl: true },
      'windows',
    );
    expect(decision.modules).toEqual([]);
    expect(decision.gaps).toEqual([
      'modules without a windows plugin implementation: Haptics',
      'custom desktop views: Map',
      'the FormatJS Intl library (not loaded by the E2E launch)',
    ]);
  });
});

describe('decidePlugin with the CLI', () => {
  const cli: PluginCli = {
    resolveDesktopPluginUnits,
    inspectDesktopCustomRequirements: inspectDesktopCustomRequirements as PluginCli['inspectDesktopCustomRequirements'],
    appModules,
    appViewModules,
    readText: (file) => readFileSync(file, 'utf8'),
    join,
  };
  const root = join(repo, 'tests', 'registry-modules');
  const manifest = (requires: object) => ({ requires });
  // What tests/registry-modules has in native/ for Windows, called or not: an update could not bring one later.
  // Its Clipboard and Share stay out, because the host answers every member of them. Linking has more members.
  const INSTALLED = [
    'ActivityResult',
    'AppInfo',
    'Audio',
    'Biometrics',
    'Crypto',
    'FileSystem',
    'Hinge',
    'Lifecycle',
    'Linking',
    'Location',
    'Network',
    'Notifications',
    'Permissions',
    'ScreenUtils',
    'SecureStorage',
    'Sqlite',
    'StoreReview',
  ];

  it('leaves the host built-ins to the host and compiles the rest the example has installed', () => {
    const decision = decidePlugin(
      cli,
      root,
      'windows',
      manifest({ nativeModules: ['AppInfo', 'Clipboard', 'Share'], optionalNativeModules: ['Sqlite'] }),
    );
    expect(decision).toEqual({ modules: INSTALLED, gaps: [] });
  });

  it('compiles the example’s Linking, which has members the host does not have, called or not', () => {
    const native = { 'Linking.openSettings': 'x', 'Clipboard.getString': 'y' };
    for (const requires of [{ nativeModules: ['Linking'], native }, { nativeModules: ['Linking'] }, {}])
      expect(decidePlugin(cli, root, 'windows', manifest(requires)).modules).toEqual(INSTALLED);
  });

  it('needs no plugin for an example without native modules of its own', () => {
    const bare = join(repo, 'examples', 'app');
    for (const target of ['windows', 'mac'] as const)
      expect(decidePlugin(cli, bare, target, manifest({ nativeModules: ['Clipboard', 'Storage'] }))).toEqual({
        modules: [],
        gaps: [],
      });
  });

  it('reports a required module the example has no Windows implementation of', () => {
    const decision = decidePlugin(cli, root, 'windows', manifest({ nativeModules: ['Haptics', 'AppInfo'] }));
    expect(decision).toEqual({
      modules: INSTALLED,
      gaps: ['modules without a windows plugin implementation: Haptics'],
    });
  });

  it('compiles that module on macOS, where the example implements it in Swift', () => {
    expect(decidePlugin(cli, root, 'mac', manifest({ nativeModules: ['Haptics'] }))).toEqual({
      modules: [...INSTALLED, 'Haptics'].sort(),
      gaps: [],
    });
  });
});

describe('installPlugin', () => {
  const installed = '/repo/tests/registry-modules/dist/mac/libBakeAppModules.dylib';
  const lib = '/repo/tests/registry-modules/.bake/native/mac/plugin/lib';

  function disk(files: string[], build: (modules: string[]) => ReturnType<InstallDeps['build']>) {
    const present = new Set(files);
    const calls: string[] = [];
    const deps: InstallDeps = {
      build: (modules) => {
        calls.push(`build ${modules.join(',')}`);
        return build(modules);
      },
      exists: (path) => present.has(path),
      same: () => true,
      copy: (from, to) => {
        calls.push(`copy ${from} -> ${to}`);
        present.add(to);
      },
      remove: (path) => {
        calls.push(`remove ${path}`);
        present.delete(path);
      },
    };
    return { deps, calls, present };
  }
  const builds = (cached: boolean) => (modules: string[]) => ({ pluginPath: lib, modules, cached });

  it('puts the plugin of a bundle that needs one beside its files, under the host’s file name', () => {
    const { deps, calls } = disk([], builds(false));
    expect(installPlugin({ modules: ['Clipboard', 'Haptics'], gaps: [] }, installed, deps)).toEqual({
      status: 'built',
      modules: ['Clipboard', 'Haptics'],
      gaps: [],
      plugin: installed,
    });
    expect(calls).toEqual(['build Clipboard,Haptics', `copy ${lib} -> ${installed}`]);
  });

  it('keeps a plugin that is up to date, and replaces one that is not', () => {
    const { deps, calls } = disk([installed], builds(true));
    expect(installPlugin({ modules: ['Haptics'], gaps: [] }, installed, deps).status).toBe('kept');
    expect(calls).toEqual(['build Haptics']);
    const stale = disk([installed], builds(true));
    stale.deps.same = () => false;
    expect(installPlugin({ modules: ['Haptics'], gaps: [] }, installed, stale.deps).status).toBe('built');
    expect(stale.calls).toEqual(['build Haptics', `copy ${lib} -> ${installed}`]);
  });

  it('removes a plugin a bundle no longer needs', () => {
    const { deps, calls, present } = disk([installed], builds(false));
    expect(installPlugin({ modules: [], gaps: ['custom desktop views: Map'] }, installed, deps)).toEqual({
      status: 'none',
      gaps: ['custom desktop views: Map'],
      removed: true,
    });
    expect(calls).toEqual([`remove ${installed}`]);
    expect(present.has(installed)).toBe(false);
    expect(installPlugin({ modules: [], gaps: [] }, installed, deps)).toEqual({
      status: 'none',
      gaps: [],
      removed: false,
    });
  });

  it('reports a plugin that does not build, with the end of the compiler output', () => {
    const { deps, present } = disk([], () => {
      throw new Error('swiftc failed');
    });
    expect(installPlugin({ modules: ['Haptics'], gaps: [] }, installed, deps)).toEqual({
      status: 'failed',
      error: 'swiftc failed',
    });
    expect(present.size).toBe(0);
    expect(installPlugin({ modules: ['Haptics'], gaps: [] }, installed, disk([], () => null).deps)).toEqual({
      status: 'failed',
      error: 'the CLI built no plugin for Haptics',
    });
  });
});

describe('the job result', () => {
  const built: PluginOutcome = { status: 'built', modules: ['AppInfo'], gaps: [], plugin: '/b/bake_app_modules.dll' };

  it('is read back from the last marked line of the output', () => {
    const output = `   Compiling serde\n${resultLine({ status: 'none', gaps: [], removed: false })}\n${resultLine(built)}\n`;
    expect(parseOutcome(output, 0)).toEqual(built);
  });

  it('is a failure with the end of the output when the job printed none', () => {
    const outcome = parseOutcome('boom\nTypeError: x is not a function\n', 1);
    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.error).toBe(
      'boom\nTypeError: x is not a function\nthe plugin job exited 1 without a result',
    );
    expect(parseOutcome('', null, 'stopped after 600 s')).toEqual({ status: 'failed', error: 'stopped after 600 s' });
  });

  it('is a failure when the job exited non-zero after a good result, or printed broken JSON', () => {
    expect(parseOutcome(resultLine(built), 1).status).toBe('failed');
    expect(parseOutcome(`${RESULT_MARK}{oops`, 0).status).toBe('failed');
  });

  it('keeps a reported failure as the job reported it', () => {
    const failed: PluginOutcome = { status: 'failed', error: 'cargo exited with 101' };
    expect(parseOutcome(resultLine(failed), 1)).toEqual(failed);
  });
});

describe('pluginLine', () => {
  const step = { id: 'plugin windows tests/registry-modules' };

  it('names the modules of a built or kept plugin', () => {
    expect(pluginLine(step, { status: 'built', modules: ['AppInfo', 'Sqlite'], gaps: [], plugin: 'p' }, 18_200)).toBe(
      '✓ plugin windows tests/registry-modules 18.2s (AppInfo, Sqlite)',
    );
    expect(
      pluginLine(step, { status: 'kept', modules: ['AppInfo'], gaps: ['custom desktop views: Map'], plugin: 'p' }, 900),
    ).toBe('· plugin windows tests/registry-modules up to date (AppInfo)\n    ! custom desktop views: Map');
  });

  it('says when no plugin is needed and when an earlier one was removed', () => {
    expect(pluginLine(step, { status: 'none', gaps: [], removed: true }, 0)).toBe(
      '· plugin windows tests/registry-modules: no plugin needed (removed the earlier one)',
    );
  });

  it('indents the reason of a failure under it', () => {
    expect(pluginLine(step, { status: 'failed', error: 'a\nb' }, 1500)).toBe(
      '✗ plugin windows tests/registry-modules 1.5s\n    a\n    b',
    );
  });
});
