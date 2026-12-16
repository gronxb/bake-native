import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type CatalogRow,
  type PlanContext,
  type Stamp,
  catalogExamples,
  normalizeExample,
  plan,
  planBundles,
  resolveOnly,
  selectRows,
  sourceRoots,
  stampKey,
  staleReason,
} from './plan.ts';

const row = (renderer: string, id: string, example: string, extra: Partial<CatalogRow> = {}): CatalogRow => ({
  id,
  renderer,
  example,
  bundle: id,
  ...extra,
});

const ROWS: CatalogRow[] = [
  row('octane', 'app', 'examples/app'),
  row('octane', 'router', 'examples/router'),
  row('octane', 'order', 'examples/brownfield-embed', { bundle: 'brownfield-embed', gallery: true }),
  row('octane', 'home', 'examples/brownfield-embed', { bundle: 'brownfield-embed' }),
  row('react', 'router', 'examples/router/react'),
  row('react', 'text-onchange', 'tests/text-onchange/react'),
  row('octane', 'padded', 'examples/app'),
];

const windows: PlanContext = {
  repo: 'C:\\src\\bake',
  node: 'C:\\Program Files\\nodejs\\node.exe',
  path: win32,
  hostOs: 'win32',
  env: {},
};
const mac: PlanContext = {
  repo: '/Users/dev/bake',
  node: '/usr/local/bin/node',
  path: posix,
  hostOs: 'darwin',
  env: {},
};
const all = { only: [], skipHost: false, skipBundles: false };

describe('the catalog', () => {
  it('lists each example directory once, in catalog order', () => {
    expect(catalogExamples(ROWS)).toEqual([
      'examples/app',
      'examples/router',
      'examples/brownfield-embed',
      'examples/router/react',
      'tests/text-onchange/react',
    ]);
  });

  it('reads Windows and relative spellings of a directory as the catalog spells it', () => {
    expect(normalizeExample('examples\\router\\react\\')).toBe('examples/router/react');
    expect(normalizeExample(' ./examples/router/ ')).toBe('examples/router');
  });
});

describe('--only', () => {
  it('takes an example directory', () => {
    expect(resolveOnly(ROWS, ['examples/router'])).toEqual({ examples: ['examples/router'], unknown: [] });
  });

  it('takes a scenario screen: the renderer and the row id', () => {
    expect(resolveOnly(ROWS, ['react/router', 'octane/home'])).toEqual({
      examples: ['examples/brownfield-embed', 'examples/router/react'],
      unknown: [],
    });
  });

  it('takes the gallery screen: the row whose bundle draws the photo library', () => {
    expect(resolveOnly(ROWS, ['gallery']).examples).toEqual(['examples/brownfield-embed']);
  });

  it('takes a Windows path', () => {
    expect(resolveOnly(ROWS, ['tests\\text-onchange\\react']).examples).toEqual(['tests/text-onchange/react']);
  });

  it('answers in catalog order, once per example, whatever the order and repeats of the tokens', () => {
    expect(resolveOnly(ROWS, ['react/router', 'examples/app', 'octane/padded', 'octane/app']).examples).toEqual([
      'examples/app',
      'examples/router/react',
    ]);
  });

  it('reports what it does not know and still resolves the rest', () => {
    expect(resolveOnly(ROWS, ['router', 'examples/app', 'vue/router'])).toEqual({
      examples: ['examples/app'],
      unknown: ['router', 'vue/router'],
    });
  });

  it('selects every row of a directory, and one row for a screen', () => {
    expect(selectRows(ROWS, ['examples/brownfield-embed']).rows.map((r) => r.id)).toEqual(['order', 'home']);
    expect(selectRows(ROWS, ['octane/home']).rows.map((r) => r.id)).toEqual(['home']);
  });
});

describe('planBundles', () => {
  it('builds each example with bake build into <example>/dist/<target> (Windows paths)', () => {
    const { bundles, unknown } = planBundles('windows', ROWS, ['react/router'], windows);
    expect(unknown).toEqual([]);
    expect(bundles).toEqual([
      {
        id: 'windows examples/router/react',
        example: 'examples/router/react',
        target: 'windows',
        root: 'C:\\src\\bake\\examples\\router\\react',
        outDir: 'C:\\src\\bake\\examples\\router\\react\\dist\\windows',
        artifact: 'C:\\src\\bake\\examples\\router\\react\\dist\\windows\\app.hbc',
        stamp: 'C:\\src\\bake\\tests\\e2e\\.out\\prepare\\windows\\examples__router__react.json',
        command: 'C:\\Program Files\\nodejs\\node.exe',
        args: [
          'C:\\src\\bake\\packages\\cli\\dist\\bake.js',
          'build',
          '--root',
          'C:\\src\\bake\\examples\\router\\react',
          '--target',
          'windows',
        ],
        cwd: 'C:\\src\\bake',
        env: { NODE_ENV: 'production' },
      },
    ]);
  });

  it('builds each example with bake build into <example>/dist/<target> (POSIX paths)', () => {
    const [bundle] = planBundles('macos', ROWS, ['examples/app'], mac).bundles;
    expect(bundle).toMatchObject({
      id: 'mac examples/app',
      target: 'mac',
      root: '/Users/dev/bake/examples/app',
      outDir: '/Users/dev/bake/examples/app/dist/mac',
      artifact: '/Users/dev/bake/examples/app/dist/mac/app.hbc',
      stamp: '/Users/dev/bake/tests/e2e/.out/prepare/mac/examples__app.json',
      args: [
        '/Users/dev/bake/packages/cli/dist/bake.js',
        'build',
        '--root',
        '/Users/dev/bake/examples/app',
        '--target',
        'mac',
      ],
      cwd: '/Users/dev/bake',
    });
  });

  it('names the web bundle by its index.html', () => {
    const [bundle] = planBundles('web', ROWS, ['examples/app'], mac).bundles;
    expect(bundle.artifact).toBe('/Users/dev/bake/examples/app/dist/web/index.html');
    expect(bundle.args.slice(-2)).toEqual(['--target', 'web']);
  });

  it('plans every example of the catalog without --only', () => {
    expect(planBundles('web', ROWS, [], mac).bundles.map((b) => b.example)).toEqual(catalogExamples(ROWS));
  });
});

describe('plan', () => {
  it('web: the bundles, no host', () => {
    const planned = plan('web', ROWS, all, windows);
    expect(planned.bundles).toHaveLength(5);
    expect(planned.host).toBeUndefined();
    expect(planned.problems).toEqual([]);
  });

  it('windows: the bundles and the desktop host', () => {
    const planned = plan('windows', ROWS, all, windows);
    expect(planned.bundles.map((b) => b.target)).toEqual(Array(5).fill('windows'));
    expect(planned.host).toMatchObject({ kind: 'desktop', platform: 'windows' });
    expect(planned.problems).toEqual([]);
  });

  it('--skip-bundles and --skip-host each leave the other half', () => {
    const hostOnly = plan('windows', ROWS, { ...all, skipBundles: true }, windows);
    expect(hostOnly.bundles).toEqual([]);
    expect(hostOnly.host).toBeDefined();
    const bundlesOnly = plan('windows', ROWS, { ...all, skipHost: true }, windows);
    expect(bundlesOnly.bundles).toHaveLength(5);
    expect(bundlesOnly.host).toBeUndefined();
  });

  it('a desktop host on the wrong machine is a problem, its bundles alone are not', () => {
    expect(plan('macos', ROWS, all, windows).problems).toEqual([
      'macos: the desktop host builds on macOS only (this machine is win32): pass --skip-host for the bundles alone',
    ]);
    expect(plan('windows', ROWS, all, mac).problems).toHaveLength(1);
    expect(plan('macos', ROWS, { ...all, skipHost: true }, windows).problems).toEqual([]);
    expect(plan('macos', ROWS, all, mac).problems).toEqual([]);
  });

  it('an unknown --only token is a problem', () => {
    expect(plan('web', ROWS, { ...all, only: ['nope'] }, mac).problems).toEqual([
      '--only: nope: not a catalog example directory (examples/router) or screen (react/router)',
    ]);
  });

  it('ios and android: no bundles of their own, the Brownfield host build', () => {
    const android = plan('android', ROWS, { ...all, only: ['react/router', 'examples/brownfield-embed'] }, windows);
    expect(android.bundles).toEqual([]);
    expect(android.host).toMatchObject({ kind: 'mobile', platform: 'android' });
    // `--only` reaches make.ts as the catalog's bundle names, once each.
    expect(android.host?.kind === 'mobile' && android.host.steps[0].args).toContain('brownfield-embed,router');
    expect(android.problems).toEqual([]);
    expect(plan('ios', ROWS, all, windows).problems).toEqual([
      'ios: the Brownfield host builds on macOS only (xcodebuild; this machine is win32)',
    ]);
    expect(plan('ios', ROWS, all, mac).problems).toEqual([]);
  });
});

describe('sourceRoots', () => {
  it('names each app directory once (a port shares its original’s), then the shared roots', () => {
    expect(sourceRoots(catalogExamples(ROWS))).toEqual([
      'examples/app',
      'examples/brownfield-embed',
      'examples/router',
      'tests/text-onchange',
      'packages',
      'registry',
      'pnpm-lock.yaml',
    ]);
  });
});

describe('staleReason', () => {
  const command = stampKey({ args: ['bake.js', 'build'], env: { NODE_ENV: 'production' } });
  const stamp: Stamp = { command, inputs: 'abc', startedAt: 1000, finishedAt: 2000 };
  const inputs = { digest: 'abc', newestMs: 900, newestPath: 'examples/app/src/App.tsrx' };
  const fresh = { command, stamp, artifactMtimeMs: 1900, inputs };

  it('keeps a bundle prepare built after every input changed', () => {
    expect(staleReason(fresh)).toBeNull();
  });

  it('builds when there is no output', () => {
    expect(staleReason({ ...fresh, artifactMtimeMs: null })).toBe('no output');
  });

  it('builds an output prepare has no record of', () => {
    expect(staleReason({ ...fresh, stamp: null })).toBe('not built by prepare');
  });

  it('builds when the record is of another command', () => {
    const other = stampKey({ args: ['bake.js', 'build', '--viewport', '1x1'], env: { NODE_ENV: 'production' } });
    expect(staleReason({ ...fresh, stamp: { ...stamp, command: other } })).toBe('built by another command');
  });

  it('builds when the inputs cannot be listed', () => {
    expect(staleReason({ ...fresh, inputs: null })).toBe('the source files could not be listed');
  });

  it('builds when a file was added, removed or renamed (their times may not say so)', () => {
    expect(staleReason({ ...fresh, inputs: { ...inputs, digest: 'abd' } })).toBe('source files were added or removed');
  });

  it('builds when an input is newer than the build’s start, naming it', () => {
    expect(staleReason({ ...fresh, inputs: { ...inputs, newestMs: 1500 } })).toBe('examples/app/src/App.tsrx changed');
  });

  it('builds when an input changed in the millisecond the build started', () => {
    expect(staleReason({ ...fresh, inputs: { ...inputs, newestMs: 1000 } })).toBe('examples/app/src/App.tsrx changed');
    expect(staleReason({ ...fresh, inputs: { ...inputs, newestMs: 999 } })).toBeNull();
  });

  it('builds when something else rewrote the output after prepare’s build', () => {
    expect(staleReason({ ...fresh, artifactMtimeMs: 2001 })).toBe('the output was rebuilt by something else');
    expect(staleReason({ ...fresh, artifactMtimeMs: 2000 })).toBeNull();
  });

  it('keys a stamp by the whole command and its environment', () => {
    expect(stampKey({ args: ['a'], env: { NODE_ENV: 'production' } })).not.toBe(stampKey({ args: ['a'], env: {} }));
    expect(stampKey({ args: ['a'], env: {} })).not.toBe(stampKey({ args: ['a', 'b'], env: {} }));
  });
});
