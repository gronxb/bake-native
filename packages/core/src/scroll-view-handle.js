import { scrollLeftAt } from './scroll-start.js';

/**
 * What the `ref` of a ScrollView gives, in every renderer. `element` is the ref object of its scroller: the DOM element
 * or the native handle, read at each call.
 */
export function scrollViewHandle(element, horizontal) {
  const scroll = (options, place) => {
    const node = element.current;
    if (typeof node?.scrollTo !== 'function') return;
    node.scrollTo({ ...place(node), behavior: options?.animated === false ? 'auto' : 'smooth' });
  };
  const distance = (value) => (typeof value === 'number' ? value : 0);
  return {
    scrollTo(options) {
      scroll(options, () => ({ left: distance(options?.x), top: distance(options?.y) }));
    },
    scrollToEnd(options) {
      scroll(options, (node) =>
        horizontal
          ? { left: scrollLeftAt(node, node.scrollWidth ?? 1e6), top: 0 }
          : { left: 0, top: node.scrollHeight ?? 1e6 },
      );
    },
    getScrollableNode: () => element.current,
  };
}
