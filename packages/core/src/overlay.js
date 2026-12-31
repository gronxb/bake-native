// `active` is in show order. A layer that is shown goes to the end, and the open layers inside it after it:
// layers that open in one change are shown with the inner one first.
export function update(active, id, entry) {
  if (!entry) return active.delete(id);
  const inside = active.has(id) ? [] : [...active].filter(([, x]) => entry.el.contains(x.el));
  active.set(id, entry);
  for (const [key, x] of inside) {
    active.delete(key);
    active.set(key, x);
  }
}

// Stable sorting keeps the show order within a level, also after a level change.
export function ordered(entries) {
  return [...entries].sort((a, b) => a.level - b.level);
}

export function route(stack, child) {
  const layer = stack.findLast((x) => x === child || !x.passThrough);
  return { layer, outside: layer !== child };
}

export function release(start, end, dragged) {
  if (!dragged && start.outside && end.outside && start.layer === end.layer) start.layer.onPressOutside?.();
}

export function trap(passThrough, trapFocus) {
  if (passThrough && trapFocus) throw new TypeError('Cannot trap focus in a pass-through overlay');
  return trapFocus;
}

export function scope(stack) {
  return stack.findLast((x) => x.trapFocus);
}

// The layers that may hold the focus while one traps it: the highest trap and all above it.
export function reachable(stack) {
  const top = scope(stack);
  return top ? stack.slice(stack.indexOf(top)) : [];
}

// A layer that was opened from `closed` goes back to where `closed` was opened from.
export function inherit(stack, closed) {
  for (const x of stack) if (closed.el.contains(x.opener)) x.opener = closed.opener;
}

// The opener of `layer`. A dead one can be in a layer that is still to close in the same change.
export function returnTo(stack, layer, live) {
  if (live.includes(layer.opener)) return layer.opener;
  const owner = stack.find((x) => x.el.contains(layer.opener));
  return (
    owner &&
    returnTo(
      stack.filter((x) => x !== owner),
      owner,
      live,
    )
  );
}

export function restore(live, opener, last) {
  return [opener, last].find((x) => live.includes(x)) ?? live[0];
}

export function cycle(live, current, reverse) {
  const order = reverse ? [...live].reverse() : live;
  return order[order.indexOf(current) + 1] ?? order[0];
}

export function close(stack, handlers, ime) {
  if (ime) return true;
  const target = stack.findLast((x) => !x.passThrough || x.onRequestClose);
  if (!target) return [...handlers].reverse().some((fn) => fn() === true);
  target.onRequestClose?.();
  return true;
}

export function locked(stack, inside) {
  return !inside && stack.some((x) => !x.passThrough);
}

export function backdrop({ backdropColor, transparent }) {
  return backdropColor ?? (transparent ? 'transparent' : '#ffffff');
}
