import { bakeMacosEngine, type MacInputDriver } from '@bake-native/testing/macos-engine';
import { desktop } from '@e2e-dev/desktop';
import { macosApp } from '../control/desktop.ts';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

export interface MacosTargetOptions {
  /** Override real-input delivery for `perform(ref, tap|secondaryTap|swipe|...)` (default `true`). */
  readonly realInput?: boolean;
  /** Injectable real-input driver (unit tests pass a mock). */
  readonly driver?: MacInputDriver;
  /** Injectable settle pause (unit tests pass an immediate resolver). */
  readonly pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * The GPUI desktop host as a macOS app (`node tests/e2e/prepare.ts macos` builds it; E2E_MACOS_APP
 * names another build). Wraps `@e2e-dev/desktop` with window-addressed `NSEvent.postToPid(pid)`
 * clicks, secondary clicks, drags, hovers, and continuous wheel events (zero cursor warp, app
 * activation before input, and mandatory pre-tap AX occlusion checks). Explicit accessibility
 * actions (`fill`, `selectOption`, `focus`, `check`, etc.) stay separate calls on the base engine.
 */
export function macosTarget(options: MacosTargetOptions = {}) {
  const appPath = macosApp();
  const realInput = options.realInput ?? process.env.E2E_MACOS_REAL_INPUT !== '0';
  return {
    name: 'macos',
    engine: bakeMacosEngine({
      appPath,
      base: desktop(),
      realInput,
      driver: options.driver,
      pause: options.pause,
    }),
    app: {
      appPath,
      launchArguments: ['--args-file', desktopLaunchFile('macos')],
    },
  };
}
