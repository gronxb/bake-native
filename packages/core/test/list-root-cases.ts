import assert from 'node:assert/strict';
import { flushNodeLayoutListeners } from '../src/signal/layout-events.js';

// A page-scrolled <List> 200px down its page, 40px rows, scrolled to y = 400: row 5 is at the top.
// `y` is what the core measures at `scrollY`: root-local for a page node, window for a Modal node.
export const listRootCases = [
  { name: 'full-window root', rootTop: 0, inModal: false, y: 200, scrollY: 0 },
  { name: 'offset root', rootTop: 186, inModal: false, y: 200, scrollY: 0 },
  { name: 'offset root, laid out after a scroll', rootTop: 186, inModal: false, y: 80, scrollY: 120 },
  { name: 'inside a Modal over an offset root', rootTop: 186, inModal: true, y: -200, scrollY: 400 },
];

/** Drives one renderer's List through a case with the event the core sends to its layout listener. */
export function checkListRootCase(
  { name, rootTop, inModal, y, scrollY }: (typeof listRootCases)[number],
  list: {
    seen: Set<number>;
    layoutListener: number;
    dispatchEvent(id: number, event: unknown): void;
    scroll(viewport: { y: number; height: number }): void;
  },
) {
  const box = { x: 24, y, width: 320, height: 4000 };
  let originReads = 0;
  list.scroll({ y: scrollY, height: 120 });
  flushNodeLayoutListeners({
    bn: {
      localRect: () => box,
      isInModal: () => inModal,
      rootWindowOrigin: () => (originReads++, { x: 24, y: rootTop }),
    },
    layoutListeners: new Set([
      { id: 1, handle: {}, lastLayout: null, listeners: new Map([['layout', new Set([list.layoutListener])]]) },
    ]),
    root: {
      dispatchEvent(id: number, event: { y: number }) {
        assert.equal(event.y, inModal ? y : y + rootTop, name + ': the event is in window coordinates');
        list.seen.clear();
        list.dispatchEvent(id, event);
      },
    },
    boundElementFn: null,
    isDisposed: () => false,
  });
  list.scroll({ y: 400, height: 120 });
  // List itself reads no root origin: the flush's one read for a page node is the only one.
  assert.equal(originReads, inModal ? 0 : 1, name + ': root origin reads');
  assert.ok(
    [5, 6, 7].every((row) => list.seen.has(row)),
    `${name}: expected rows 5..7, saw ${[...list.seen]}`,
  );
}
