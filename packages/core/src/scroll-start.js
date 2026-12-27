/**
 * The `scrollLeft` of `node` that lies `distance` from the start of its content. In a right-to-left row the start is the
 * right end, and `scrollLeft` goes from 0 down (CSSOM View §6). In a `row-reverse` one it is the other end.
 */
export function scrollLeftAt(node, distance) {
  if (!distance) return distance;
  // A native bundle has `getComputedStyle` only when the app names an element API.
  const native = globalThis.__bakeElement;
  const style = native ? null : globalThis.getComputedStyle?.(node);
  const read = (name) => (native ? native(5, node.id, name) : style?.[name]);
  return (read('direction') === 'rtl') !== (read('flexDirection') === 'row-reverse') ? -distance : distance;
}
