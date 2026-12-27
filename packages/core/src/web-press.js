// A press on the web: when it begins, and its one end. Every renderer uses this module, and so can an app
// without one. On a native target the engine decides both (signal/press-events.js).
import { pressIsTaken } from './inner-button.js';

/** The `pointerdown` of the press that a button follows, as long as it lasts. */
const followed = new WeakMap();

/**
 * Whether this `pointerdown` begins a press of the button that hears it: the first finger or the main mouse
 * button, where no disabled button takes it and no other pointer presses the button already.
 */
export function beginsPress(event) {
  const down = event.nativeEvent ?? event;
  if (down.isPrimary === false || down.button || pressIsTaken(event)) return false;
  return (followed.get(event.currentTarget) ?? down) === down;
}

/** What `onPressOut` gets. The button hears no event of its own for a lift outside it, so this names it. */
function pressOutEvent(event, button, start) {
  const at = event.clientX === undefined ? start : event;
  return {
    type: 'pressout',
    nativeEvent: event,
    currentTarget: button,
    target: start.target,
    pointerId: start.pointerId,
    pointerType: start.pointerType,
    clientX: at.clientX,
    clientY: at.clientY,
    pageX: at.pageX,
    pageY: at.pageY,
    timeStamp: event.timeStamp,
    preventDefault() {},
    stopPropagation() {},
  };
}

/**
 * Follows the press that began with the `pointerdown` `start`, and calls `end` once: when that pointer lifts
 * or lets go of the main mouse button anywhere, leaves the button or is taken by the browser for a scroll, when the window loses the focus, or when
 * the next press shows that the lift got lost. The button may be disabled by then. A button that is gone gets no end.
 *
 * `end` runs after the listeners of the lift and before its click. The result drops the press without an end.
 */
export function holdWebPress(start, end) {
  const button = start.currentTarget;
  const down = start.nativeEvent ?? start;
  const win = button.ownerDocument.defaultView;
  const follows = new AbortController();
  const { signal } = follows;
  const captured = { capture: true, signal };
  let lift;
  let timer;
  followed.set(button, down);
  const drop = () => {
    follows.abort();
    clearTimeout(timer);
    followed.delete(button);
  };
  const finish = (event) => {
    drop();
    if (button.isConnected) end(pressOutEvent(lift ?? event, button, down));
  };
  // The window hears the lift first, so that no handler can hide it. The end waits for those handlers.
  const lifted = (event) => {
    if (lift || event.pointerId !== down.pointerId) return;
    lift = event;
    win.addEventListener(event.type, finish, { signal });
    timer = setTimeout(finish);
  };
  for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, lifted, captured);
  // One of these is next where a handler stopped the lift, or hid it from the window. While another mouse button
  // stays down, the main one sends no `pointerup` at all, only a `mouseup`.
  const isMouse = down.pointerType === 'mouse';
  win.addEventListener('mouseup', (event) => (lift || (isMouse && event.button === 0)) && finish(event), captured);
  // A click without that ID, as `button.click()` sends it, says nothing about this press.
  const clicked = (event) => (lift || event.pointerId === down.pointerId) && finish(event);
  win.addEventListener('click', clicked, captured);
  // A lift can get lost, for example in a menu of the system. The next press of that kind ends this one.
  const again = (event) => event.isPrimary && event.pointerType === down.pointerType && finish(event);
  win.addEventListener('pointerdown', again, captured);
  // Not captured: the `blur` of an element does not come here.
  win.addEventListener('blur', (event) => lift || finish(event), { signal });
  const left = (event) => event.pointerId === down.pointerId && finish(event);
  button.addEventListener('pointerleave', left, { signal });
  return drop;
}
