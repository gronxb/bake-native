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
 * scroll event reads it by itself: only a new class or style, a new size of the box, a new size of the window, the
 * first event of a scroll, and a scroll that the app asks for do. Padding that a style sheet moves from the top to the
 * bottom changes no size. It is right again at the next scroll.
 */
export function createListBox() {
  // The class and the style that the padding was read with. Nobody said them yet: the next render has them.
  let known = false;
  let named = false;
  let lastClass;
  let lastStyle;
  let lastScroll = -Infinity;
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
      const same = known && (!named || (className === lastClass && sameStyle(style, lastStyle)));
      named = true;
      lastClass = className;
      lastStyle = style;
      return box.read(node, !same);
    },
    /** Whether the box is still the one that was read, by its content box. `clientHeight` is a whole number. */
    holds(node, { top, height }) {
      const { clientHeight } = node;
      const free = clientHeight - height;
      return (
        clientHeight === box.height && Math.abs(top - box.above) < 0.1 && Math.abs(free - box.above - box.below) < 1
      );
    },
    /** Whether this scroll event is the first one of a scroll, before which the padding may have moved. */
    startsScroll({ timeStamp }) {
      const isFirst = timeStamp - lastScroll > REST;
      lastScroll = timeStamp;
      return isFirst;
    },
    /** Calls `run` whenever something other than a render or a scroll may have changed the box. Returns how to stop. */
    watch(node, run) {
      const win = node.ownerDocument.defaultView;
      // Padding changes the content box, or with a fixed height and `box-sizing: content-box` the border box. An
      // observer has one box for each element.
      const observers = win.ResizeObserver
        ? ['content-box', 'border-box'].map((name) => {
            let isFirst = true;
            const observer = new win.ResizeObserver(([{ contentRect }]) => {
              // An observer always calls once at its start. Mostly the box is still the one that was read.
              const isRead = isFirst && known && box.holds(node, contentRect);
              isFirst = false;
              if (!isRead) run();
            });
            observer.observe(node, { box: name });
            return observer;
          })
        : [];
      win.addEventListener('resize', run);
      return () => {
        win.removeEventListener('resize', run);
        for (const observer of observers) observer.disconnect();
      };
    },
  };
  return box;
}
