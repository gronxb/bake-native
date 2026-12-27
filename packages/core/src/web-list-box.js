// The box of a web List that scrolls inside itself: the height of its viewport and the padding around its rows.

/**
 * The style of the one element around the rows, in the padding of the List. It is as high as all the rows, which are
 * placed in it, and an alignment of the app does not move it. The height is not a value on the List itself: the
 * browser would style the List again at each change.
 */
export const webListRowsStyle = (height) => ({
  position: 'relative',
  alignSelf: 'flex-start',
  flexShrink: 0,
  width: '100%',
  minHeight: '100%',
  height: height + 'px',
});

/** Two scroll events further apart than this, in ms, belong to two scrolls. */
const REST = 150;

function sameStyle(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => Object.is(a[name], b[name]));
}

/**
 * Keeps `height`, `above` and `below` of a List, in px. The padding costs a `getComputedStyle`, so no render and no
 * scroll event reads it by itself: only a new class or style, a new size of the box, a new size of the window, and the
 * first event of a scroll do. Padding that a style sheet moves from the top to the bottom changes no size. It is
 * right again at the next scroll.
 */
export function createListBox() {
  let known = false;
  let lastClass;
  let lastStyle;
  const box = {
    height: 0,
    above: 0,
    below: 0,
    /** Reads the box. Whether it changed. */
    read(node, padding = true) {
      const { height, above, below } = box;
      box.height = node.clientHeight || 0;
      if (padding) {
        const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
        box.above = parseFloat(style?.paddingTop) || 0;
        box.below = parseFloat(style?.paddingBottom) || 0;
        known = true;
      }
      return height !== box.height || above !== box.above || below !== box.below;
    },
    /** Reads the box after a render with this class and this style. Whether it changed. */
    rendered(node, className, style) {
      const same = known && className === lastClass && sameStyle(style, lastStyle);
      lastClass = className;
      lastStyle = style;
      return box.read(node, !same);
    },
    /** Calls `run` whenever something other than a render may have changed the box. Returns how to stop. */
    watch(node, run) {
      const win = node.ownerDocument.defaultView;
      let last = -Infinity;
      const onScroll = ({ timeStamp }) => {
        if (timeStamp - last > REST) run();
        last = timeStamp;
      };
      // Padding changes the content box, or with a fixed height and `box-sizing: content-box` the border box. An
      // observer has one box for each element.
      const observers = win.ResizeObserver
        ? ['content-box', 'border-box'].map((name) => {
            const observer = new win.ResizeObserver(run);
            observer.observe(node, { box: name });
            return observer;
          })
        : [];
      node.addEventListener('scroll', onScroll, { passive: true });
      win.addEventListener('resize', run);
      return () => {
        node.removeEventListener('scroll', onScroll);
        win.removeEventListener('resize', run);
        for (const observer of observers) observer.disconnect();
      };
    },
  };
  return box;
}
