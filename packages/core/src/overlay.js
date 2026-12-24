export function update(active, id, entry) {
  if (entry) active.set(id, entry);
  else active.delete(id);
}

// Active entries arrive in show order. Stable sorting preserves that order on level changes.
export function ordered(entries) {
  return [...entries].sort((a, b) => a.level - b.level);
}

// Layers from the lowest to the highest on the screen: as in the stack, but never below one they are inside.
export function painted(stack) {
  const rest = [...stack];
  const free = (x) => !rest.some((outer) => outer !== x && outer.el.contains(x.el));
  return stack.map(() => rest.splice(rest.findIndex(free), 1)[0]);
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
