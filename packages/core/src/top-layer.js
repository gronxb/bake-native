// The layers of an app in the browser's top layer, where no ancestor clips, moves or fades them. A manual
// popover has no rules of its own for the focus, Escape or the page behind it: web-overlay.js keeps those.

/** The layers that leave the page: the lowest blocker and all above it, as `place_layers` in bake-core. */
export function windowLayers(stack) {
  const first = stack.findIndex((layer) => !layer.passThrough);
  return first < 0 ? [] : stack.slice(first).map((layer) => layer.el);
}

/** `el` is in the top layer. An element that is removed, or moved in the tree, is not any more. */
export const isOnTop = (el) => el.popover === 'manual' && el.matches(':popover-open');

/**
 * Puts `next` in the top layer in this order, and what else is in `shown` back in the page. Gives back what
 * is on top. The browser has no order to set: a layer opens above all others, so those above one that
 * changes are opened again. In a browser without popovers every layer stays in the page.
 */
export function placeOnTop(shown, next) {
  const layers = next.filter((el) => el.isConnected && el.showPopover);
  for (const el of shown) if (!layers.includes(el)) el.popover = null;
  const rest = shown.filter((el) => layers.includes(el));
  let same = 0;
  while (same < layers.length && rest[same] === layers[same] && isOnTop(layers[same])) same++;
  for (const el of layers.slice(same)) {
    const again = isOnTop(el);
    const focused = el.ownerDocument.activeElement;
    if (again) el.hidePopover();
    el.popover = 'manual';
    el.showPopover();
    // The browser moves the focus to a control with `autofocus` each time.
    if (again && el.ownerDocument.activeElement !== focused) focused?.focus({ preventScroll: true });
  }
  return layers;
}
