const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

// A hot reload can mount the new stack before it removes the old one, so only a pair that stays is a mistake.
const SETTLE_MS = 1000;
const mounted = new Map();

/**
 * In development, reports a second mounted stack with the same `stackId`, or a second one without any. The host finds a
 * stack by this id, so both push into the same place, and the unmount of one removes the screens of the other too.
 * Returns the call for the unmount.
 */
export function claimStackId(stackId) {
  if (!IS_DEV) return () => {};
  const stacks = mounted.get(stackId) ?? new Set();
  mounted.set(stackId, stacks);
  const others = [...stacks];
  const claim = {};
  stacks.add(claim);
  const check =
    others.length > 0 &&
    setTimeout(() => {
      if (!others.some((other) => stacks.has(other))) return;
      console.error(
        stackId
          ? `ScreenStack: two mounted stacks have the stackId "${stackId}". On iOS and Android they take each other's ` +
              'screens away. Give each stack a stackId of its own.'
          : 'ScreenStack: two mounted stacks have no stackId. On iOS and Android they share one native stack, and ' +
              'when one of them unmounts, the screens of the other go too. Use one stack for all these screens. ' +
              'A RouterProvider without tabs is such a stack: do not put a ScreenStack inside one of its routes.',
      );
    }, SETTLE_MS);
  return () => {
    if (check) clearTimeout(check);
    stacks.delete(claim);
    if (stacks.size === 0) mounted.delete(stackId);
  };
}
