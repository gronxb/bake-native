// Pull to refresh in a browser (docs/design/pull-to-refresh/cases.json). A renderer attaches one to the element of its
// scroller, and tells it the props after each commit that changes them.
import { spinWebElement, webSpinnerStyle } from './activity-indicator.js';
import {
  FAR_ENOUGH,
  answerRefresh,
  cancel,
  createRefresh,
  move,
  pullOwner,
  release,
  setOnRefresh,
  setRefreshing,
  shows,
  touch,
} from './refresh-pull.js';

const SIDE = 24;
const REST = ['pointermove', 'pointerup', 'pointercancel'];
const states = new WeakMap();

const styleOf = (element) => element.ownerDocument.defaultView.getComputedStyle(element);

/** The px of content above the top edge that the reader sees. */
function above(element) {
  const { scrollTop } = element;
  if (scrollTop > 0) return scrollTop;
  const room = element.scrollHeight - element.clientHeight;
  // A reversed column starts at its bottom edge and counts down from 0.
  return room > 0 && styleOf(element).flexDirection === 'column-reverse' ? room + scrollTop : 0;
}

function ownerOf(target) {
  const scrollers = [];
  for (let element = target; element; element = element.parentElement) {
    const px = above(element);
    const state = states.get(element);
    if (px > 0 || state) scrollers.push({ element, above: px, onRefresh: state?.onRefresh === true });
  }
  return pullOwner(scrollers)?.element;
}

/**
 * Where the spinner goes: a shadow tree around the content. The box's own children belong to the renderer, and the app's
 * `:first-child` or `> * + *` rules count them. A shadow root cannot be taken off again, so a later attach finds it.
 */
function treeOf(box) {
  if (!box.shadowRoot) box.attachShadow({ mode: 'open' }).append(box.ownerDocument.createElement('slot'));
  return box.shadowRoot;
}

function createSpinner(box) {
  const { ownerDocument: document } = box;
  // It stands at the top of the box's area whatever is scrolled, below a safe area, and takes no room there.
  const place = document.createElement('div');
  const ring = place.appendChild(document.createElement('div'));
  const style = styleOf(box);
  place.setAttribute('aria-hidden', 'true');
  Object.assign(place.style, {
    position: 'sticky',
    top: `max(0px, calc(env(safe-area-inset-top, 0px) - ${box.getBoundingClientRect().top}px))`,
    zIndex: '1',
    flex: 'none',
    alignSelf: 'stretch',
    // The top of a reversed column is its end.
    order: style.flexDirection === 'column-reverse' ? '9999' : '-9999',
    height: '0',
    // A gap before the first row is only there in a flex box.
    marginBottom: `-${(style.display.endsWith('flex') && parseFloat(style.rowGap)) || 0}px`,
    pointerEvents: 'none',
  });
  const { borderWidth, ...look } = webSpinnerStyle(SIDE);
  Object.assign(ring.style, look, {
    borderWidth: `${borderWidth}px`,
    display: 'block',
    width: `${SIDE}px`,
    height: `${SIDE}px`,
    margin: '0 auto',
  });
  let stop = null;
  return {
    /** Draws what `shows` gives, except 0. */
    draw(now) {
      const stays = typeof now === 'string';
      const way = stays ? 1 : Math.min(1, now / FAR_ENOUGH);
      place.style.transform = `translateY(${(stays ? FAR_ENOUGH / 2 : Math.min(now, FAR_ENOUGH)) - SIDE / 2}px)`;
      place.style.opacity = String(way);
      if (stays) stop ??= spinWebElement(ring);
      // Only when loading begins: a second write would announce it a second time.
      const loads = now === 'loads';
      if (loads === (place.getAttribute('role') === 'progressbar')) return;
      if (loads) {
        // The only words there are: we have none of our own in the reader's language.
        const name = box.getAttribute('aria-label');
        if (name) place.setAttribute('aria-label', name);
        place.setAttribute('role', 'progressbar');
      } else place.removeAttribute('role');
      place.setAttribute(loads ? 'aria-busy' : 'aria-hidden', 'true');
      place.removeAttribute(loads ? 'aria-hidden' : 'aria-busy');
    },
    show: () => place.parentNode || box.shadowRoot.prepend(place),
    remove() {
      stop?.();
      place.remove();
    },
  };
}

/**
 * `commit(run)` calls `run` and commits every update that it made before it returns.
 * `update` tells the props after a commit. `disconnect` ends it: an event that still runs is then not answered.
 */
export function attachWebRefresh(box, commit) {
  const state = createRefresh(false, false);
  let props = { refreshing: false, onRefresh: undefined };
  let start = null;
  // The `pointerdown` of the touch, until a pull ends its press.
  let pointer = null;
  let spinner = null;
  let gone = false;
  // The app's own inline `overscroll-behavior-y` while ours is there.
  let kept = null;
  states.set(box, state);
  treeOf(box);

  function draw() {
    const now = gone ? 0 : shows(state);
    if (now === 0) {
      spinner?.remove();
      spinner = null;
      return;
    }
    spinner ??= createSpinner(box);
    spinner.show();
    spinner.draw(now);
  }

  /**
   * What is under the finger hears the same as when the browser scrolls: a `pointercancel`, then no move and no release.
   * The window stops them, as React's capture handlers run at its root, above the box. The finger still leaves
   * (`pointerout`, `pointerleave`), so what began when it entered ends.
   */
  function endPress(target) {
    const down = pointer;
    pointer = null;
    if (!down) return;
    const { defaultView: view } = box.ownerDocument;
    target.dispatchEvent(new view.PointerEvent('pointercancel', down));
    const swallow = (event) => {
      if (event.pointerId !== down.pointerId) return;
      event.stopPropagation();
      if (event.type !== 'pointermove')
        for (const type of REST) view.removeEventListener(type, swallow, { capture: true });
    };
    for (const type of REST) view.addEventListener(type, swallow, { capture: true });
  }

  const onDown = (event) => {
    pointer = event;
  };
  const onStart = (event) => {
    const [finger] = event.touches;
    if (event.touches.length > 1) cancel(state);
    else {
      start = { x: finger.clientX, y: finger.clientY };
      // The owner is chosen here and stays for the whole touch.
      touch(state, ownerOf(event.target) === box ? above(box) : Infinity);
    }
    draw();
  };
  const onMove = (event) => {
    if (state.pull === null) return;
    const [finger] = event.touches;
    // The browser scrolls already, so it does not give the touch back.
    if (event.cancelable) move(state, finger.clientX - start.x, finger.clientY - start.y);
    else cancel(state);
    if (state.pull !== null) event.preventDefault();
    if (state.pull > 0) endPress(event.target);
    draw();
  };
  const onEnd = () => {
    if (!release(state)) return draw();
    draw();
    answerRefresh(
      () => commit(() => void props.onRefresh()),
      () => (gone ? null : props.refreshing),
      (refreshing) => {
        setRefreshing(state, refreshing);
        draw();
      },
    );
  };
  const onCancel = () => {
    cancel(state);
    draw();
  };

  function listen(on) {
    const change = on ? 'addEventListener' : 'removeEventListener';
    box[change]('pointerdown', onDown, { capture: true });
    box[change]('touchstart', onStart, { passive: true });
    // Not passive, as a pull stops the scroll. So a box without `onRefresh` must not have it.
    box[change]('touchmove', onMove, { passive: false });
    box[change]('touchend', onEnd);
    box[change]('touchcancel', onCancel);
    if (on && styleOf(box).overscrollBehaviorY === 'auto') {
      kept = box.style.overscrollBehaviorY;
      box.style.overscrollBehaviorY = 'contain';
    } else if (!on && kept !== null) {
      if (box.style.overscrollBehaviorY === 'contain') box.style.overscrollBehaviorY = kept;
      kept = null;
    }
  }

  return {
    update(next) {
      const { refreshing, onRefresh } = props;
      props = { refreshing: next.refreshing === true, onRefresh: next.onRefresh };
      const hears = Boolean(next.onRefresh);
      if (hears !== Boolean(onRefresh)) {
        setOnRefresh(state, hears);
        listen(hears);
      }
      // Only a change, or the answer above, ends the wait of a pull.
      if (props.refreshing !== refreshing) setRefreshing(state, props.refreshing);
      draw();
    },
    disconnect() {
      gone = true;
      if (props.onRefresh) listen(false);
      states.delete(box);
      draw();
    },
  };
}
