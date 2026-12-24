import type { PointerEvent } from 'react';
import { StyleSheet, View, transform } from '@bake-native/react';
import { Pose } from './views';

// The contact rings, trails and pinch line of ../../src/TouchTrace.tsrx.

const hidden = () => transform().scale(0);
const trailLength = 6;
type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

type Slot = {
  index: number;
  pointer: number | null;
  last: Point | null;
  released: number;
  points: Point[];
  ring: Pose;
  dots: { i: number; pose: Pose }[];
};
export type Trace = {
  slots: Slot[];
  box: { x: number; y: number; width: number; height: number };
  span: Pose;
  visible: boolean;
};

export function makeTrace(): Trace {
  const slots = [0, 1].map((index) => ({
    index,
    pointer: null,
    last: null,
    released: 0,
    points: [],
    ring: new Pose(),
    dots: Array.from({ length: trailLength }, (_, i) => ({ i, pose: new Pose() })),
  }));
  return { slots, box: { x: 0, y: 0, width: 0, height: 0 }, span: new Pose(), visible: false };
}

function localPoint(trace: Trace, e: PointerEvent) {
  return { x: e.clientX - trace.box.x, y: e.clientY - trace.box.y };
}

export function traceDown(trace: Trace, e: PointerEvent<HTMLElement>) {
  const slot = trace.slots.find((s) => s.pointer === null);
  if (!slot) return;
  trace.box = e.currentTarget.getBoundingClientRect();
  slot.pointer = e.pointerId;
  slot.points = [];
  slot.last = localPoint(trace, e);
  slot.released = 0;
  trace.visible = true;
}

export function traceMove(trace: Trace, e: PointerEvent) {
  const slot = trace.slots.find((s) => s.pointer === e.pointerId);
  if (!slot || !slot.last) return;
  const next = localPoint(trace, e);
  if (distance(slot.points[0] ?? slot.last, next) > 5) {
    slot.points.unshift(slot.last);
    slot.points.length = Math.min(trailLength, slot.points.length);
  }
  slot.last = next;
}

export function traceUp(trace: Trace, e: PointerEvent) {
  const slot = trace.slots.find((s) => s.pointer === e.pointerId);
  if (!slot) return;
  slot.pointer = null;
  slot.released = performance.now();
}

export function drawTrace(trace: Trace) {
  if (!trace.visible) return;
  const now = performance.now();
  let visible = false;
  for (const s of trace.slots) {
    if (!s.last) continue;
    const scale = s.pointer === null ? Math.max(0, 1 - (now - s.released) / 270) : 1;
    s.ring.set(transform().translate(s.last.x, s.last.y).scale(scale));
    for (const dot of s.dots) {
      const point = s.points[dot.i];
      dot.pose.set(
        point
          ? transform()
              .translate(point.x, point.y)
              .scale(scale * (1 - dot.i / 7))
          : hidden(),
      );
    }
    if (scale > 0) visible = true;
    else s.last = null;
  }
  const [a, b] = trace.slots;
  if (a.pointer !== null && b.pointer !== null && a.last && b.last) {
    const dx = b.last.x - a.last.x,
      dy = b.last.y - a.last.y;
    trace.span.set(
      transform()
        .translate((a.last.x + b.last.x) / 2, (a.last.y + b.last.y) / 2)
        .rotate((Math.atan2(dy, dx) * 180) / Math.PI)
        .scale(Math.hypot(dx, dy), 1),
    );
  } else trace.span.set(hidden());
  trace.visible = visible;
}

// A View's defaults (position, border) come before the class rules: the rules a View needs from
// ../../src/styles.css are repeated inline. The ring is 30 px inside a 2 px border, as there.
const styles = StyleSheet.create({
  hidden: { position: 'absolute', transform: 'scale(0)' },
  ring: {
    position: 'absolute',
    transform: 'scale(0)',
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderStyle: 'solid',
  },
});

function Finger({ slot }: { slot: Slot }) {
  return (
    <View className={slot.index === 0 ? 'touch-slot' : 'touch-slot second'}>
      {slot.dots.map((dot) => (
        <View key={dot.i} className="touch-dot" ref={dot.pose.ref()} style={styles.hidden} />
      ))}
      <View className="touch-ring" ref={slot.ring.ref()} style={styles.ring}>
        <View className="touch-center" />
      </View>
    </View>
  );
}

export function TouchTrace({ trace }: { trace: Trace }) {
  return (
    <View className="touch-overlay" aria-hidden="true">
      <View className="touch-span" ref={trace.span.ref()} style={styles.hidden} />
      <Finger slot={trace.slots[0]} />
      <Finger slot={trace.slots[1]} />
    </View>
  );
}
