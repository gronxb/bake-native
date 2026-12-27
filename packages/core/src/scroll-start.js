/**
 * The `scrollLeft` of `node` that lies `distance` from the start of its content. In a right-to-left box the start is the
 * right end, and `scrollLeft` goes from 0 down (CSSOM View §6).
 */
export function scrollLeftAt(node, distance) {
  return distance && globalThis.getComputedStyle?.(node).direction === 'rtl' ? -distance : distance;
}
