import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { E2EConfig } from 'e2e';
import { windowsEngine } from '@bake-native/testing/windows-engine';
import { onRunExit } from './ios-target';

// The Windows legs on the PC runner (pnpm --filter @bake-native/e2e-tests e2e:pc), through our engine
// server (@bake-native/testing/windows-engine.ts: serveEngine + the bakenative-win-probe helper),
// spawned per connection with spawnTransport. Targets (each engine's `platform` label is what
// a test's `platforms` names):
//   windows             the debug standalone exe of examples/app: tree 'core' (bake inspect tree),
//                       taps posted as window messages (counter, the scrolled click)
//   windows-uia         the same exe, tree 'uia' (UI Automation, what Narrator reads), taps posted
//   windows-core-input  the same exe, tree 'core', taps through bake inspect act (no OS input)
//   windows-errors      the same exe on the red error overlay fixture (BAKE_BUNDLE), keys and
//                       clicks posted, `errors` = bake inspect errors (error-overlay/windows.e2e.ts)
//   windows-parity5     the parity5 test host (release), opened per cell by a link, its captures
//                       taken by the engine (parity5/windows.e2e.ts)
//   windows-a11y        the parity5 test host on an a11y variant held open, tree and input 'uia'
//                       (a11y/windows.e2e.ts; then bakenative-uia-check's event checks)
//   windows-flicker     the flicker host (brownfield app on the examples/app bundle), opened per
//                       case by a link; it stops at the snapshot frame and the adopted one, which
//                       the engine captures (flicker/windows.e2e.ts)
//   windows-locales     the brownfield host on the English and Korean locale fixture
// Run it in the logged-on, unlocked desktop session (PrintWindow and the input desktop;
// `e2e doctor --config e2e.windows.config.ts` checks it). Build first:
//   node examples/windows/windows.ts --debug --e2e --error-fixture --no-run
//   node tests/e2e/parity5/build.ts --targets web,windows        (parity5 and a11y)
//   node tests/e2e/locales/build.ts --target windows             (locales)
// FLICKER_ONLY=held selects flicker cases.
// BAKE_E2E_TAP_OFFSET=x,y moves every posted tap by that many DIPs: a deliberately broken hit test
// that the post targets must catch while windows-core-input (no OS input) still passes.
// PARITY5_ONLY=app-starter selects parity5 cells; the summary (parity5/report.ts) is written
// when the run ends.
const stage = '../../examples/windows/dist/BakeNative';
const exe = process.env.BAKE_WINDOWS_EXE ?? `${stage}/bakenative-standalone.exe`;
const probe = `${stage}/bakenative-win-probe.exe`;
const standaloneExe = process.env.BAKE_DESKTOP_WINDOWS_EXE;
const standaloneProbe =
  process.env.BAKE_DESKTOP_WINDOWS_PROBE ??
  fileURLToPath(new URL(`${stage}/bakenative-win-probe.exe`, import.meta.url));
const flickerHost = `${stage}/bakenative-flicker.exe`;
const errorFixture = fileURLToPath(new URL('../../examples/app/dist/fixtures/errors/dist/windows', import.meta.url));
const parity5Host = '.out/parity5/windows-host/bakenative-parity5.exe';
const localeBundle = fileURLToPath(new URL('../first-screen-locales/windows/dist/windows', import.meta.url));
const localeSettings = join(tmpdir(), `bakenative-e2e-locales-${randomUUID()}.json`);
process.once('exit', () => rmSync(localeSettings, { force: true }));
const [dx, dy] = (process.env.BAKE_E2E_TAP_OFFSET ?? '0,0').split(',').map(Number);
const tapOffset = { x: dx || 0, y: dy || 0 };
onRunExit('parity5/report.ts');
export default {
  tests: [
    'tests/**/*.e2e.ts',
    'parity5/windows.e2e.ts',
    'a11y/windows.e2e.ts',
    'error-overlay/windows.e2e.ts',
    'flicker/windows.e2e.ts',
    'locales/windows.e2e.ts',
    ...(standaloneExe ? ['standalone/windows.e2e.ts'] : []),
  ],
  targets: [
    ...(standaloneExe
      ? [
          {
            name: 'windows-standalone',
            engine: windowsEngine({
              platform: 'windows-standalone',
              exe: standaloneExe,
              probe: standaloneProbe,
              tree: 'uia',
              input: 'uia',
              ready: 'hidden-window',
            }),
            app: {},
          },
        ]
      : []),
    { name: 'windows', engine: windowsEngine({ exe, tree: 'core', input: 'post', tapOffset }), app: {} },
    {
      name: 'windows-uia',
      engine: windowsEngine({ platform: 'windows-uia', exe, tree: 'uia', input: 'post', tapOffset }),
      app: {},
    },
    {
      name: 'windows-core-input',
      engine: windowsEngine({ platform: 'windows-core-input', exe, tree: 'core', input: 'core' }),
      app: {},
    },
    {
      name: 'windows-errors',
      engine: windowsEngine({
        platform: 'windows-errors',
        exe,
        tree: 'core',
        input: 'post',
        env: { BAKE_BUNDLE: errorFixture },
      }),
      app: {},
    },
    {
      name: 'windows-parity5',
      engine: windowsEngine({
        platform: 'windows-parity5',
        exe: parity5Host,
        probe,
        tree: 'uia',
        input: 'uia',
        launch: 'link',
        ready: 'window',
        launchTimeoutMs: 90000,
      }),
      app: { linkBase: 'bake-parity5://' },
    },
    {
      name: 'windows-a11y',
      engine: windowsEngine({
        platform: 'windows-a11y',
        exe: parity5Host,
        probe,
        tree: 'uia',
        input: 'uia',
        launch: 'link',
        ready: { file: '{out}/a11y-ready' },
        launchTimeoutMs: 90000,
      }),
      app: { linkBase: 'bake-parity5://' },
    },
    {
      name: 'windows-flicker',
      engine: windowsEngine({
        platform: 'windows-flicker',
        exe: flickerHost,
        probe,
        tree: 'core',
        input: 'post',
        launch: 'link',
        ready: { file: '{out}/first.wait' },
        launchTimeoutMs: 60000,
      }),
      app: { linkBase: 'bake-flicker://' },
    },
    {
      name: 'windows-locales',
      engine: windowsEngine({
        platform: 'windows-locales',
        exe: `${stage}/bakenative-app.exe`,
        env: { BAKE_BUNDLE: localeBundle, BAKE_APP_SETTINGS: localeSettings, BAKE_APP_LANGUAGE: 'en-US' },
      }),
      app: {},
    },
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
