// When a web List that scrolls inside itself reads its padding. That the numbers are those of Chromium:
// tests/style-order/list-padding.test.ts.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createListBox } from './web-list-box.js';

function fakeList() {
  const observers: { box: string; run: (entries: any[]) => void; stopped: boolean }[] = [];
  const listeners = { node: new Map<string, any>(), win: new Map<string, any>() };
  const target = (map: Map<string, any>) => ({
    addEventListener: (type: string, run: any) => void map.set(type, run),
    removeEventListener: (type: string, run: any) => void (map.get(type) === run && map.delete(type)),
  });
  const state = { above: 10, below: 30, height: 150, reads: 0 };
  const win = {
    ...target(listeners.win),
    getComputedStyle() {
      state.reads++;
      return { paddingTop: state.above + 'px', paddingBottom: state.below + 'px' };
    },
    ResizeObserver: class {
      own = { box: '', run: (_: any[]) => {}, stopped: false };
      constructor(run: (entries: any[]) => void) {
        this.own.run = run;
        observers.push(this.own);
      }
      observe(_: unknown, { box }: { box: string }) {
        this.own.box = box;
      }
      disconnect() {
        this.own.stopped = true;
      }
    },
  };
  const node: any = {
    ownerDocument: { defaultView: win },
    get clientHeight() {
      return state.height;
    },
    ...target(listeners.node),
  };
  return { node, state, observers, listeners };
}

test('a render reads the padding when the class or a declaration is another one, and the height always', () => {
  const { node, state } = fakeList();
  const box = createListBox();
  const render = (className: string | undefined, style: unknown) => {
    const before = state.reads;
    return [box.rendered(node, className, style), state.reads - before];
  };
  assert.deepEqual(render('a', { paddingTop: 10 }), [true, 1]);
  assert.deepEqual([box.height, box.above, box.below], [150, 10, 30]);
  assert.deepEqual(render('a', { paddingTop: 10 }), [false, 0]);
  state.height = 200;
  assert.deepEqual(render('a', { paddingTop: 10 }), [true, 0]);
  assert.equal(box.height, 200);
  assert.deepEqual(render('b', { paddingTop: 10 }), [false, 1]);
  state.above = 20;
  assert.deepEqual(render('b', { paddingTop: 20 }), [true, 1]);
  assert.deepEqual(render('b', { paddingTop: 20, paddingLeft: 5 }), [false, 1]);
  assert.deepEqual(render('b', { paddingRight: 5, paddingLeft: 5 }), [false, 1]);
  assert.deepEqual(render('b', 'padding-top:20px'), [false, 1]);
  assert.deepEqual(render('b', 'padding-top:20px'), [false, 0]);
  assert.deepEqual(render('b', undefined), [false, 1]);
  assert.deepEqual(render('b', undefined), [false, 0]);
});

test('both boxes and the window say that the padding may have changed', () => {
  const { node, observers, listeners } = fakeList();
  const entry = [{ contentRect: { top: 10, height: 110 } }];
  let heard = 0;
  const stop = createListBox().watch(node, () => heard++);
  assert.deepEqual(
    observers.map(({ box }) => box),
    ['content-box', 'border-box'],
  );
  for (const observer of observers) observer.run(entry);
  listeners.win.get('resize')();
  assert.equal(heard, 3);
  stop();
  assert.ok(observers.every(({ stopped }) => stopped));
  assert.deepEqual([listeners.node.size, listeners.win.size], [0, 0]);
});

test('events that are at most 150 ms apart belong to one scroll', () => {
  const box = createListBox();
  const starts = [5, 21, 37, 187, 338, 354].map((timeStamp) => box.startsScroll({ timeStamp }));
  assert.deepEqual(starts, [true, false, false, false, true, false]);
});

test('the first call of an observer is heard only when the box is another one than the one that was read', () => {
  // The List is 150 high, with a padding of 10 and 30.
  for (const [top, height, client, first] of [
    [10, 110, 150, 0],
    [10, 110.4, 150, 0],
    [10, 90, 150, 1],
    [30, 110, 150, 1],
    [10, 110, 170, 1],
  ] as const) {
    const { node, state, observers } = fakeList();
    const box = createListBox();
    let heard = 0;
    box.watch(node, () => heard++);
    box.read(node);
    state.height = client;
    for (const observer of observers) {
      heard = 0;
      observer.run([{ contentRect: { top, height } }]);
      assert.equal(heard, first, `first call with ${[top, height, client]}`);
      observer.run([{ contentRect: { top, height } }]);
      assert.equal(heard, first + 1);
    }
  }
});

test('the render that a new List comes from does not read the padding again, the next style does', () => {
  const { node, state } = fakeList();
  const box = createListBox();
  box.read(node);
  assert.deepEqual([box.rendered(node, 'a', { paddingTop: 10 }), state.reads], [false, 1]);
  box.rendered(node, 'a', { paddingTop: 20 });
  assert.equal(state.reads, 2);
});
