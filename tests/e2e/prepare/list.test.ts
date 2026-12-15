import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planPlugins } from './desktop-plugins.ts';
import { commandLine, planLines } from './list.ts';
import { type CatalogRow, type PlanContext, plan } from './plan.ts';

const ROWS: CatalogRow[] = [
  { id: 'app', renderer: 'octane', example: 'examples/app', bundle: 'app' },
  { id: 'router', renderer: 'react', example: 'examples/router/react', bundle: 'router' },
];
const ctx: PlanContext = { repo: '/repo', node: 'node', path: posix, hostOs: 'darwin', env: {} };
const all = { only: [], skipHost: false, skipBundles: false };
const show = (file: string) => (file.startsWith('/repo/') ? file.slice('/repo/'.length) : file);
const lines = (platform: Parameters<typeof plan>[0], reasons: (string | null)[] = [], context = ctx) => {
  const planned = plan(platform, ROWS, all, context);
  const states = planned.bundles.map((step, i) => ({ step, reason: reasons[i] ?? null }));
  return planLines(planned, states, { jobs: 4 }, show);
};

describe('commandLine', () => {
  it('quotes what a shell would split', () => {
    expect(commandLine({ command: '/Program Files/node', args: ['a b', 'c', 'say "hi"'] })).toBe(
      '"/Program Files/node" "a b" c "say \\"hi\\""',
    );
  });
});

describe('planLines', () => {
  it('lists each bundle with what would happen to it and why', () => {
    expect(lines('web', ['no output', null])).toEqual([
      'prepare web',
      'bundles: 2 (1 to build, 1 up to date, 4 at a time)',
      '  build  web examples/app -> examples/app/dist/web  (no output)',
      '  keep   web examples/router/react -> examples/router/react/dist/web',
    ]);
  });

  it('lists the bundles whose app native module plugin the CLI will decide on', () => {
    const planned = plan('windows', ROWS, { ...all, skipHost: true }, ctx);
    const states = planned.bundles.map((step) => ({ step, reason: null }));
    const plugins = planPlugins(planned.bundles, ctx, (path) => path === '/repo/examples/router/react/native');
    expect(planLines(planned, states, { jobs: 4 }, show, plugins).slice(-2)).toEqual([
      "plugins: 1 (the CLI decides from each bundle's manifest; cached on its inputs)",
      '  check  plugin windows examples/router/react -> examples/router/react/dist/windows/bake_app_modules.dll',
    ]);
  });

  it('lists the macOS host: the cargo build and the app around it', () => {
    const text = lines('macos').join('\n');
    expect(text).toContain('host: tests/e2e/.out/desktop/mac/BakeNative E2E.app');
    expect(text).toContain('  host: cargo build --locked --release --manifest-path /repo/native/rust/Cargo.toml');
    expect(text).toContain('  app: write tests/e2e/.out/desktop/mac/BakeNative E2E.app/Contents/Info.plist');
    expect(text).toContain(
      '  app: codesign --force --deep --sign - "/repo/tests/e2e/.out/desktop/mac/BakeNative E2E.app"',
    );
  });

  it('lists the Windows host: what is built and what is copied where', () => {
    const text = lines('windows', [], { ...ctx, hostOs: 'win32' }).join('\n');
    expect(text).toContain('host: tests/e2e/.out/desktop/windows');
    expect(text).toContain('  probe: cargo build --locked --release');
    expect(text).toContain(
      '  hermes: copy native/hermes/artifacts/windows/x64/hermesvm.dll -> tests/e2e/.out/desktop/windows/hermesvm.dll',
    );
  });

  it('lists a Brownfield host by its commands and the artifact they leave', () => {
    expect(lines('android')).toEqual([
      'prepare android',
      'host: the Brownfield android app',
      '  node /repo/examples/android-brownfield/make.ts --e2e --no-run',
      '  -> examples/android-brownfield/app/build/outputs/apk/release (*.apk)',
    ]);
  });

  it('ends with why the plan cannot run', () => {
    expect(lines('ios', [], { ...ctx, hostOs: 'linux' }).at(-1)).toBe(
      '✗ ios: the Brownfield host builds on macOS only (xcodebuild; this machine is linux)',
    );
  });
});
