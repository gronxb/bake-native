// The app's side of the bake's traps for values a baked first screen cannot know
// (docs/design/first-screen-locales.md). The traps themselves are bake-prelude.js, which bake-frame
// runs before app.hbc (`globalThis.__bakeBake`): they are not part of an app bundle, and outside a
// bake these do nothing.

const bake = () => globalThis.__bakeBake;

/** Records a read of `what` while baking; true when it did. */
export function recordRead(what) {
  return globalThis.__bakeBaking ? (bake()?.recordRead(what) ?? false) : false;
}

/** Puts the bake's traps in (time, randomness, Intl); returns the function that takes them out.
 *  A bake without the prelude fails: its first screen would not be checked. */
export function installBakeTraps() {
  const b = bake();
  if (!b)
    throw new Error(
      'the bake prelude is not loaded (bake-prelude.js, BAKE_FRAME_PRELUDE): bake-frame runs it before app.hbc',
    );
  return b.installBakeTraps();
}

/** The root's props while baking (every key read recorded). */
export const bakeProps = (reserved) => bake().bakeProps(reserved);

/** The prop reads recorded so far (emptied). */
export const takePropReads = () => bake()?.takePropReads() ?? [];

/** Fails the bake with every read the first render made (none: returns). `cause`: the error the
 *  render threw after them. */
export function throwIfRead(cause) {
  bake()?.throwIfRead(cause);
}

/** True when the current evaluation should report ErrorBoundary-caught render errors to the baker. */
export function shouldCaptureCaughtErrors(scope = globalThis) {
  return Boolean(
    !scope?.__bakePrefetchProbe &&
    (scope?.__bakeCaptureCaughtErrors === true || scope?.__bakeBaking || scope?.__bakeBakePreview === true),
  );
}

/** Extracts a JSON-serializable summary of a render error caught by an ErrorBoundary. */
export function serializeCaughtError(error, info) {
  let message = '';
  let stack = '';
  try {
    message = String(error?.message ?? error);
  } catch {
    message = 'Unknown render error';
  }
  try {
    stack = String(error?.stack ?? '');
  } catch {}
  let componentStack;
  try {
    if (typeof info?.componentStack === 'string' && info.componentStack) componentStack = info.componentStack;
  } catch {}
  let boundary;
  try {
    if (typeof info?.errorBoundary === 'string' && info.errorBoundary) {
      boundary = info.errorBoundary;
    } else if (info?.errorBoundary && typeof info.errorBoundary === 'object') {
      const ctor = info.errorBoundary.constructor;
      const name = ctor?.displayName || ctor?.name;
      if (typeof name === 'string' && name && name !== 'Object') boundary = name;
    }
  } catch {}
  return {
    message,
    stack,
    ...(componentStack ? { componentStack } : {}),
    ...(boundary ? { boundary } : {}),
  };
}

/** Returns an `onCaughtError` handler that forwards caught render errors during first-frame preview/baking. */
export function createCaughtErrorReporter(scope, post) {
  if (!shouldCaptureCaughtErrors(scope)) return undefined;
  return (error, info) => {
    post('caughtError', JSON.stringify(serializeCaughtError(error, info)));
  };
}
