const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;

// A hot reload can mount the new stack before it removes the old one, so only a pair that stays is a mistake.
const SETTLE_MS = 1000;
const mounted = new Map();

/**
 * In development, reports a second mounted stack with the same `stackId`. The host finds a stack by this id, so both
 * would push into the same place and take each other's screens away. Returns the call for the unmount.
 */
export function claimStackId(stackId) {
  if (!IS_DEV || !stackId) return () => {};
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
        `ScreenStack: two mounted stacks have the stackId "${stackId}". On iOS and Android they take each other's ` +
          'screens away. Give each stack a stackId of its own.',
      );
    }, SETTLE_MS);
  return () => {
    if (check) clearTimeout(check);
    stacks.delete(claim);
    if (stacks.size === 0) mounted.delete(stackId);
  };
}
