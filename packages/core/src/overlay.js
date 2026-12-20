export function update(active, id, entry) {
  if (entry) active.set(id, entry);
  else active.delete(id);
}

// Active entries arrive in show order. Stable sorting preserves that order on level changes.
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
