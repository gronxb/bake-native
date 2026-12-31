import { afterEach, expect, test, vi } from 'vitest';
import { attachScrollMotion } from './scroll-motion.js';

afterEach(() => vi.useRealTimers());

function mount(clientHeight = 200, scrollHeight = 670, snapToInterval?: number, onLift?: () => void) {
  vi.useFakeTimers();
  const events: string[] = [];
  const element = Object.assign(new EventTarget(), {
    children: [],
    clientHeight,
    scrollHeight,
    scrollLeft: 0,
    scrollTop: 0,
    removeAttribute() {},
    scrollTo({ top }: { top: number }) {
      this.scrollTop = top;
    },
  });
  const record = (phase: string) => (event: any) => events.push(phase + event.nativeEvent.contentOffset.y);
  const cancelRef: { current: (() => void) | null } = { current: null };
  const dispose = attachScrollMotion(
    element,
    () => ({
      pagingEnabled: true,
      snapToInterval,
      onScrollBeginDrag: record('start'),
      onScrollEndDrag: (event: unknown) => {
        record('lift')(event);
        onLift?.();
      },
      onMomentumScrollEnd: record('end'),
    }),
    cancelRef,
  );
  const fire = (type: string, offset = element.scrollTop, deltaY = 80) => {
    element.scrollTop = offset;
    element.dispatchEvent(Object.assign(new Event(type), { touches: [], deltaY }));
  };
  return { element, events, fire, dispose, cancelRef };
}

test('a carousel resized during a drag settles once on the new interval', () => {
  vi.useFakeTimers();
  const element = Object.assign(new EventTarget(), {
    clientWidth: 240,
    scrollWidth: 1440,
    scrollLeft: 0,
    scrollTop: 0,
    scrollTo({ left }: { left: number }) {
      this.scrollLeft = left;
    },
  });
  const events: string[] = [];
  const dispose = attachScrollMotion(element, () => ({
    horizontal: true,
    snapToInterval: element.clientWidth,
    onScrollBeginDrag: () => events.push('start'),
    onScrollEndDrag: () => events.push('lift'),
    onMomentumScrollEnd: () => events.push('end' + element.scrollLeft),
  }));
  const fire = (type: string) => element.dispatchEvent(new Event(type));
  fire('touchstart');
  fire('touchmove');
  element.scrollLeft = 155;
  fire('scroll');
  element.clientWidth = 200;
  fire('touchend');
  fire('scrollend');
  vi.advanceTimersByTime(350);
  expect(events).toEqual(['start', 'lift', 'end200']);
  dispose();
});

test('a stationary touch interrupts a fling without starting another drag or settling under the finger', () => {
  const { fire, events, dispose } = mount();
  fire('touchstart');
  fire('touchmove');
  fire('scroll', 40);
  fire('touchend');
  fire('scroll', 220);
  fire('touchstart');
  fire('scroll', 280);
  fire('scrollend');
  vi.runAllTimers();
  expect(events).toEqual(['start40', 'lift40']);
  fire('touchend');
  vi.runAllTimers();
  fire('scroll', 200);
  fire('scrollend');
  expect(events).toEqual(['start40', 'lift40', 'end200']);
  dispose();
});

test('an imperative scroll stays off grid, even after a tap or a wheel at the boundary', () => {
  const { element, fire, events, dispose } = mount(150, 500);
  fire('touchstart');
  fire('touchend');
  fire('wheel', 0, -80);
  element.scrollTo({ top: 130 });
  fire('scroll');
  fire('scrollend');
  vi.runAllTimers();
  expect(element.scrollTop).toBe(130);
  expect(events).toEqual([]);
  dispose();
});

test('wheel ticks share a drag across per-tick scrollends until the trackpad is quiet', () => {
  const { fire, events, dispose } = mount();
  fire('wheel');
  fire('scroll', 80);
  fire('scrollend');
  vi.advanceTimersByTime(90);
  fire('wheel');
  fire('scroll', 164);
  fire('scrollend');
  vi.advanceTimersByTime(90);
  expect(events).toEqual(['start80']);
  vi.runAllTimers();
  fire('scroll', 200);
  fire('scrollend');
  expect(events).toEqual(['start80', 'lift164', 'end200']);
  fire('wheel');
  fire('scroll', 370);
  dispose();
  vi.runAllTimers();
  expect(events).toEqual(['start80', 'lift164', 'end200', 'start370']);
});

test('touch interruption ends wheel drag but defers settling until lift', () => {
  const { fire, events, dispose } = mount();
  fire('wheel');
  fire('scroll', 140);
  fire('touchstart');
  fire('scrollend');
  vi.runAllTimers();
  expect(events).toEqual(['start140', 'lift140']);
  fire('touchend');
  vi.runAllTimers();
  expect(events).toEqual(['start140', 'lift140', 'end200']);
  dispose();
});

test.each([
  [324, 300],
  [325, 350],
  [326, 350],
])('a short last page rounds %i to %i', (from, to) => {
  const { fire, events, dispose } = mount(160, 510, 150);
  fire('touchstart');
  fire('touchmove');
  fire('scroll', from);
  fire('touchend');
  fire('scrollend');
  expect(events).toEqual(['start' + from, 'lift' + from]);
  fire('scroll', to);
  fire('scrollend');
  expect(events).toEqual(['start' + from, 'lift' + from, 'end' + to]);
  dispose();
});

test('a wheel at the far edge cannot claim an immediate scroll back into the viewport', () => {
  const { element, fire, events, dispose } = mount(150, 500);
  fire('scroll', 350);
  fire('wheel', 350, 40);
  element.scrollTo({ top: 130 });
  fire('scroll');
  fire('scrollend');
  vi.runAllTimers();
  expect(element.scrollTop).toBe(130);
  expect(events).toEqual([]);
  dispose();
});

test.each(['touch', 'wheel'])('a scroll requested on %s release supersedes snapping', (input) => {
  const { element, fire, events, dispose } = mount(150, 500, 150, () => element.scrollTo({ top: 130 }));
  if (input === 'touch') {
    fire('touchstart');
    fire('touchmove');
  } else {
    fire('wheel');
  }
  fire('scroll', 80);
  if (input === 'touch') fire('touchend');
  vi.advanceTimersByTime(150);
  fire('scroll');
  fire('scrollend');
  vi.runAllTimers();
  expect(element.scrollTop).toBe(130);
  expect(events).toEqual(['start80', 'lift80']);
  dispose();
});

test.each([-5, Infinity, NaN, 0])('paging ignores an invalid interval of %s', (value) => {
  const { element, fire, events, dispose } = mount(150, 500, value);
  fire('wheel');
  fire('scroll', 80);
  vi.runAllTimers();
  expect(element.scrollTop).toBe(150);
  expect(events).toEqual(['start80', 'lift80', 'end150']);
  dispose();
});

test('a smooth ref scroll can take over at lift before its first frame moves', () => {
  const { element, fire, events, dispose, cancelRef } = mount(150, 500, 150, () => cancelRef.current?.());
  fire('wheel');
  fire('scroll', 80);
  vi.advanceTimersByTime(150);
  expect(element.scrollTop).toBe(80);
  fire('scroll', 106);
  fire('scroll', 130);
  fire('scrollend');
  vi.runAllTimers();
  expect(element.scrollTop).toBe(130);
  expect(events).toEqual(['start80', 'lift80']);
  dispose();
  expect(cancelRef.current).toBeNull();
});

test.each(['touchend', 'touchcancel'])('%s ignores fingers outside the scroll view', (type) => {
  const { element, events, fire, dispose } = mount();
  fire('touchstart');
  fire('touchmove');
  fire('scroll', 137);
  element.dispatchEvent(Object.assign(new Event(type), { touches: [{ identifier: 9 }], targetTouches: [] }));
  vi.runAllTimers();
  expect(events).toEqual(['start137', 'lift137', 'end200']);
  dispose();
});

test('a short drag can lift before its first scroll event is delivered', () => {
  const { element, events, fire, dispose } = mount();
  fire('touchstart');
  fire('touchmove');
  element.scrollTop = 137;
  fire('touchend');
  fire('scroll');
  fire('scrollend');
  vi.runAllTimers();
  expect(events).toEqual(['start137', 'lift137', 'end200']);
  dispose();
});

test('fingers on different descendants of one scroll view release together', () => {
  const { element, events, fire, dispose } = mount();
  const contact = (type: string, identifier: number) =>
    element.dispatchEvent(
      Object.assign(new Event(type), { changedTouches: [{ identifier }], touches: [], targetTouches: [] }),
    );
  contact('touchstart', 1);
  fire('touchmove');
  fire('scroll', 137);
  contact('touchstart', 2);
  contact('touchend', 1);
  fire('scrollend');
  vi.runAllTimers();
  expect(events).toEqual(['start137']);
  contact('touchend', 2);
  vi.runAllTimers();
  expect(events).toEqual(['start137', 'lift137', 'end200']);
  dispose();
});

test('a stationary ancestor does not claim a nested pan or the next imperative scroll', () => {
  const { element, events, fire, dispose } = mount();
  fire('touchstart');
  fire('touchmove');
  fire('touchend');
  fire('scroll', 137);
  fire('scrollend');
  vi.runAllTimers();
  expect(events).toEqual([]);
  expect(element.scrollTop).toBe(137);
  dispose();
});

test('a continued child pan cannot reclaim a parent ref scroll until a new touch', () => {
  const { element, events, fire, dispose, cancelRef } = mount();
  fire('touchstart');
  fire('touchmove');
  cancelRef.current?.();
  fire('scroll', 137);
  fire('scrollend');
  fire('touchmove');
  fire('touchend');
  vi.runAllTimers();
  expect(element.scrollTop).toBe(137);
  expect(events).toEqual([]);
  fire('touchstart');
  fire('touchmove');
  fire('scroll', 170);
  fire('touchend');
  vi.runAllTimers();
  expect(events).toEqual(['start170', 'lift170', 'end200']);
  dispose();
});
