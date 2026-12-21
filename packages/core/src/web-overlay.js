import { backdrop, cycle, locked, ordered, release, restore, route, scope, trap, update } from './overlay.js';
import { webLayers } from './back-handler.js';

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
  let stack = [];
  let current;
  let events;
  let styles;
  let press;
  const focusable = (root) =>
    [...root.querySelectorAll('button,input,textarea,select,a[href],[tabindex],[contenteditable]')]
      .filter(
        (el) =>
          el.tabIndex >= 0 &&
          !el.closest('[inert],:disabled,[aria-disabled=true]') &&
          el.checkVisibility({ visibilityProperty: true }),
      )
      .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));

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
    on('keydown', (e) => {
      if (!current || e.key !== 'Tab') return;
      e.preventDefault();
      (cycle(focusable(current.el), doc.activeElement, e.shiftKey) ?? current.el).focus();
    });
    on('focusin', (e) => {
      if (!current) return;
      if (current.el.contains(e.target)) current.last = e.target;
      else (restore(focusable(current.el), null, current.last) ?? current.el).focus();
    });
    const contain = (e) => {
      const inside = stack.findLast((x) => x.el !== e.target && x.el.contains(e.target));
      if (locked(stack, inside)) e.preventDefault();
    };
    on('wheel', contain);
    on('touchmove', contain);
  }

  function refresh() {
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
    current = scope(stack);
    if (current) {
      for (let el = current.el; el.parentElement && el !== container; el = el.parentElement) {
        for (const sibling of el.parentElement.children) {
          if (
            sibling === el ||
            sibling.inert ||
            stack.slice(stack.indexOf(current) + 1).some((x) => sibling.contains(x.el))
          )
            continue;
          sibling.inert = true;
          inert.add(sibling);
        }
      }
    }
    if (current !== prev) {
      const opener = prev && !stack.includes(prev) ? prev.opener : null;
      const root = current?.el ?? container;
      const dest = restore(
        focusable(root).filter((el) => !opener || !prev.el.contains(el)),
        opener,
        current?.last,
      );
      (dest ?? current?.el)?.focus({ preventScroll: true });
    }
    if (!stack.length) {
      events.abort();
      styles.remove();
      containers.delete(container);
    }
  }

  // Keep the identity of one show across prop changes, including level changes.
  return (el, options) => {
    const prev = active.get(el);
    const changed = !prev || !options || ['level', 'trapFocus', 'passThrough'].some((k) => prev[k] !== options[k]);
    update(active, el, options && Object.assign(prev ?? { el, opener: el.ownerDocument.activeElement }, options));
    if (changed) refresh();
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
