// A press as an app hears it: the event of `onPress` and `onLongPress`, and the rule that a long press
// uses the press up. Every renderer uses this module, and so can an app without one.
import { pressIsTaken } from './inner-button.js';

/** The press event for the click (or the start of the press) `event`. It stops where that event stops. */
export function pressEvent(event) {
  const native = event?.nativeEvent ?? event;
  return {
    type: 'press',
    nativeEvent: {
      locationX: native?.offsetX,
      locationY: native?.offsetY,
      pageX: native?.pageX,
      pageY: native?.pageY,
      timestamp: native?.timeStamp,
    },
    stopPropagation() {
      event?.stopPropagation?.();
    },
  };
}

/** Whether a disabled button takes the web press by now. The event forgets its `currentTarget`, so `button` is kept. */
const isTakenNow = (button, target) =>
  button?.matches?.(':disabled') === true || pressIsTaken({ currentTarget: button, target });

/** The browser sends a click after a long press too. It is not for the app, but a key's click is. */
function takeNextClick(page) {
  const first = { capture: true };
  const take = (event) => {
    stop();
    if (event.detail !== 0) event.stopImmediatePropagation();
  };
  const stop = () => {
    page.removeEventListener('click', take, first);
    page.removeEventListener('pointerdown', stop, first);
  };
  page.addEventListener('click', take, first);
  page.addEventListener('pointerdown', stop, first);
}

// The long presses of one press, from the inside out: how many began, and the place of the one that stopped it.
const presses = new WeakMap();

/**
 * Runs `onLongPress` when the press that began with `start` (`pressin`, or `pointerdown` on the web) has
 * lasted `delay` ms. No click follows then, neither for the pressed element nor for one around it. On a
 * native target that element must listen for clicks (signal/press-events.js).
 * It does not run if a disabled button takes the press by then.
 * `stopPropagation()` of its event keeps the long presses around it from running.
 * The result cancels it: call it when the press ends.
 */
export function startLongPress(start, onLongPress, delay) {
  const native = start?.nativeEvent ?? start;
  const key = native?.press ?? native ?? {};
  const press = presses.get(key) ?? { began: 0, stoppedAt: Infinity };
  presses.set(key, press);
  const place = press.began++;
  const event = {
    ...pressEvent(start),
    stopPropagation() {
      press.stoppedAt = Math.min(press.stoppedAt, place);
    },
  };
  const button = start?.currentTarget;
  const target = start?.target;
  const wait = typeof delay === 'number' && delay >= 0 ? delay : 500;
  const timer = setTimeout(
    () => {
      if (place > press.stoppedAt) return;
      if (typeof native?.useUp === 'function') {
        if (native.useUp() === false) return;
      } else if (typeof window !== 'undefined') {
        if (isTakenNow(button, target)) return;
        takeNextClick(window);
      }
      onLongPress(event);
    },
    Math.max(0, wait - (native?.heldMs ?? 0)),
  );
  return () => clearTimeout(timer);
}
