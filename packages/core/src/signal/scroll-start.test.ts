// A right-to-left scroll box starts at its right end, and `scrollLeft` goes from 0 to minus the range (CSSOM View §6).
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const RANGE = 400;
const WIDTH = 200;

/** A box of 200 px with three cards of 200 px in a row, at `scrollLeft`. The numbers are Chromium 159.0.8154.6. */
function cards(rtl: boolean, scrollLeft: number) {
  const host: any = createMockHost();
  const calls: number[] = [];
  const boxes = new Map<unknown, number>();
  host.scrollTo = (_: unknown, x: number) => void calls.push(x);
  host.rect = (handle: unknown) => ({ x: boxes.get(handle) ?? 0, y: 0, width: WIDTH, height: 50 });
  // The core tells the far end only when it is not the plain range.
  host.scrollSize = () => ({ width: WIDTH + RANGE, height: 50, ...(rtl && { left: -RANGE }) });
  host.computedStyle = (handle: unknown, property: string) =>
    property === 'overflow-x' && handle === session.nodes.get(1)!.handle ? 'scroll' : '';
  const session: any = createSignalSession(host);
  const commands: any[] = [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'insert', id: 1, parent: null },
  ];
  for (const id of [2, 3, 4]) {
    commands.push({ op: 'create', id, type: 'View', props: {} }, { op: 'insert', id, parent: 1 });
  }
  session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
  session.nodes.get(1).scrollLeft = scrollLeft;
  [2, 3, 4].forEach((id, i) => boxes.set(session.nodes.get(id).handle, (rtl ? -i : i) * WIDTH - scrollLeft));
  return (card: number, inline: string) => {
    calls.length = 0;
    session.scrollIntoView(card + 1, { inline });
    return calls;
  };
}

test('scrollIntoView reaches every card of a right-to-left box', () => {
  expect(cards(true, 0)(3, 'nearest')).toEqual([-400]);
  expect(cards(true, 0)(2, 'start')).toEqual([-200]);
  expect(cards(true, -400)(1, 'nearest')).toEqual([0]);
  expect(cards(true, 0)(1, 'nearest')).toEqual([]);
});

test('scrollIntoView of a left-to-right box stays as it was', () => {
  expect(cards(false, 0)(3, 'nearest')).toEqual([400]);
  expect(cards(false, 400)(1, 'nearest')).toEqual([0]);
});
