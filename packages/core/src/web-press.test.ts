import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { beginsPress, holdWebPress } from './web-press.js';

/** A window and a button that count their listeners. The real browser runs in tests/press-out. */
function setup() {
  let count = 0;
  const counted = <T extends EventTarget>(target: T) => {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type: string, listener: any, options: any) => {
      count += 1;
      options.signal.addEventListener('abort', () => (count -= 1));
      add(type, listener, options);
    };
    return target;
  };
  const win = counted(new EventTarget());
  const button: any = Object.assign(counted(new EventTarget()), {
    ownerDocument: { defaultView: win },
    isConnected: true,
    parentElement: null,
    contains: () => true,
  });
  const down = (more = {}) => ({
    currentTarget: button,
    target: null,
    pointerId: 1,
    isPrimary: true,
    button: 0,
    ...more,
  });
  const send = (type: string, pointerId?: number, target: EventTarget = win) =>
    target.dispatchEvent(Object.assign(new Event(type), pointerId === undefined ? {} : { pointerId, clientX: 7 }));
  return { win, button, down, send, listeners: () => count };
}

test('a press begins with the first finger or the main button of the mouse', () => {
  const { down } = setup();
  assert.equal(beginsPress(down()), true);
  assert.equal(beginsPress({ ...down(), nativeEvent: down() }), true);
  assert.equal(beginsPress(down({ button: 2 })), false);
  assert.equal(beginsPress(down({ isPrimary: false })), false);
});

for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur'])
  test(`${type} ends the press once and leaves no listener`, () => {
    const { button, down, send, listeners } = setup();
    const ends: any[] = [];
    holdWebPress(down(), (event) => void (assert.equal(listeners(), 0), ends.push(event)));
    assert.ok(listeners() > 0);
    const target = type === 'pointerleave' ? button : undefined;
    const pointer = type === 'blur' ? undefined : 1;
    send(type, pointer, target);
    for (const later of ['pointerup', 'mouseup', 'click', 'blur']) send(later, 1);
    assert.equal(ends.length, 1);
    assert.equal(ends[0].type, 'pressout');
    assert.equal(ends[0].currentTarget, button);
    assert.equal(listeners(), 0);
  });

test('another pointer does not end it, and begins no second press of the button', () => {
  const { button, down, send } = setup();
  let ends = 0;
  const first = down();
  holdWebPress(first, () => (ends += 1));
  assert.equal(beginsPress(first), true);
  assert.equal(beginsPress(down({ pointerId: 2 })), false);
  for (const type of ['pointerup', 'pointercancel']) send(type, 2);
  send('pointerleave', 2, button);
  assert.equal(ends, 0);
  send('pointerup', 1);
  assert.equal(ends, 0, 'the listeners of the lift come first');
  send('mouseup');
  assert.equal(ends, 1);
  assert.equal(beginsPress(down({ pointerId: 2 })), true);
});

test('a lift that a handler stopped still ends it, before the click, or by itself', () => {
  vi.useFakeTimers();
  try {
    for (const next of ['mouseup', 'click', 'time']) {
      const { win, down, send } = setup();
      let ends = 0;
      holdWebPress(down(), () => (ends += 1));
      win.addEventListener('pointerup', (event) => event.stopImmediatePropagation(), {
        capture: true,
        signal: new AbortController().signal,
      });
      send('pointerup', 1);
      assert.equal(ends, 0);
      if (next === 'time') vi.runAllTimers();
      else send(next);
      assert.equal(ends, 1, next);
      vi.runAllTimers();
      assert.equal(ends, 1, next);
    }
  } finally {
    vi.useRealTimers();
  }
});

test('a lift that the window never hears ends with the mouse button or the click of that pointer', () => {
  const sends = (win: EventTarget, type: string, more: object) =>
    win.dispatchEvent(Object.assign(new Event(type), { clientX: 9, ...more }));
  const start = (pointerType: string) => {
    const { win, down, listeners } = setup();
    const ends: any[] = [];
    holdWebPress(down({ pointerType }), (event) => void ends.push(event));
    return { win, ends, listeners };
  };
  const mouse = start('mouse');
  sends(mouse.win, 'mouseup', { button: 2 });
  assert.equal(mouse.ends.length, 0, 'another button');
  sends(mouse.win, 'mouseup', { button: 0 });
  assert.deepEqual([mouse.ends.length, mouse.ends[0].clientX, mouse.listeners()], [1, 9, 0]);
  const finger = start('touch');
  sends(finger.win, 'mouseup', { button: 0 });
  for (const more of [{}, { pointerId: -1 }]) sends(finger.win, 'click', more);
  assert.equal(finger.ends.length, 0, 'a mouse, `button.click()` and the keyboard are not this finger');
  sends(finger.win, 'click', { pointerId: 1 });
  assert.deepEqual([finger.ends.length, finger.listeners()], [1, 0]);
});

test('a lift that got lost blocks no later press', () => {
  const { down, win } = setup();
  let ends = 0;
  holdWebPress(down({ pointerType: 'mouse' }), () => (ends += 1));
  const next = (more: object) => {
    const event = down({ pointerType: 'mouse', ...more });
    const { pointerId, pointerType, isPrimary } = event as any;
    win.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId, pointerType, isPrimary }));
    return beginsPress(event);
  };
  assert.equal(next({ pointerId: 2, pointerType: 'touch' }), false);
  assert.equal(next({ pointerId: 3, isPrimary: false }), false);
  assert.equal(ends, 0);
  assert.equal(next({}), true);
  assert.equal(ends, 1);
});

test('a dropped press and a button that is gone get no end', () => {
  for (const gone of [false, true]) {
    const { button, down, send, listeners } = setup();
    let ends = 0;
    const drop = holdWebPress(down(), () => (ends += 1));
    if (gone) button.isConnected = false;
    else drop();
    send('pointerup', 1);
    send('click');
    assert.equal(ends, 0);
    assert.equal(listeners(), 0);
  }
});
