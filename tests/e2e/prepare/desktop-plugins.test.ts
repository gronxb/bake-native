import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BundleResult } from './bundles.ts';
import { type PluginDeps, stageDesktopPlugins } from './desktop-plugins.ts';
import type { BundleStep, BundleTarget } from './plan.ts';

const step = (example: string, target: BundleTarget): BundleStep => ({
  id: `${target} ${example}`,
  example,
  target,
  root: `/repo/${example}`,
  outDir: `/repo/${example}/dist/${target}`,
  artifact: `/repo/${example}/dist/${target}/app.hbc`,
  stamp: `/repo/tests/e2e/.out/prepare/${target}/${example}.json`,
  command: 'node',
  args: [],
});

const result = (example: string, target: BundleTarget, status: BundleResult['status']): BundleResult => ({
  step: step(example, target),
  status,
  ms: 0,
  detail: '',
});

function disk(files: string[], plugins: Record<string, string[] | Error>) {
  const present = new Set(files);
  const calls: string[] = [];
  const deps: PluginDeps = {
    build: (root, target) => {
      calls.push(`build ${root} ${target}`);
      const modules = plugins[root];
      if (modules instanceof Error) throw modules;
      return modules ? { pluginPath: `${root}/.bake/native/${target}/plugin/lib`, modules, cached: false } : null;
    },
    exists: (path) => present.has(path),
    copy: (from, to) => {
      calls.push(`copy ${from} -> ${to}`);
      present.add(to);
    },
    remove: (path) => {
      calls.push(`remove ${path}`);
      present.delete(path);
    },
    log: () => {},
    path: posix,
  };
  return { deps, calls, present };
}

describe('stageDesktopPlugins', () => {
  it('puts the plugin of an app with desktop modules in its bundle directory, under the host’s file name', () => {
    const { deps, calls } = disk([], { '/repo/tests/registry-modules': ['Clipboard', 'Haptics'] });
    const out = stageDesktopPlugins(
      [result('tests/registry-modules', 'mac', 'built'), result('examples/router', 'mac', 'kept')],
      deps,
    );
    expect(out).toEqual([
      {
        example: 'tests/registry-modules',
        plugin: '/repo/tests/registry-modules/dist/mac/libBakeAppModules.dylib',
      },
    ]);
    expect(calls).toEqual([
      'build /repo/tests/registry-modules mac',
      'copy /repo/tests/registry-modules/.bake/native/mac/plugin/lib -> /repo/tests/registry-modules/dist/mac/libBakeAppModules.dylib',
      'build /repo/examples/router mac',
    ]);
  });

  it('names the Windows plugin as the Windows host loads it', () => {
    const { deps } = disk([], { '/repo/tests/registry-modules': ['Haptics'] });
    const [staged] = stageDesktopPlugins([result('tests/registry-modules', 'windows', 'kept')], deps);
    expect(staged?.plugin).toBe('/repo/tests/registry-modules/dist/windows/bake_app_modules.dll');
  });

  it('removes a plugin a bundle no longer needs, and leaves failed bundles and the web alone', () => {
    const stale = '/repo/examples/router/dist/mac/libBakeAppModules.dylib';
    const { deps, calls, present } = disk([stale], {});
    stageDesktopPlugins(
      [result('examples/router', 'mac', 'kept'), result('examples/app', 'mac', 'failed'), result('examples/app', 'web', 'built')],
      deps,
    );
    expect(calls).toEqual(['build /repo/examples/router mac', `remove ${stale}`]);
    expect(present.has(stale)).toBe(false);
  });

  it('reports a plugin that does not build and goes on with the others', () => {
    const { deps } = disk([], { '/repo/a': new Error('swiftc failed'), '/repo/b': ['Haptics'] });
    const out = stageDesktopPlugins([result('a', 'mac', 'built'), result('b', 'mac', 'built')], deps);
    expect(out).toEqual([
      { example: 'a', plugin: null, error: 'swiftc failed' },
      { example: 'b', plugin: '/repo/b/dist/mac/libBakeAppModules.dylib' },
    ]);
  });
});
