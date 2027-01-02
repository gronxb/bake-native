// React Fiber tags / flags (react-reconciler WorkTag & FiberFlags):
// ClassComponent = 1, DidCapture = 128 (0b10000000).
const CLASS_COMPONENT_TAG = 1;
const DID_CAPTURE_FLAG = 128;

/**
 * During `prepare()`, `HoldCommit` suspends the root before React enters the commit phase so refs,
 * class lifecycles, and effects never run. That also prevents React's commit-phase `updateQueue`
 * callbacks (which call `root.onCaughtError`) from firing when an ErrorBoundary catches a render
 * error. Walk the work-in-progress fiber tree before cancelling it and trigger each captured
 * boundary's callback against a no-op instance so `root.onCaughtError` runs with the original
 * error, componentStack, and boundary reference while `componentDidCatch` stays skipped.
 *
 * Returns whether a boundary caught an error.
 */
export function flushPreparedCaughtErrors(wipRoot) {
  if (!wipRoot) return false;
  let caught = false;
  const stack = [wipRoot];
  const noopBoundary = { componentDidCatch() {} };
  while (stack.length > 0) {
    const fiber = stack.pop();
    if (fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
    if (fiber.tag !== CLASS_COMPONENT_TAG || (fiber.flags & DID_CAPTURE_FLAG) === 0) continue;
    caught = true;
    const callbacks = fiber.updateQueue?.callbacks;
    if (!Array.isArray(callbacks)) continue;
    for (let i = 0; i < callbacks.length; i++) {
      if (typeof callbacks[i] !== 'function') continue;
      try {
        callbacks[i].call(noopBoundary);
      } catch {}
    }
  }
  return caught;
}
