import { windowsEngine } from '@bake-native/testing/windows-engine';
import { windowsHostExe } from '../control/desktop.ts';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

/**
 * The GPUI desktop host on Windows (`node tests/e2e/prepare.ts windows` builds it;
 * E2E_WINDOWS_HOST_DIR names another build), driven through UI Automation by our engine. Each
 * launch reads what to open from the launch file.
 */
export function windowsTarget() {
  return {
    name: 'windows',
    platform: 'windows',
    engine: windowsEngine({
      exe: windowsHostExe(),
      args: ['--args-file', desktopLaunchFile('windows')],
    }),
    app: {},
  };
}
