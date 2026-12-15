import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowsEngine } from '@bake-native/testing/windows-engine';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

const e2eRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * The GPUI desktop host on Windows (`node tests/e2e/prepare.ts windows` builds it), driven
 * through UI Automation by our engine. Each launch reads what to open from the launch file.
 */
export function windowsTarget() {
  return {
    name: 'windows',
    platform: 'windows',
    engine: windowsEngine({
      exe: resolve(e2eRoot, '.out/desktop/windows/bakenative-app.exe'),
      args: ['--args-file', desktopLaunchFile('windows')],
    }),
    app: {},
  };
}
