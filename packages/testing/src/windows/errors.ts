// The Windows engine's errors: each is an EngineError that names the engine.
import { EngineError } from '@e2e-dev/core/engine';

export const NAME = 'bake-windows-engine';

/** An EngineError of `code`. Only a node that is gone may be looked up again. */
export function fail(code: string, message: string, cause?: unknown) {
  return new EngineError(code as any, `${NAME}: ${message}`, {
    retryable: code === 'NODE_STALE',
    ...(cause === undefined ? {} : { cause }),
  });
}

/** How a file the engine runs is built: the desktop host and the parity5 host each come with the probe. */
export const BUILD =
  'build it with node tests/e2e/prepare.ts windows (the desktop host) ' +
  'or node tests/e2e/parity5/build.ts --targets web,windows (the parity5 host)';

/** What the engine cannot do here, and what a test does instead. */
export function unsupported(what: string, instead: string) {
  return fail('UNSUPPORTED_CAPABILITY', `${what}. ${instead}`);
}
