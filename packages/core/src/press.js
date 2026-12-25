// A press as an app hears it: the event of `onPress` and `onLongPress`, and the rule that a long press
// uses the press up. Every renderer uses this module, and so can an app without one.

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

/**
 * Runs `onLongPress` when the press that began with `start` (`pressin`, or `pointerdown` on the web) has
 * lasted `delay` ms. No click follows then, neither for the pressed element nor for one around it. On a
 * native target that element must listen for clicks (signal/press-events.js).
 * The result cancels it: call it when the press ends.
 */
export function startLongPress(start, onLongPress, delay) {
  const native = start?.nativeEvent ?? start;
  const event = pressEvent(start);
  const wait = typeof delay === 'number' && delay >= 0 ? delay : 500;
  const timer = setTimeout(
    () => {
      if (typeof native?.useUp === 'function') native.useUp();
      else if (typeof window !== 'undefined') takeNextClick(window);
      onLongPress(event);
    },
    Math.max(0, wait - (native?.heldMs ?? 0)),
  );
  return () => clearTimeout(timer);
}
