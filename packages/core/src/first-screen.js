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
