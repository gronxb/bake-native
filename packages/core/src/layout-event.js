// The raw `layout` event of a native element: its box in OS window coordinates.

// The root's window top included in the event's `y`. Private to this file: Object.keys, for...in and
// JSON never show it. A spread or Object.assign copies it under this symbol, because making the
// property non-enumerable takes about ten times as long per event.
const ROOT_TOP = Symbol('rootTop');

/** The event for a box whose `y` includes `rootTop` (0 inside a `<Modal>`, which covers the window). */
export function createLayoutEvent(x, y, width, height, rootTop) {
  const event = { x, y, width, height, nativeEvent: { layout: { x, y, width, height } } };
  if (rootTop !== 0) event[ROOT_TOP] = rootTop;
  return event;
}

/** Page-document top of a List the page scrolls, from its `layout` event and the root's `scrollY`. */
export function listPageTop(event, scrollY) {
  return event.y - (event[ROOT_TOP] ?? 0) + scrollY;
}
