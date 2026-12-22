import type { E2EConfig } from 'e2e';
import { windowsEngine } from '@bake-native/testing/windows-engine';
import { windowsHostExe } from './control/desktop.ts';
import { prepareWindowsHost } from './control/windows-host.ts';
import { onRunExit } from './ios-target.ts';
import { targetSelected } from './mobile-run.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:windows`, e2e.config.ts).
// The Windows legs of parity5 and of the accessibility trees, on the Windows engine
// (@bake-native/testing/windows-engine: the engine server and the bakenative-win-probe helper).
// Each target has a platform label of its own, which its tests name in `platforms`, and each test
// opens its host with `app.open(link)`: the link's query is the host's arguments.
//   windows-parity5  the parity5 test host (bake-host-gpui's bakenative-parity5, release), opened
//                    per cell; it stops at each capture, which the engine takes
//                    (parity5/windows.e2e.ts). It has no accessibility tree, so a launch is done
//                    when its window is up.
//   windows-a11y     the desktop host (bakenative-app.exe, the one `pnpm e2e:windows` drives) on
//                    an a11y variant: what its UI Automation provider reports and what its
//                    patterns do (a11y/windows.e2e.ts).
// Run it in the logged-on, unlocked desktop session (PrintWindow and the input desktop;
// `e2e doctor --config pipeline.windows.config.ts` checks it). Build first:
//   node tests/e2e/parity5/build.ts --targets web,windows   the variants, the parity5 host and its probe
//   node tests/e2e/prepare.ts windows --only app-starter    the desktop host and its probe (windows-a11y)
// E2E_WINDOWS_HOST_DIR names another build of the desktop host, as for `pnpm e2e:windows`.
// PARITY5_ONLY=app-starter selects parity5 cells; the summary (parity5/report.ts) is written
// when the run ends.
await prepareWindowsHost(process.env, process.argv, {
  selected: targetSelected('windows-parity5', process.argv) || targetSelected('windows-a11y', process.argv),
});
onRunExit('parity5/report.ts');
export default {
  tests: ['parity5/windows.e2e.ts', 'a11y/windows.e2e.ts'],
  targets: [
    {
      name: 'windows-parity5',
      engine: windowsEngine({
        platform: 'windows-parity5',
        exe: '.out/parity5/windows-host/bakenative-parity5.exe',
        ready: 'window',
        launchTimeoutMs: 90000,
      }),
      app: { linkBase: 'bake-parity5://' },
    },
    {
      name: 'windows-a11y',
      engine: windowsEngine({ platform: 'windows-a11y', exe: windowsHostExe(), launchTimeoutMs: 90000 }),
      app: { linkBase: 'bake-a11y://' },
    },
  ],
  workers: 1,
  retries: 0,
} satisfies E2EConfig;
