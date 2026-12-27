// A right-to-left scroll box starts at its right end, and `scrollLeft` goes from 0 to minus the range (CSSOM View §6).
import { expect, test, vi } from 'vitest';
import { scrollLeftAt } from '../scroll-start.js';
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

/**
 * A box of 200 px with cards of 200, 100 and 300 px, at its start. Chromium 159.0.8154.6. The edge that `inline` names is
 * that of the card, so its own direction counts.
 */
function wide(box: 'ltr' | 'rtl', card = box) {
  const host: any = createMockHost();
  const calls: number[] = [];
  const boxes = new Map<unknown, { x: number; width: number }>();
  host.scrollTo = (_: unknown, x: number) => void calls.push(x);
  host.rect = (handle: unknown) => ({ x: 0, width: WIDTH, y: 0, height: 50, ...boxes.get(handle) });
  host.scrollSize = () => ({ width: WIDTH + RANGE, height: 50, ...(box === 'rtl' && { left: -RANGE }) });
  host.computedStyle = (handle: unknown, property: string) => {
    const scrolls = handle === session.nodes.get(1)!.handle;
    if (property === 'direction') return scrolls ? box : card;
    return property === 'overflow-x' && scrolls ? 'scroll' : '';
  };
  const session: any = createSignalSession(host);
  const commands: any[] = [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'insert', id: 1, parent: null },
  ];
  for (const id of [2, 3, 4]) {
    commands.push({ op: 'create', id, type: 'View', props: {} }, { op: 'insert', id, parent: 1 });
  }
  session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
  const lefts = box === 'rtl' ? [0, -100, -400] : [0, 200, 300];
  [200, 100, 300].forEach((width, i) => boxes.set(session.nodes.get(i + 2).handle, { x: lefts[i]!, width }));
  return (id: number, inline: string) => {
    calls.length = 0;
    session.scrollIntoView(id + 1, { inline });
    return calls;
  };
}

test.each([
  ['ltr', 'ltr', 2, { start: 200, end: 100, center: 150, nearest: 100 }],
  ['ltr', 'ltr', 3, { start: 300, end: 400, center: 350 }],
  ['rtl', 'rtl', 2, { start: -200, end: -100, center: -150, nearest: -100 }],
  ['rtl', 'rtl', 3, { start: -300, end: -400, center: -350 }],
  ['ltr', 'rtl', 2, { start: 100, end: 200 }],
  ['rtl', 'ltr', 2, { start: -100, end: -200 }],
] as const)('scrollIntoView in a box %s to a card %s, number %i', (box, card, id, wants) => {
  const is = Object.keys(wants).map((inline) => [inline, wide(box, card)(id, inline)[0]]);
  expect(Object.fromEntries(is)).toEqual(wants);
});

test('scrollLeftAt goes to the side where the content is, also where only the core can tell', () => {
  for (const [direction, flexDirection, want] of [
    ['ltr', 'row', 50],
    ['rtl', 'row', -50],
    ['ltr', 'row-reverse', -50],
    ['rtl', 'row-reverse', 50],
  ] as const) {
    const style = { direction, flexDirection };
    vi.stubGlobal('getComputedStyle', () => style);
    expect(scrollLeftAt({ id: 7 }, 50)).toBe(want);
    // A native bundle without an element API of the app.
    vi.stubGlobal('getComputedStyle', undefined);
    vi.stubGlobal('__bakeElement', (op: number, id: number, name: keyof typeof style) =>
      op === 5 && id === 7 ? style[name] : null,
    );
    expect(scrollLeftAt({ id: 7 }, 50)).toBe(want);
    vi.unstubAllGlobals();
  }
});

test('scrollLeftAt takes the direction alone when an older app cannot tell the flex-direction', () => {
  for (const [direction, want] of [
    ['ltr', 50],
    ['rtl', -50],
  ] as const) {
    vi.stubGlobal('__bakeElement', (_: number, __: number, name: string) => (name === 'direction' ? direction : ''));
    expect(scrollLeftAt({ id: 7 }, 50)).toBe(want);
    vi.unstubAllGlobals();
  }
});

// Chromium 159.0.8154.6, the same numbers on both axes: an item at 400 px in a box of 200 px.
test.each([
  [0, { 100: 300, 200: 400, 300: 400 }],
  [250, { 100: 300, 200: 400, 300: 400 }],
  [400, { 100: 400, 200: 400, 300: 400 }],
  [900, { 100: 400, 200: 400, 300: 500 }],
])('scrollIntoView goes to the nearest edge, also of an item larger than the box, from %i', (at, wants) => {
  for (const [size, want] of Object.entries(wants)) {
    const host: any = createMockHost();
    let to = [at, at];
    host.scrollTo = (_: unknown, x: number, y: number) => void (to = [x, y]);
    const item = { x: 400 - at, y: 400 - at, width: Number(size), height: Number(size) };
    host.rect = (handle: unknown) =>
      handle === session.nodes.get(1)!.handle ? { x: 0, y: 0, width: WIDTH, height: WIDTH } : item;
    host.scrollSize = () => ({ width: 1200, height: 1200, x: at, y: at });
    host.computedStyle = (handle: unknown, property: string) =>
      property.startsWith('overflow-') && handle === session.nodes.get(1)!.handle ? 'scroll' : '';
    const session: any = createSignalSession(host);
    const commands: any[] = [1, 2].flatMap((id) => [
      { op: 'create', id, type: 'View', props: {} },
      { op: 'insert', id, parent: id === 1 ? null : 1 },
    ]);
    session.applyBatch({ commands }, { dispatchEvent() {} }, (id: number) => ({ id }));
    Object.assign(session.nodes.get(1), { scrollLeft: at, scrollTop: at });
    session.scrollIntoView(2, { block: 'nearest', inline: 'nearest' });
    expect([size, ...to]).toEqual([size, want, want]);
  }
});
