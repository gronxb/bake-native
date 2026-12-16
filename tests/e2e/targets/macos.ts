import { desktop } from '@e2e-dev/desktop';
import { macosApp } from '../control/desktop.ts';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

/**
 * The GPUI desktop host as a macOS app (`node tests/e2e/prepare.ts macos` builds it; E2E_MACOS_APP
 * names another build). The engine starts it with fixed arguments, so each launch reads what to
 * open from the launch file.
 */
export function macosTarget() {
  return {
    name: 'macos',
    engine: desktop(),
    app: {
      appPath: macosApp(),
      launchArguments: ['--args-file', desktopLaunchFile('macos')],
    },
  };
}
