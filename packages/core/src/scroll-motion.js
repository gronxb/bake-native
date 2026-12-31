import { scrollLeftAt } from './scroll-start.js';

function validInterval(value) {
  return Number.isFinite(value) && value > 0;
}

// Native hosts deliver these events on the same channel as scroll.
function hearScroll() {}

export function scrollMotionProps(props) {
  const {
    pagingEnabled,
    snapToInterval,
    horizontal,
    onScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollEnd,
  } = props;
  const listen = onScrollBeginDrag || onScrollEndDrag || onMomentumScrollEnd;
  const interval = validInterval(snapToInterval) ? String(snapToInterval) : undefined;
  if (!pagingEnabled && !interval && !listen) return { onScroll };
  return {
    'data-bake-paging': pagingEnabled ? 'true' : undefined,
    'data-bake-snap-interval': interval,
    'data-bake-scroll-horizontal': horizontal ? 'true' : undefined,
    'data-bake-scroll-drag': listen ? 'true' : undefined,
    onScroll: onScroll || hearScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollEnd,
  };
}

// The end is reachable even when the last page is shorter than the interval.
function snap(element, horizontal, interval) {
  const size = horizontal ? element.clientWidth : element.clientHeight;
  const max = (horizontal ? element.scrollWidth : element.scrollHeight) - size;
  const step = interval || size;
  if (!(step > 0 && max > 0)) return;
  const offset = horizontal ? element.scrollLeft : element.scrollTop;
  const distance = Math.abs(offset);
  const grid = Math.round(distance / step) * step;
  const next = Math.abs(distance - max) <= Math.abs(distance - grid) ? max : grid;
  const target = Math.sign(offset) * Math.min(next, max);
  if (Math.abs(offset - target) > 0.5) {
    element.scrollTo({ [horizontal ? 'left' : 'top']: target, behavior: 'instant' });
    return horizontal ? element.scrollLeft : element.scrollTop;
  }
}

// Browsers cancel pointer streams when they take over panning. Touch end still marks
// the lift. Only the scroller that actually moved reports a drag (including nested views).
export function attachScrollMotion(element, read, cancelRef) {
  // Track contacts that started here, including on different descendants.
  // touches spans the document, while targetTouches only covers one child.
  const contacts = new Set();
  let touchOffset;
  let touching = false;
  let moved = false;
  let dragging = false;
  let pending = false;
  let correction;
  let timeout;
  let wheeling = false;
  const { horizontal } = read();
  const offset = () => (horizontal ? element.scrollLeft : element.scrollTop);
  function cancel() {
    clearTimeout(timeout);
    wheeling = dragging = pending = moved = false;
    // A nested child may keep moving after a ref took over this scrollport.
    // Only a new contact may start another drag here.
    touchOffset = undefined;
    correction = undefined;
  }
  // A smooth ref scroll won't change the offset synchronously at release.
  if (cancelRef) cancelRef.current = cancel;
  const emit = (name) => {
    const callback = read()[name];
    if (callback) {
      callback({
        currentTarget: element,
        target: element,
        nativeEvent: { contentOffset: { x: element.scrollLeft, y: element.scrollTop } },
      });
    }
  };
  function release() {
    if (!dragging) return;
    dragging = false;
    const before = offset();
    emit('onScrollEndDrag');
    if (offset() !== before) cancel();
  }
  function settle() {
    if (!pending || touching || wheeling) return;
    clearTimeout(timeout);
    // A correction generates its own scroll. Deliver its position before the
    // terminal event, even when the browser dispatches scrollend per tick.
    const { pagingEnabled, snapToInterval } = read();
    const interval = validInterval(snapToInterval) ? snapToInterval : undefined;
    if (correction === undefined && (pagingEnabled || interval)) {
      correction = snap(element, horizontal, interval);
      if (correction !== undefined) {
        quiet();
        return;
      }
    }
    pending = false;
    correction = undefined;
    emit('onMomentumScrollEnd');
  }
  function quiet() {
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      wheeling = false;
      release();
      settle();
    }, 150);
  }
  // Browsers can fire scrollend for every wheel tick. Treat the entire burst
  // as one gesture, and only begin dragging if this element actually moves.
  function wheel(event) {
    if (touching || event.ctrlKey || event.defaultPrevented) return;
    // A wheel pointing out of the scroll range belongs to an ancestor, and
    // cannot claim a subsequent imperative scroll during the quiet period.
    const delta = horizontal ? event.deltaX || (event.shiftKey && event.deltaY) : event.deltaY;
    const max = horizontal ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
    const direction = horizontal ? scrollLeftAt(element, 1) : 1;
    const position = offset() * direction;
    if (!delta || (delta * direction < 0 ? position <= 0 : position >= max)) return;
    wheeling = true;
    quiet();
  }
  function start(event) {
    for (const touch of event.changedTouches || []) contacts.add(touch.identifier);
    if (touching) return;
    touchOffset = offset();
    clearTimeout(timeout);
    if (wheeling) release();
    wheeling = false;
    touching = true;
    moved = false;
  }
  function move() {
    moved = touchOffset !== undefined;
  }
  function scroll() {
    const active = wheeling || (touching && moved);
    if (correction !== undefined && correction !== offset()) {
      correction = undefined;
      pending = false;
    }
    // Imperative scrolls have no gesture.
    if (!active && !pending) return;
    clearTimeout(timeout);
    pending = true;
    if (active && !dragging) {
      dragging = true;
      emit('onScrollBeginDrag');
    }
    if (wheeling || (!touching && !('onscrollend' in element))) quiet();
  }
  function lift(event) {
    for (const touch of event.changedTouches || []) contacts.delete(touch.identifier);
    if (contacts.size || (!event.changedTouches && event.targetTouches?.length)) return;
    // A short pan may update the offset before the browser delivers scroll.
    // Claim only a moved scrollport, leaving stationary ancestors alone.
    if (touching && moved && !dragging && offset() !== touchOffset) scroll();
    touching = false;
    release();
    // An interruption may have consumed scrollend while the second finger was down.
    if (pending) quiet();
  }
  const listeners = {
    wheel,
    touchstart: start,
    touchmove: move,
    touchend: lift,
    touchcancel: lift,
    scroll,
    scrollend: settle,
  };
  for (const [type, fn] of Object.entries(listeners)) element.addEventListener(type, fn, { passive: true });
  return () => {
    cancel();
    if (cancelRef) cancelRef.current = null;
    for (const [type, fn] of Object.entries(listeners)) element.removeEventListener(type, fn);
  };
}
