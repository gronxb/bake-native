import { desktop } from '@e2e-dev/desktop';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

/**
 * The GPUI desktop host as a macOS app (`node tests/e2e/prepare.ts macos` builds it). The engine
 * starts it with fixed arguments, so each launch reads what to open from the launch file.
 */
export function macosTarget() {
  return {
    name: 'macos',
    engine: desktop(),
    app: {
      appPath: '.out/desktop/mac/BakeNative E2E.app',
      launchArguments: ['--args-file', desktopLaunchFile('macos')],
    },
  };
}
