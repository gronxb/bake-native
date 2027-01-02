import {
  backdrop,
  cycle,
  inherit,
  locked,
  ordered,
  reachable,
  release,
  restore,
  returnTo,
  route,
  trap,
  update,
} from './overlay.js';
import { webLayers } from './back-handler.js';
import { focusAsTab, inRowOrder, isTabStop, keepTabIn, stopFrom, tabRank } from './web-tab-order.js';

export function overlayOptions(props) {
  const passThrough = props.passThrough ?? false;
  const trapFocus = trap(passThrough, props.trapFocus ?? !passThrough);
  const level = Number.isFinite(props.level) ? props.level : 0;
  const color = backdrop(props);
  const { onRequestClose, onPressOutside } = props;
  return { level, passThrough, trapFocus, color, onRequestClose, onPressOutside };
}

const containers = new WeakMap();
const owners = new WeakMap();

function createContainer(container) {
  const doc = container.ownerDocument;
  const active = new Map();
  const inert = new Set();
  const observer = new doc.defaultView.MutationObserver(settle);
  let stack = [];
  let current;
  let focused; // where the focus last was, and where it came from
  let place; // a range in it, as in Chromium. The browser moves it when that is removed: Tab goes on from there
  let before;
  let left; // the closed layer that had the focus, until its trap has closed too
  let events;
  let styles;
  let press;
  let untrap; // ends `trapTab`, while a layer keeps the focus
  let shown = []; // the layers in the browser's top layer, lowest first
  const inRows = (root) =>
    inRowOrder(
      [...root.querySelectorAll('button,input,textarea,select,a[href],[tabindex],[contenteditable]')].filter(isTabStop),
    );
  const byRank = (els) => [...els].sort((a, b) => tabRank(a) - tabRank(b));
  const focusable = (root) => byRank(inRows(root));

  // The controls of each layer that the focus may be in. Those of a layer inside another one are only in the inner one.
  const groups = () =>
    reachable(stack).map(({ el }, i, layers) =>
      inRows(el).filter((control) => !layers.slice(i + 1).some((above) => above.el.contains(control))),
    );

  // The controls the focus may be on, in Tab order: layer after layer.
  const controls = () => (reachable(stack).length ? groups().flatMap(byRank) : focusable(container));

  // Where Tab goes when the control that had the focus cannot have it any more.
  function fromPlace(back) {
    if (doc.activeElement === focused) place.selectNodeContents(focused); // a disabled one can still have the focus
    const open = reachable(stack);
    const at = open.findLastIndex((x) => x.el.contains(place.startContainer));
    if (at < 0) return undefined;
    const layers = groups();
    const beyond = back ? layers.slice(0, at) : layers.slice(at + 1);
    return stopFrom(layers[at], place, back, open[at].el) ?? beyond.flatMap(byRank).at(back ? -1 : 0);
  }

  // Removing the focused element leaves the focus on the body. It still counts as where it was.
  const position = () => (doc.activeElement === doc.body ? focused : doc.activeElement);

  function hit(e) {
    const target = doc.elementFromPoint(e.clientX, e.clientY);
    const child = stack.findLast((x) => x.el !== target && x.el.contains(target));
    return route(stack, child);
  }

  function listen() {
    events = new AbortController();
    const on = (type, fn) =>
      container.addEventListener(type, fn, { capture: true, passive: false, signal: events.signal });
    styles = doc.createElement('style');
    styles.textContent = '[data-bake-pass] > * {pointer-events:auto} [data-bake-locked]{overflow:hidden!important}';
    doc.head.append(styles);
    on('pointerdown', (e) => {
      press = e.button === 0 && e.isPrimary ? { start: hit(e), id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    });
    const drag = (e) => Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8;
    on('pointermove', (e) => {
      if (press?.id === e.pointerId && drag(e)) press = null;
    });
    on('pointercancel', (e) => {
      if (press?.id === e.pointerId) press = null;
    });
    on('pointerup', (e) => {
      if (press?.id !== e.pointerId) return;
      const { start } = press;
      const dragged = drag(e);
      press = null;
      release(start, hit(e), dragged);
    });
    on('focusin', (e) => {
      // `autoFocus` acts before the effect that shows its layer.
      const opening = e.target.closest('.bake-modal');
      if (!current || (opening && !active.has(opening)) || reachable(stack).some((x) => x.el.contains(e.target))) {
        before = e.relatedTarget;
        focused = e.target;
        (place ??= doc.createRange()).selectNodeContents(focused);
        const layer = stack.findLast((x) => x.el.contains(focused));
        if (layer) layer.last = focused;
      } else (restore(controls(), focused, current.last) ?? current.el).focus();
    });
    // A click beside every control takes the focus away. Chromium sends the same event when a control is
    // removed, before it is, or hidden. Then the focus still counts as inside its layer.
    on('focusout', ({ target }) =>
      doc.defaultView.queueMicrotask(() => {
        if (
          focused === target &&
          target.checkVisibility({ visibilityProperty: true }) &&
          doc.activeElement === doc.body
        )
          focused = undefined;
      }),
    );
    const contain = (e) => {
      const inside = stack.findLast((x) => x.el !== e.target && x.el.contains(e.target));
      if (locked(stack, inside)) e.preventDefault();
    };
    on('wheel', contain);
    on('touchmove', contain);
  }

  // After the handlers of the app, as the browser does. A handler that stops the event leaves Tab to the browser.
  // The rest of the root is inert then, but from the last control Tab can leave the root.
  function trapTab(e) {
    const inside = e.composedPath().includes(container);
    if (inside) {
      e.preventDefault();
      const stops = controls();
      const from = doc.activeElement;
      const next = stops.includes(from) || !place ? undefined : fromPlace(e.shiftKey);
      focusAsTab(next ?? cycle(stops, from, e.shiftKey) ?? current.el);
    }
    return inside;
  }

  // Puts the layers above the whole page. The browser stacks popovers in the order they are shown, so all
  // above the first change are shown again. Without popovers a layer stays where its styles put it.
  function raise() {
    const next = stack.map((x) => x.el).filter((el) => el.showPopover && el.isConnected);
    const open = shown.filter((el) => el.matches(':popover-open'));
    const kept = open.filter((el) => next.includes(el));
    const same = next.findIndex((el, i) => el !== kept[i]);
    const above = same < 0 ? [] : next.slice(same);
    for (const el of open) if (above.includes(el) || !next.includes(el)) el.hidePopover();
    for (const el of above) {
      // The renderers have given the focus already. The browser would do it again for each show.
      const auto = [...el.querySelectorAll('[autofocus]')];
      for (const x of auto) x.autofocus = false;
      // Never in the HTML of a server: the browser hides a popover until a script shows it.
      el.popover = 'manual';
      el.showPopover();
      for (const x of auto) x.autofocus = true;
    }
    shown = next;
  }

  // Makes everything in `els` inert, except the layers and the ways down to them.
  function isolate(els, layers) {
    for (const el of els) {
      if (el.inert || layers.some((x) => x.el === el)) continue;
      if (layers.some((x) => el.contains(x.el))) isolate(el.children, layers);
      else {
        el.inert = true;
        inert.add(el);
      }
    }
  }

  // The browser closes a popover whose element moves in the page, and content can mount beside a trap.
  function settle() {
    raise();
    if (current?.el.isConnected) {
      const layers = reachable(stack);
      isolate(container.children, layers);
      // A lower layer can be inside one of them.
      isolate(
        stack.filter((x) => !layers.includes(x)).map((x) => x.el),
        layers,
      );
    }
    observer.disconnect();
    for (const { el } of stack)
      for (let up = el.parentElement; up; up = up === container ? null : up.parentElement)
        observer.observe(up, { childList: true });
  }

  function leave(closed, trapped) {
    inherit(left ? [...stack, left] : stack, closed);
    const from = position();
    const inside = closed.el.contains(from);
    // The trap is gone with the closed layer. It closes next, and the focus moves then.
    if (current && (closed.el.contains(current.el) || !current.el.isConnected)) {
      if (inside) left ??= closed;
      return;
    }
    if (!left && !inside && !(trapped && !stack.some((x) => x.el.contains(from)))) return;
    const live = controls().filter((el) => !closed.el.contains(el));
    const dest =
      returnTo(stack, left ?? closed, live) ?? (current || trapped ? restore(live, null, current?.last) : undefined);
    left = undefined;
    (dest ?? current?.el)?.focus({ preventScroll: true });
  }

  function refresh(closed) {
    const prev = current;
    const next = ordered(active.values());
    if (!stack.length && next.length) listen();
    if (stack.length !== next.length || stack.some((v, i) => v !== next[i])) press = null;
    stack = next;
    webLayers(container, stack, events.signal);
    container.toggleAttribute('data-bake-locked', locked(stack, null));
    stack.forEach(({ el }, i) => (el.style.zIndex = String(100000 + i)));
    for (const el of inert) el.inert = false;
    inert.clear();
    current = reachable(stack)[0];
    if (current) untrap ??= keepTabIn(doc, trapTab);
    else untrap = untrap?.();
    settle();
    if (closed) leave(closed, closed === prev);
    else if (current !== prev) {
      const dest = restore(focusable(current?.el ?? container), null, current?.last);
      (dest ?? current?.el)?.focus({ preventScroll: true });
    }
    if (!stack.length) {
      place = undefined;
      events.abort();
      styles.remove();
      containers.delete(container);
    }
  }

  const opener = (el) => (el.contains(doc.activeElement) ? before : doc.activeElement);

  // Keep the identity of one show across prop changes, including level changes.
  return (el, options) => {
    const prev = active.get(el);
    const changed = !prev || !options || ['level', 'trapFocus', 'passThrough'].some((k) => prev[k] !== options[k]);
    update(active, el, options && Object.assign(prev ?? { el, opener: opener(el) }, options));
    if (changed) refresh(!options && prev);
  };
}

// A removed layer can already be detached when the renderer runs cleanup.
export function syncOverlay(el, options) {
  if (!el) return;
  let container = owners.get(el);
  if (!container) {
    if (!options) return;
    container = el.closest('[data-bake-root], #root');
    if (!container) {
      container = el.parentElement;
      while (container.parentElement && container.parentElement !== el.ownerDocument.body)
        container = container.parentElement;
    }
    owners.set(el, container);
  }
  if (!options) owners.delete(el);
  if (!containers.has(container)) containers.set(container, createContainer(container));
  containers.get(container)(el, options);
}
