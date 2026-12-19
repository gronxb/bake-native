import { afterEach, expect, test, vi } from 'vitest';
import { createElement as h, createRef, Profiler } from 'react';
import { Animated as A, type ViewRef } from './index.js';
import { resolveAnimatedStyle, setAnimationScheduler } from './animated-core.js';
import { reactRenderer } from './native-reconciler.js';
import { createSignalViewRefs } from '../../core/src/signal/view-ref.js';

afterEach(() => {
  setAnimationScheduler();
  vi.unstubAllGlobals();
});

function clock() {
  let time = 0,
    id = 0;
  const queue = new Map<number, () => void>();
  setAnimationScheduler({
    now: () => time,
    requestFrame(fn: () => void) {
      queue.set(++id, fn);
      return id;
    },
    cancelFrame(key: number) {
      queue.delete(key);
    },
  });
  return (ms: number) => {
    time += ms;
    const frame = [...queue.values()];
    queue.clear();
    frame.forEach((fn) => fn());
    return queue.size;
  };
}

const linear = (value: A.Value, toValue = 10) => A.timing(value, { toValue, duration: 100, easing: A.Easing.linear });

test('offsets preserve the displayed value across flatten and extract, and listener IDs detach independently', () => {
  const value = new A.Value(3);
  const listener = vi.fn();
  const id = value.addListener(listener);
  value.setOffset(5);
  value.flattenOffset();
  expect(value.__getValue()).toBe(8);
  value.extractOffset();
  value.setValue(2);
  expect(listener).toHaveBeenLastCalledWith({ value: 10 });
  value.removeListener(id);
  value.setValue(4);
  expect(listener).toHaveBeenCalledTimes(2);
  value.addListener(listener);
  value.removeAllListeners();
  value.setValue(1);
  value.stopAnimation((v) => expect(v).toBe(9));
  expect(listener).toHaveBeenCalledTimes(2);
});

test('piecewise ranges, chained interpolation, units and extrapolation on both sides', () => {
  const v = new A.Value(-1);
  const x = v.interpolate({ inputRange: [0, 1, 3], outputRange: [10, 20, 50], extrapolateLeft: 'identity' });
  const angle = v.interpolate({ inputRange: [0, 2], outputRange: ['0deg', '360deg'], extrapolate: 'clamp' });
  const percent = x.interpolate({ inputRange: [10, 20], outputRange: ['0% 5%', '100% 15%'] });
  expect(x.__getValue()).toBe(-1);
  expect(angle.__getValue()).toBe('0deg');
  const fn = vi.fn();
  const id = angle.addListener(fn);
  v.setValue(1);
  expect(fn).toHaveBeenCalledWith({ value: '180deg' });
  angle.removeListener(id);
  v.setValue(2);
  expect(x.__getValue()).toBe(35);
  expect(percent.__getValue()).toBe('250% 30%');
  v.setValue(4);
  expect(angle.__getValue()).toBe('360deg');
  expect(x.__getValue()).toBe(65);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(() => v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '1%'] })).toThrow();
});

test('easing and mixed static and live transforms preserve function order', () => {
  const e = A.Easing;
  expect(e.in(e.quad)(0.5)).toBe(0.25);
  expect(e.out(e.cubic)(0.5)).toBe(0.875);
  expect(e.inOut(e.quad)(0.75)).toBe(0.875);
  expect(e.bezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3);
  const v = new A.Value(1);
  const resolved = resolveAnimatedStyle([
    { width: 2 },
    {
      opacity: v,
      transform: [
        { translateX: v },
        { translateY: 5 },
        { scaleX: v },
        { scaleY: 3 },
        { rotateZ: '90deg' },
        { scale: 2 },
      ],
    },
  ]);
  expect(resolved.bindings.size).toBe(1);
  expect(resolved.style.width).toBe(2);
  v.setValue(2);
  expect(resolved.readOpacity()).toBe(1);
  expect(String(resolved.readTransform())).toBe(
    'translate(2px, 0px) translate(0px, 5px) scale(2, 1) scale(1, 3) rotate(90deg) scale(2)',
  );
});

test('timing delay, stop, restart, replacement and explicit reset cancel pending frames', () => {
  const tick = clock();
  const v = new A.Value(0);
  const done = vi.fn();
  const a = A.timing(v, { duration: 100, delay: 20, toValue: 1, easing: A.Easing.linear });
  a.start(done);
  tick(10);
  expect(v.__getValue()).toBe(0);
  tick(60);
  expect(v.__getValue()).toBe(0.5);
  v.stopAnimation((n) => expect(n).toBe(0.5));
  expect(done).toHaveBeenCalledWith({ finished: false });
  expect(tick(100)).toBe(0);
  a.start(done);
  linear(v).start(done);
  expect(tick(100)).toBe(0);
  expect(done.mock.calls.map(([r]) => r.finished)).toEqual([false, false, true]);
  a.reset();
  a.start(done);
  tick(120);
  expect(v.__getValue()).toBe(1);
  expect(done).toHaveBeenLastCalledWith({ finished: true });
});

test.each([5, 20, 30])('spring settles with damping %i, even when frames are dropped', (damping) => {
  const tick = clock();
  const v = new A.Value(0);
  const done = vi.fn();
  A.spring(v, { toValue: 1, damping }).start(done);
  tick(100);
  expect(v.__getValue()).toBeGreaterThan(0);
  expect(v.__getValue()).toBeLessThan(1);
  expect(tick(5000)).toBe(0);
  expect(v.__getValue()).toBe(1);
  expect(done).toHaveBeenCalledWith({ finished: true });
});

test('decay slows down and comes to rest', () => {
  const tick = clock();
  const v = new A.Value(0);
  A.decay(v, { velocity: 1 }).start();
  tick(100);
  const first = v.__getValue();
  tick(100);
  expect(v.__getValue()).toBeLessThan(first * 2);
  expect(tick(3000)).toBe(0);
  expect(v.__getValue()).toBeCloseTo(333, 0);
});

test('parallel interrupts siblings only when requested', () => {
  const tick = clock();
  for (const stopTogether of [false, true]) {
    const x = new A.Value(0),
      y = new A.Value(0);
    const done = vi.fn();
    A.parallel([linear(x), linear(y)], { stopTogether }).start(done);
    tick(50);
    x.setValue(0);
    expect(tick(50)).toBe(0);
    expect(y.__getValue()).toBe(stopTogether ? 5 : 10);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ finished: false });
  }
});

test('sequence, stagger, delay and finite loops finish in order and can be cancelled mid-delay', () => {
  const tick = clock();
  const x = new A.Value(0),
    y = new A.Value(0);
  const done = vi.fn();
  const group = A.loop(A.sequence([A.delay(20), A.stagger(50, [linear(x), linear(y)])]), { iterations: 2 });
  group.start(done);
  group.stop();
  expect(tick(50)).toBe(0);
  group.start(done);
  for (let i = 0; i < 2; i++) {
    tick(20);
    tick(50);
    expect([x.__getValue(), y.__getValue()]).toEqual([5, 0]);
    tick(50);
    expect([x.__getValue(), y.__getValue()]).toEqual([10, 5]);
    tick(50);
  }
  expect(done.mock.calls).toEqual([[{ finished: false }], [{ finished: true }]]);
  expect(tick(100)).toBe(0);
});

test.each(['View', 'Text', 'Image'] as const)(
  'Animated.%s writes both properties over 60 frames with zero extra React commits',
  (name) => {
    const tick = clock();
    const value = new A.Value(0);
    const angle = value.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
    const session = { setOpacityDirect: vi.fn(() => true), setTransformDirect: vi.fn(() => true) };
    vi.stubGlobal('__bakeViewRefs', createSignalViewRefs(session));
    const commits = vi.fn(),
      batches = vi.fn();
    const root = reactRenderer.createRoot({
      id: 'native',
      events: { classify: () => null },
      updates: { classify: () => 'update' },
      getPublicInstance: (_, id) => ({ id }),
      prepareBatch: () => ({ apply: batches }),
    });
    const ref = createRef<ViewRef>();
    try {
      root.render(
        () =>
          h(
            Profiler,
            { id: name, onRender: commits },
            h(A[name], {
              ref,
              style: { opacity: value, transform: [{ translateX: value }, { rotate: angle }] },
            }),
          ),
        {},
      );
      const writer = {
        setOpacity: vi.spyOn(ref.current!, 'setOpacity'),
        setTransform: vi.spyOn(ref.current!, 'setTransform'),
      };
      expect(commits).toHaveBeenCalledTimes(1);
      const initial = batches.mock.calls.length;
      A.timing(value, { toValue: 1, duration: 960, easing: A.Easing.linear, useNativeDriver: true }).start();
      for (let i = 1; i <= 60; i++) {
        tick(16);
        expect(writer.setOpacity).toHaveBeenLastCalledWith(i / 60);
        expect(String(writer.setTransform.mock.lastCall?.[0])).toBe(
          'translate(' + i / 60 + 'px, 0px) rotate(' + (i / 60) * 360 + 'deg)',
        );
      }
      expect(writer.setTransform).toHaveBeenCalledTimes(60);
      expect(writer.setOpacity).toHaveBeenCalledTimes(60);
      expect(session.setOpacityDirect).toHaveBeenCalledTimes(60);
      expect(session.setTransformDirect).toHaveBeenCalledTimes(60);
      expect(commits).toHaveBeenCalledTimes(1);
      expect(batches).toHaveBeenCalledTimes(initial);
    } finally {
      root.dispose();
    }
    expect(ref.current).toBeNull();
    value.setValue(0);
    expect(session.setOpacityDirect).toHaveBeenCalledTimes(60);
  },
);

test('custom animated components rerender for ordinary props and layout styles', () => {
  const width = new A.Value(20);
  const render = vi.fn((_props: { progress: number; style: { width: number } }) => null);
  const Component = A.createAnimatedComponent(render);
  const root = reactRenderer.createRoot({ id: 'native', prepareBatch: () => ({ apply() {} }) });
  try {
    root.render(() => h(Component, { progress: width, style: { width } }), {});
    root.runInput(() => width.setValue(40));
    expect(render.mock.lastCall?.[0]).toMatchObject({ progress: 40, style: { width: 40 } });
  } finally {
    root.dispose();
  }
});

test('a host declining direct writes uses React, replaces subscriptions and releases a callback ref', () => {
  const first = new A.Value(0);
  const second = new A.Value(0.5);
  const writer = { setOpacity: vi.fn(() => false) };
  vi.stubGlobal('__bakeViewRefs', { ref: () => writer });
  const cleanup = vi.fn();
  const attach = vi.fn(() => cleanup);
  const commands: any[] = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: () => null },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => ({ id }),
    prepareBatch: (_, batch) => ({ apply: () => commands.push(...batch.commands) }),
  });
  const Screen = ({ opacity }) => h(A.View, { ref: attach, style: { opacity } });
  try {
    root.render(Screen, { opacity: first });
    root.runInput(() => first.setValue(0.3));
    expect(commands.some((c) => c.op === 'update' && c.props.style.opacity === 0.3)).toBe(true);
    root.render(Screen, { opacity: second });
    root.runInput(() => first.setValue(0.1));
    expect(writer.setOpacity).toHaveBeenCalledTimes(1);
    root.runInput(() => second.setValue(0.7));
    expect(writer.setOpacity).toHaveBeenLastCalledWith(0.7);
    expect(attach).toHaveBeenCalledTimes(1);
  } finally {
    root.dispose();
  }
  expect(cleanup).toHaveBeenCalledTimes(1);
});
