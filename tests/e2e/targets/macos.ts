import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defineEngine, EngineError } from '@e2e-dev/core/engine';
import { desktop } from '@e2e-dev/desktop';
import { macosApp } from '../control/desktop.ts';
import { desktopLaunchFile } from '../support/desktop-launch.ts';

/**
 * The GPUI desktop host as a macOS app (`node tests/e2e/prepare.ts macos` builds it; E2E_MACOS_APP
 * names another build). The engine starts it with fixed arguments, so each launch reads what to
 * open from the launch file.
 */
export function macosTarget(run = promisify(execFile)) {
  const appPath = macosApp();
  const { capabilities: _, ...base } = desktop();
  return {
    name: 'macos',
    engine: defineEngine({
      ...base,
      pointerActions: ['tap', 'swipeTo', 'dragTo'],
      async performAt(from, action, context) {
        if (action.kind !== 'tap' && action.kind !== 'swipeTo' && action.kind !== 'dragTo')
          throw new EngineError('UNSUPPORTED_CAPABILITY', action.kind, { retryable: false });
        const target = 'target' in action ? action.target : from;
        const duration = action.kind === 'tap' ? 0 : action.kind === 'swipeTo' ? (action.durationMs ?? 300) : 300;
        // Posting down and up together can leave GPUI with focus but no click under load.
        const hold = action.kind === 'dragTo' ? 500 : action.kind === 'tap' ? 50 : 0;
        const script = fileURLToPath(new URL('./macos-drag.swift', import.meta.url));
        const args = [from.x, from.y, target.x, target.y, duration, hold].map(String);
        const { stdout } = await run('swift', [script, appPath, ...args], {
          signal: context.signal,
          timeout: context.timeoutMs,
        });
        if (stdout.trim() !== 'down\nup') {
          throw new EngineError(
            'ACTION_MAY_HAVE_COMMITTED',
            `Incomplete ${action.kind} delivery to the test app (${stdout.trim() || 'no events'})`,
            { retryable: false },
          );
        }
      },
    }),
    app: {
      appPath,
      launchArguments: ['--args-file', desktopLaunchFile('macos')],
    },
  };
}
