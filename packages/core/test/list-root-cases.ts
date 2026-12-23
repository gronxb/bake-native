import assert from 'node:assert/strict';
import { flushNodeLayoutListeners } from '../src/signal/layout-events.js';

type Flush = typeof flushNodeLayoutListeners;
interface Placement {
  rootTop: number;
  inModal: boolean;
  y: number;
}

/** Sends one element's box to its layout listener as the core does. Returns the root origin reads. */
export function sendLayout(
  { rootTop, inModal, y }: Placement,
  layoutListener: number,
  dispatchEvent: (id: number, event: { y: number }) => void,
  flush: Flush = flushNodeLayoutListeners,
) {
  let originReads = 0;
  flush({
    bn: {
      localRect: () => ({ x: 0, y, width: 320, height: 4000 }),
      isInModal: () => inModal,
      rootWindowOrigin: () => (originReads++, { x: 24, y: rootTop }),
    },
    layoutListeners: new Set([
      { id: 1, handle: {}, lastLayout: null, listeners: new Map([['layout', new Set([layoutListener])]]) },
    ]),
    root: { dispatchEvent },
    boundElementFn: null,
    isDisposed: () => false,
  });
  return originReads;
}

/** An app's own `onLayout` under an offset root gets only the documented string keys. */
export function checkAppLayoutEvent(event: any) {
  const layout = { x: 24, y: 386, width: 320, height: 4000 };
  const documented = { ...layout, nativeEvent: { layout } };
  assert.deepEqual(Object.keys(event), Object.keys(documented));
  assert.deepEqual(Object.getOwnPropertyNames(event), Object.keys(documented));
  for (const copy of [{ ...event }, Object.assign({}, event)]) {
    assert.deepEqual(Object.getOwnPropertyNames(copy), Object.keys(documented));
    assert.equal(JSON.stringify(copy), JSON.stringify(documented));
    // A copy also carries core's one private symbol, which is not a registered one an app could look up.
    const symbols = Object.getOwnPropertySymbols(copy);
    assert.equal(symbols.length, 1);
    assert.equal(Symbol.keyFor(symbols[0]), undefined);
  }
  assert.equal(JSON.stringify(event), JSON.stringify(documented));
  assert.deepEqual(Reflect.ownKeys(event.nativeEvent.layout), Object.keys(layout));
}
export const appLayoutPlacement = { rootTop: 186, inModal: false, y: 200 };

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
  listCase: (typeof listRootCases)[number],
  list: {
    seen: Set<number>;
    layoutListener: number;
    dispatchEvent(id: number, event: unknown): void;
    scroll(viewport: { y: number; height: number }): void;
    flush?: Flush;
  },
) {
  const { name, rootTop, inModal, y, scrollY } = listCase;
  list.scroll({ y: scrollY, height: 120 });
  const originReads = sendLayout(
    listCase,
    list.layoutListener,
    (id, event) => {
      assert.equal(event.y, inModal ? y : y + rootTop, name + ': the event is in window coordinates');
      list.seen.clear();
      list.dispatchEvent(id, event);
    },
    list.flush,
  );
  list.scroll({ y: 400, height: 120 });
  // List itself reads no root origin: the flush's one read for a page node is the only one.
  assert.equal(originReads, inModal ? 0 : 1, name + ': root origin reads');
  assert.ok(
    [5, 6, 7].every((row) => list.seen.has(row)),
    `${name}: expected rows 5..7, saw ${[...list.seen]}`,
  );
}
