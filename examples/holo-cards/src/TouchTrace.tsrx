import { View, transform } from '@bake-native/octane';

const hidden = transform().scale(0);
const trailLength = 6;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function makeTrace$(scope) {
  const slots = [0, 1].map(index => ({
    index, pointer: null, last: null, released: 0, points: [],
    ring$: scope.signal$(null, hidden),
    dots: Array.from({ length: trailLength }, (_, i) => ({ i, pose$: scope.signal$(null, hidden) })),
  }));
  return { slots, box: { x: 0, y: 0 }, span$: scope.signal$(null, hidden), visible: false };
}

function localPoint(trace, e) {
  return { x: e.clientX - trace.box.x, y: e.clientY - trace.box.y };
}

export function traceDown(trace, e) {
  const slot = trace.slots.find(s => s.pointer === null);
  if (!slot) return;
  trace.box = e.currentTarget.getBoundingClientRect();
  slot.pointer = e.pointerId;
  slot.points = [];
  slot.last = localPoint(trace, e);
  slot.released = 0;
  trace.visible = true;
}

export function traceMove(trace, e) {
  const slot = trace.slots.find(s => s.pointer === e.pointerId);
  if (!slot) return;
  const next = localPoint(trace, e);
  if (distance(slot.points[0] ?? slot.last, next) > 5) {
    slot.points.unshift(slot.last);
    slot.points.length = Math.min(trailLength, slot.points.length);
  }
  slot.last = next;
}

export function traceUp(trace, e) {
  const slot = trace.slots.find(s => s.pointer === e.pointerId);
  if (!slot) return;
  slot.pointer = null;
  slot.released = performance.now();
}

export function drawTrace(trace) {
  if (!trace.visible) return;
  const now = performance.now();
  let visible = false;
  for (const s of trace.slots) {
    if (!s.last) continue;
    const scale = s.pointer === null ? Math.max(0, 1 - (now - s.released) / 270) : 1;
    s.ring$.set(transform().translate(s.last.x, s.last.y).scale(scale));
    for (const dot of s.dots) {
      const point = s.points[dot.i];
      dot.pose$.set(point ? transform().translate(point.x, point.y).scale(scale * (1 - dot.i / 7)) : hidden);
    }
    if (scale > 0) visible = true;
    else s.last = null;
  }
  const [a, b] = trace.slots;
  if (a.pointer !== null && b.pointer !== null) {
    const dx = b.last.x - a.last.x, dy = b.last.y - a.last.y;
    trace.span$.set(transform().translate((a.last.x + b.last.x) / 2, (a.last.y + b.last.y) / 2)
      .rotate(Math.atan2(dy, dx) * 180 / Math.PI).scale(Math.hypot(dx, dy), 1));
  } else trace.span$.set(hidden);
  trace.visible = visible;
}

function Finger({ slot }) @{
  <View class={slot.index === 0 ? 'touch-slot' : 'touch-slot second'}>
    @for (const dot of slot.dots; key dot.i) {
      <View class="touch-dot" style={{ transform: dot.pose$ }} />
    }
    <View class="touch-ring" style={{ transform: slot.ring$ }}><View class="touch-center" /></View>
  </View>
}

export function TouchTrace({ trace }) @{
  <View class="touch-overlay" aria-hidden="true">
    <View class="touch-span" style={{ transform: trace.span$ }} />
    <Finger slot={trace.slots[0]} /><Finger slot={trace.slots[1]} />
  </View>
}
