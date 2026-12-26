import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { createListSlotPool } from '../list-slot-pool.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

// root └ outer(1) └ inner(2) └ label(3); beside(4) is a sibling of inner.
function setup() {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const names = ['', 'outer', 'inner', 'label', 'beside'];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      log.push(`${ev.type}@${names[lid % 10]}`);
    },
  };
  const elementFn = (id: number) => ({ id });
  const apply = (commands: any[]) => session.applyBatch({ commands }, root, elementFn);
  const commands: any[] = [];
  for (const [id, parent] of [
    [1, null],
    [2, 1],
    [3, 2],
    [4, 1],
  ]) {
    commands.push({ op: 'create', id, type: 'View', props: {} }, { op: 'insert', id, parent });
    if (id === 3) continue;
    commands.push({ op: 'event', id, type: 'pressin', listener: { id: id! + 10 } });
    commands.push({ op: 'event', id, type: 'pressout', listener: { id: id! + 20 } });
  }
  apply(commands);
  const keyOf = (id: number) => bn.key(session.nodes.get(id).handle);
  const send = (type: string, id: number, heldMs = 0, extra: any = { pageX: 1, pageY: 2 }) =>
    session.dispatchFromNative(root, elementFn, null, keyOf(id), type, heldMs, extra);
  return { session, apply, send, elementFn, keyOf, take: () => log.splice(0) };
}

test('every listening node around the press hears it once, from the inside out', () => {
  const { send, take } = setup();
  assert.equal(send('pressin', 2), 1);
  assert.equal(send('pressout', 2), 1);
  assert.deepEqual(take(), ['pressin@inner', 'pressin@outer', 'pressout@inner', 'pressout@outer']);
  assert.equal(send('pressout', 2), 0, 'an end without a start reaches no one');
  assert.deepEqual(take(), []);
});

test('a second press ends the first one before it starts', () => {
  const { send, take } = setup();
  send('pressin', 2);
  send('pressin', 4);
  assert.deepEqual(take(), [
    'pressin@inner',
    'pressin@outer',
    'pressout@inner',
    'pressout@outer',
    'pressin@beside',
    'pressin@outer',
  ]);
});

// Chromium 159.0.8154.6: a click in a <button disabled> stays inside it. What listens at the root, as React and
// Octane do on the web, hears none.
test('a disabled button takes a press and a click: nothing in it or around it hears them', () => {
  const { apply, send, take } = setup();
  apply([
    { op: 'update', id: 2, props: { 'data-bake-button': true, disabled: true }, previous: {} },
    ...[1, 2, 3].map((id) => ({ op: 'event', id, type: 'click', listener: { id: id + 30 } })),
  ]);
  send('pressin', 2);
  send('pressout', 2);
  send('click', 2);
  assert.deepEqual(take(), []);
  send('pressin', 3);
  send('pressout', 3);
  send('click', 3);
  assert.deepEqual(take(), []);
  // The one around it still has its own.
  send('click', 4);
  assert.deepEqual(take(), ['click@outer']);
  apply([{ op: 'update', id: 2, props: { 'data-bake-button': true }, previous: {} }]);
  send('click', 3);
  assert.deepEqual(take(), ['click@label', 'click@inner', 'click@outer']);
  // An enabled button in a disabled one.
  apply([{ op: 'update', id: 1, props: { 'data-bake-button': true, disabled: true }, previous: {} }]);
  for (const type of ['pressin', 'pressout', 'click']) send(type, 2);
  assert.deepEqual(take(), []);
  // Only a button does so.
  for (const props of [{ disabled: true }, { 'data-bake-button': true, 'aria-disabled': 'true' }]) {
    apply([{ op: 'update', id: 1, props, previous: { 'data-bake-button': true, disabled: true } }]);
    send('click', 2);
    assert.deepEqual(take(), ['click@inner', 'click@outer'], JSON.stringify(props));
  }
});

// Chromium 159.0.8154.6: a checkbox in a <button disabled> toggles, and the root hears no click.
test('a switch in a disabled button still toggles, and no button hears its click', () => {
  const { session, apply, send, take } = setup();
  apply([
    { op: 'create', id: 5, type: 'Switch', props: {} },
    { op: 'insert', id: 5, parent: 2 },
    { op: 'event', id: 1, type: 'click', listener: { id: 31 } },
    { op: 'event', id: 2, type: 'click', listener: { id: 32 } },
  ]);
  send('click', 5);
  assert.deepEqual(take(), ['click@inner', 'click@outer']);
  assert.equal(session.nodes.get(5).lastChecked, true);
  apply([{ op: 'update', id: 2, props: { 'data-bake-button': true, disabled: true }, previous: {} }]);
  send('click', 5);
  assert.deepEqual(take(), []);
  assert.equal(session.nodes.get(5).lastChecked, false);
});

test('a disabled node hears no start, and one disabled while pressed still hears the end', () => {
  const { apply, send, take } = setup();
  apply([{ op: 'update', id: 2, props: { disabled: true }, previous: {} }]);
  send('pressin', 2);
  send('pressout', 2);
  assert.deepEqual(take(), ['pressin@outer', 'pressout@outer']);
  send('pressin', 1);
  apply([{ op: 'update', id: 1, props: { disabled: true }, previous: {} }]);
  send('pressout', 1);
  assert.deepEqual(take(), ['pressin@outer', 'pressout@outer']);
});

test('a node that is gone hears nothing, the ones around it still hear the end', () => {
  const { apply, send, take } = setup();
  send('pressin', 2);
  take();
  apply([
    { op: 'remove', id: 2, parent: 1 },
    { op: 'destroy', id: 2 },
  ]);
  send('pressout', 1);
  assert.deepEqual(take(), ['pressout@outer']);
});

// What the core and a host send for a quick tap whose view goes away after the lift.
test('a view removed after a quick tap got its one press, and only the node around it hears the end', () => {
  const { apply, send, take } = setup();
  apply([
    { op: 'event', id: 2, type: 'press', listener: { id: 32 } },
    { op: 'event', id: 1, type: 'press', listener: { id: 31 } },
  ]);
  send('pressin', 2, 40);
  send('press', 2);
  // An `onPress` listener gets the DOM event, whose type is `click`.
  assert.deepEqual(take(), ['pressin@inner', 'pressin@outer', 'click@inner', 'click@outer']);
  apply([
    { op: 'remove', id: 2, parent: 1 },
    { op: 'destroy', id: 2 },
  ]);
  send('pressout', 1, 40);
  send('pressout', 1, 40);
  assert.deepEqual(take(), ['pressout@outer']);
});

test('the event says where the finger is and how long it was down', () => {
  const { session, send, take } = setup();
  const seen: any[] = [];
  session.registerRefListener(2, 'pressin', (event: any) => seen.push(event));
  send('pressin', 2, 100, { pageX: 7, pageY: 9 });
  take();
  assert.equal(seen.length, 1, 'plain JavaScript listens with addEventListener');
  assert.deepEqual([seen[0].type, seen[0].heldMs, seen[0].pageX, seen[0].pageY], ['pressin', 100, 7, 9]);
});

// root └ page(1) └ list(2) └ slot(3) └ button(4), in plain JavaScript: one listener per slot reads the row.
test.each([false, true])('a list slot that gets another row ends the press for the old row (recycleItems %s)', (recycle) => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const pool = createListSlotPool(1);
  const data = Array.from({ length: 100 }, (_, index) => 'row ' + index);
  const [slot] = pool.update(data, 1, (item: string) => item, recycle).slots;
  let row = slot.index;
  slot.subscribe((index: number) => void (row = index));
  const root = { dispatchEvent: (_: number, event: any) => pool.onBind(event) };
  const elementFn = (id: number) => ({ id });
  const commands: any[] = [];
  for (const [id, type] of [
    [1, 'View'],
    [2, 'List'],
    [3, 'View'],
    [4, 'View'],
  ] as const) {
    commands.push({ op: 'create', id, type, props: {} }, { op: 'insert', id, parent: id === 1 ? null : id - 1 });
  }
  commands.push({ op: 'event', id: 2, type: 'bind', listener: { id: 100 } });
  session.applyBatch({ commands }, root, elementFn);
  for (const type of ['pressin', 'pressout']) {
    session.registerRefListener(1, type, () => log.push(`${type} page`));
    session.registerRefListener(4, type, () => log.push(`${type} ${data[row]}`));
  }
  const send = (type: string, id: number, value = 0) =>
    session.dispatchFromNative(root, elementFn, null, bn.key(session.nodes.get(id).handle), type, value, null);

  send('pressin', 4);
  assert.deepEqual(log.splice(0), ['pressin row 0', 'pressin page']);
  send('bind', 2, 0);
  assert.deepEqual(log, [], 'the same row again keeps its press');
  send('bind', 2, 7);
  assert.equal(row, 7);
  assert.deepEqual(log.splice(0), ['pressout row 0', 'pressout page'], 'at once');
  send('pressout', 4);
  assert.deepEqual(log, [], 'the end the core sends at lift reaches no one');
  send('pressin', 4);
  send('pressout', 4);
  assert.deepEqual(log, ['pressin row 7', 'pressin page', 'pressout row 7', 'pressout page']);
});

test('a press that is used up sends no click, to no element around it and once only', () => {
  const { apply, send, take, session, elementFn, keyOf } = setup();
  const commands = [1, 2, 3, 4].map((id) => ({ op: 'event', id, type: 'click', listener: { id: id + 30 } }));
  apply(commands);
  let useUp: any;
  let holder = 12;
  const root = { dispatchEvent: (lid: number, event: any) => lid === holder && (useUp = event.useUp) };
  const hold = () => {
    session.dispatchFromNative(root, elementFn, null, keyOf(2), 'pressin', 0, {});
    useUp();
  };
  // The click may name the pressed element or one in it.
  for (const id of [2, 3]) {
    hold();
    assert.equal(send('click', id), 1);
    assert.deepEqual(take(), [], `click at ${id}`);
    send('click', id);
    assert.notDeepEqual(take(), [], 'the next click is a press again');
  }
  // The finger left: a click elsewhere is another one, and so is the click of the next press.
  hold();
  send('click', 1);
  assert.deepEqual(take(), ['click@outer'], 'a tap on the row beside the button');
  send('click', 4);
  assert.deepEqual(take(), ['click@beside', 'click@outer']);
  send('pressin', 2);
  take();
  send('click', 2);
  assert.deepEqual(take(), ['click@inner', 'click@outer']);
  // The element around the pressed one has the long press: a click on it or in it is used up.
  holder = 11;
  for (const id of [2, 1, 4]) {
    hold();
    send('click', id);
    assert.deepEqual(take(), [], `click at ${id}`);
  }
});

test('a used press ends a little after its pressout, and a normal press starts no timer', () => {
  vi.useFakeTimers();
  try {
    const { apply, send, take, session, elementFn, keyOf } = setup();
    apply([{ op: 'event', id: 2, type: 'click', listener: { id: 32 } }]);
    let useUp: any;
    const root = { dispatchEvent: (lid: number, event: any) => lid === 12 && (useUp = event.useUp) };
    const down = () => session.dispatchFromNative(root, elementFn, null, keyOf(2), 'pressin', 0, {});
    const click = () => {
      take();
      send('click', 2);
      return take();
    };
    down();
    send('pressout', 2);
    assert.equal(vi.getTimerCount(), 0);
    for (const [wait, heard] of [
      [149, []],
      [150, ['click@inner']],
    ] as const) {
      down();
      assert.equal(useUp(), true);
      vi.advanceTimersByTime(5000);
      send('pressout', 2);
      vi.advanceTimersByTime(wait);
      assert.deepEqual(click(), heard, `${wait} ms after the end`);
      assert.equal(vi.getTimerCount(), 0);
    }
    // The timer of an earlier press does not end a later one.
    down();
    useUp();
    send('pressout', 2);
    vi.advanceTimersByTime(100);
    down();
    useUp();
    vi.advanceTimersByTime(100);
    assert.deepEqual(click(), []);
  } finally {
    vi.useRealTimers();
  }
});

test('a press in a button that is disabled by now cannot be used up', () => {
  const { apply, session, elementFn, keyOf } = setup();
  let useUp: any;
  const root = { dispatchEvent: (lid: number, event: any) => lid === 11 && (useUp = event.useUp) };
  session.dispatchFromNative(root, elementFn, null, keyOf(2), 'pressin', 0, {});
  const mark = (value: unknown) => apply([{ op: 'update', id: 2, props: { 'data-bake-button': value } }]);
  mark('disabled');
  assert.equal(useUp(), false);
  mark(true);
  assert.equal(useUp(), true);
});
