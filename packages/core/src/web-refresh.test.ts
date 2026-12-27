// The browser part of pull to refresh, with real touch events on elements that have only what it uses. How it looks and
// how the browser scrolls is checked in tests/e2e.
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { attachWebRefresh } from './web-refresh.js';

interface Case {
  row: string;
  name: string;
  hosts: 'all' | 'release' | 'system';
  onRefresh: boolean;
  refreshing: boolean;
  steps: { do: [string, ...any[]]; shows: number | 'waits' | 'loads' | 'follows'; sends?: number }[];
}
const { cases, farEnough } = JSON.parse(
  readFileSync(new URL('../../../docs/design/pull-to-refresh/cases.json', import.meta.url), 'utf8'),
) as { cases: Case[]; farEnough: number };

/** The window of every box. */
const view = Object.assign(new EventTarget(), {
  PointerEvent: class extends Event {
    pointerId: number;
    constructor(type: string, init: { pointerId: number; bubbles: boolean }) {
      super(type, init);
      this.pointerId = init.pointerId;
    }
  },
  getComputedStyle: (box: Box) => ({
    display: 'flex',
    flexDirection: 'column',
    rowGap: 'normal',
    ...box.style,
    overscrollBehaviorY: box.style.overscrollBehaviorY || 'auto',
  }),
});

class Box extends EventTarget {
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  writes: string[] = [];
  children: Box[] = [];
  parentElement: Box | null = null;
  shadowRoot: Box | null = null;
  listeners: string[] = [];
  get parentNode() {
    return this.parentElement;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get ownerDocument() {
    return { createElement: () => new Box(), defaultView: view };
  }
  getBoundingClientRect = () => ({ top: 0 });
  getAttribute = (name: string) => this.attributes.get(name) ?? null;
  setAttribute(name: string, value: string) {
    this.writes.push(`${name}=${value}`);
    this.attributes.set(name, value);
  }
  removeAttribute = (name: string) => void this.attributes.delete(name);
  insertBefore(child: Box, before: Box | null) {
    child.remove();
    child.parentElement = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
    return child;
  }
  appendChild = (child: Box) => this.insertBefore(child, null);
  append = this.appendChild;
  prepend = (child: Box) => this.insertBefore(child, this.firstChild);
  attachShadow = () => (this.shadowRoot = new Box());
  remove() {
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  addEventListener(type: string, ...rest: [any, any?]) {
    this.listeners.push(type);
    super.addEventListener(type, ...rest);
  }
  removeEventListener(type: string, ...rest: [any, any?]) {
    this.listeners = this.listeners.filter((name) => name !== type);
    super.removeEventListener(type, ...rest);
  }
}

const inside = (parent: Box | null) => {
  const box = new Box();
  parent?.appendChild(box);
  return box;
};
const at = (x: number, y: number) => ({ clientX: x, clientY: y });

/** A touch event at `target`, which goes up as in a browser. Returns whether it was prevented. */
function send(target: Box, type: string, touches: ReturnType<typeof at>[] = [], cancelable = true) {
  let prevented = false;
  for (let box: Box | null = target; box; box = box.parentElement) {
    const event = new Event(type, { cancelable });
    Object.defineProperty(event, 'target', { value: target });
    Object.assign(event, { touches });
    box.dispatchEvent(event);
    prevented ||= event.defaultPrevented;
  }
  return prevented;
}

function attach(box: Box, props: { refreshing?: boolean; onRefresh?: () => void }) {
  const pull = attachWebRefresh(box as never, (run: () => void) => run());
  pull.update(props);
  return pull;
}

const spinnerOf = (box: Box) => box.shadowRoot!.children.find((child) => child.style.position === 'sticky');

function looks(box: Box) {
  const place = spinnerOf(box);
  if (!place) return 0;
  if (place.getAttribute('role') === 'progressbar') return 'loads';
  return Number(place.style.opacity) * farEnough;
}

test.each(cases.filter(({ hosts }) => hosts !== 'system').map((row) => [`${row.row}: ${row.name}`, row] as const))(
  '%s',
  (_, { onRefresh, refreshing, steps }) => {
    const box = inside(null);
    let sent = 0;
    let waits = false;
    // A waiting event: its answer comes with a later step.
    let answer = () => {};
    const props = { refreshing, onRefresh: onRefresh ? () => void sent++ : undefined };
    const pull = attachWebRefresh(box as never, (run: () => void) => {
      run();
      waits = true;
      expect(looks(box), 'the spinner stays while the event waits').toBe(farEnough);
      answer();
      waits = false;
    });
    pull.update(props);
    for (let n = 0; n < steps.length; n++) {
      const [what, a, b] = steps[n].do;
      const before = sent;
      const next = steps[n + 1]?.do;
      if (what === 'touch') {
        box.scrollTop = a;
        send(box, 'touchstart', [at(0, 0)]);
      } else if (what === 'move') send(box, 'touchmove', [at(a, b)]);
      else if (what === 'cancel') send(box, 'touchcancel');
      else if (what === 'removed') pull.disconnect();
      else if (what === 'refreshing') pull.update(Object.assign(props, { refreshing: a }));
      else if (what === 'onRefresh')
        pull.update(Object.assign(props, { onRefresh: a ? () => void sent++ : undefined }));
      else if (what === 'up') {
        // In a browser the answer comes in the same event, so the step after it runs inside.
        answer = () => {
          if (next?.[0] === 'refreshing') pull.update(Object.assign(props, { refreshing: next[1] }));
          else if (next?.[0] === 'removed') pull.disconnect();
        };
        send(box, 'touchend');
        expect(sent - before).toBe(steps[n].sends ?? 0);
        if (steps[n].sends) {
          expect(waits).toBe(false);
          // Rows that go on with the touch of another pull cannot happen here: no event comes in between.
          if (next && !['refreshing', 'removed'].includes(next[0])) return;
          if (next) expect(looks(box)).toBe(steps[++n].shows);
          continue;
        }
      } else throw new Error(`no such step: ${what}`);
      const shown = steps[n].shows;
      expect(looks(box), `step ${n + 1}: ${steps[n].do}`).toBe(
        typeof shown === 'number' ? Math.min(shown, farEnough) : shown,
      );
    }
  },
);

test('only a box with onRefresh can stop a scroll', () => {
  const box = inside(null);
  const pull = attach(box, { refreshing: true });
  expect([box.listeners, box.style.overscrollBehaviorY]).toEqual([[], undefined]);
  pull.update({ refreshing: true, onRefresh() {} });
  expect(box.listeners.sort()).toEqual(['pointerdown', 'touchcancel', 'touchend', 'touchmove', 'touchstart']);
  expect(box.style.overscrollBehaviorY).toBe('contain');
  pull.update({ refreshing: true });
  expect([box.listeners, box.style.overscrollBehaviorY]).toEqual([[], undefined]);
});

test('the app keeps its own overscroll-behavior', () => {
  const during = (own: string, changed?: string) => {
    const box = inside(null);
    box.style.overscrollBehaviorY = own;
    const pull = attach(box, { onRefresh() {} });
    const seen = box.style.overscrollBehaviorY;
    if (changed) box.style.overscrollBehaviorY = changed;
    pull.disconnect();
    return [seen, box.style.overscrollBehaviorY];
  };
  expect(during('')).toEqual(['contain', '']);
  expect(during('auto')).toEqual(['contain', 'auto']);
  expect(during('none')).toEqual(['none', 'none']);
  expect(during('contain')).toEqual(['contain', 'contain']);
  // A commit of the app writes its new value while ours is there.
  expect(during('', 'none')).toEqual(['contain', 'none']);
});

test('the children of the box stay the renderer’s, also when it attaches again', () => {
  const box = inside(null);
  const row = inside(box);
  attach(box, { refreshing: true }).disconnect();
  const pull = attach(box, { refreshing: true });
  expect([box.children, box.shadowRoot!.children.length]).toEqual([[row], 2]);
  pull.disconnect();
  expect([box.children, box.shadowRoot!.children.length]).toEqual([[row], 1]);
});

test('a pull stops the scroll, any other touch does not', () => {
  const box = inside(null);
  attach(box, { onRefresh() {} });
  const drag = (top: number, x: number, y: number, cancelable = true) => {
    box.scrollTop = top;
    send(box, 'touchstart', [at(0, 0)]);
    return [send(box, 'touchmove', [at(x, y)], cancelable), send(box, 'touchmove', [at(x, y + 40)])];
  };
  expect(drag(0, 0, 10)).toEqual([true, true]);
  expect(drag(0, 0, -10)).toEqual([false, false]);
  expect(drag(0, 20, 10)).toEqual([false, false]);
  expect(drag(5, 0, 10)).toEqual([false, false]);
  // The browser scrolls already and keeps the touch.
  expect(drag(0, 0, 10, false)).toEqual([false, false]);
});

test('a pull ends the press under the finger once, any other touch leaves it', () => {
  const cancels = (...moves: [number, number][]) => {
    const box = inside(null);
    const row = inside(box);
    attach(box, { onRefresh() {} });
    const heard: unknown[] = [];
    row.addEventListener('pointercancel', (event: any) => heard.push([event.pointerId, event.bubbles]));
    box.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { pointerId: 7 }));
    send(row, 'touchstart', [at(0, 0)]);
    for (const [x, y] of moves) send(row, 'touchmove', [at(x, y)]);
    send(row, 'touchend');
    view.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 7 }));
    return heard;
  };
  expect(cancels([0, 20], [0, 40], [0, 200])).toEqual([[7, true]]);
  expect(cancels()).toEqual([]);
  expect(cancels([20, 10], [20, 200])).toEqual([]);
  expect(cancels([0, -10], [0, 200])).toEqual([]);
});

test('the rest of the pointer that pulled reaches nothing in the page, another pointer does', () => {
  const box = inside(null);
  const row = inside(box);
  attach(box, { onRefresh() {} });
  /** Whether anything in the page would hear it: the window hears it first. */
  const reaches = (type: string, pointerId: number) => {
    const event = Object.assign(new Event(type), { pointerId, stopPropagation: vi.fn() });
    view.dispatchEvent(event);
    return event.stopPropagation.mock.calls.length === 0;
  };
  const pull = (pointerId: number) => {
    box.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId }));
    send(row, 'touchstart', [at(0, 0)]);
    expect(reaches('pointermove', pointerId)).toBe(true);
    send(row, 'touchmove', [at(0, 200)]);
  };
  pull(7);
  expect(reaches('pointermove', 7)).toBe(false);
  expect([reaches('pointermove', 8), reaches('pointerup', 8)]).toEqual([true, true]);
  expect(reaches('pointerup', 7)).toBe(false);
  send(row, 'touchend');
  expect(reaches('pointerup', 7)).toBe(true);
  pull(9);
  expect(reaches('pointercancel', 9)).toBe(false);
  expect(reaches('pointermove', 9)).toBe(true);
});

test('a second finger ends the pull', () => {
  const box = inside(null);
  const onRefresh = vi.fn();
  attach(box, { onRefresh });
  send(box, 'touchstart', [at(0, 0)]);
  send(box, 'touchmove', [at(0, 200)]);
  send(box, 'touchstart', [at(0, 200), at(50, 50)]);
  expect(looks(box)).toBe(0);
  send(box, 'touchend', [at(0, 200)]);
  expect(onRefresh).not.toHaveBeenCalled();
});

test('the touch belongs to the inner scroller, and goes to the outer one only when both are at the top', () => {
  const outer = inside(null);
  const inner = inside(outer);
  const row = inside(inner);
  const refreshed: string[] = [];
  attach(outer, { onRefresh: () => refreshed.push('outer') });
  const pull = (finger = row) => {
    send(finger, 'touchstart', [at(0, 0)]);
    send(finger, 'touchmove', [at(0, 200)]);
    send(finger, 'touchend');
    return refreshed.splice(0);
  };
  expect(pull()).toEqual(['outer']);
  inner.scrollTop = 30;
  expect(pull()).toEqual([]);
  inner.scrollTop = 0;
  const own = attach(inner, { onRefresh: () => refreshed.push('inner') });
  expect(pull()).toEqual(['inner']);
  own.disconnect();
  expect(pull()).toEqual(['outer']);
});

test('the owner of a touch stays when the inner scroller gets onRefresh on the way', () => {
  const outer = inside(null);
  const inner = inside(outer);
  const refreshed: string[] = [];
  attach(outer, { onRefresh: () => refreshed.push('outer') });
  const own = attach(inner, {});
  send(inner, 'touchstart', [at(0, 0)]);
  send(inner, 'touchmove', [at(0, 50)]);
  own.update({ onRefresh: () => refreshed.push('inner') });
  send(inner, 'touchmove', [at(0, 200)]);
  send(inner, 'touchend');
  expect(refreshed).toEqual(['outer']);
});

test('a reversed column is at the top that the reader sees when it is scrolled all the way back', () => {
  const box = inside(null);
  Object.assign(box, { scrollHeight: 500, style: { flexDirection: 'column-reverse' } });
  const onRefresh = vi.fn();
  attach(box, { onRefresh });
  const pull = (top: number) => {
    box.scrollTop = top;
    send(box, 'touchstart', [at(0, 0)]);
    send(box, 'touchmove', [at(0, 200)]);
    send(box, 'touchend');
    return onRefresh.mock.calls.splice(0).length;
  };
  expect(pull(0)).toBe(0);
  expect(pull(-399)).toBe(0);
  expect(pull(-400)).toBe(1);
});

test('loading is announced once when it begins, and not again for the same value', () => {
  const box = inside(null);
  const props = { refreshing: false, onRefresh: () => pull.update({ ...props, refreshing: true }) };
  const pull = attach(box, props);
  send(box, 'touchstart', [at(0, 0)]);
  send(box, 'touchmove', [at(0, 200)]);
  const place = spinnerOf(box)!;
  expect(place.writes.splice(0)).toEqual(['aria-hidden=true']);
  send(box, 'touchend');
  expect(spinnerOf(box)).toBe(place);
  expect(place.writes.splice(0)).toEqual(['role=progressbar', 'aria-busy=true']);
  pull.update({ ...props, refreshing: true });
  pull.update({ ...props, refreshing: true, onRefresh() {} });
  expect(place.writes).toEqual([]);
});

test('the spinner has the name of its scroller, if that has one', () => {
  const [named, plain] = [inside(null), inside(null)];
  named.setAttribute('aria-label', 'Messages');
  for (const box of [named, plain]) attach(box, { refreshing: true });
  expect([named, plain].map((box) => spinnerOf(box)!.getAttribute('aria-label'))).toEqual(['Messages', null]);
});

test('another commit of the page while the event runs does not take the spinner away', () => {
  const box = inside(null);
  let during: unknown;
  const pull = attach(box, {
    onRefresh() {
      pull.update({ onRefresh() {} });
      during = looks(box);
    },
  });
  send(box, 'touchstart', [at(0, 0)]);
  send(box, 'touchmove', [at(0, 200)]);
  send(box, 'touchend');
  expect([during, looks(box)]).toEqual([farEnough, 0]);
});

test('a handler that throws leaves no spinner', () => {
  const box = inside(null);
  // Without a page around it, Node reports an error of a listener as an uncaught one.
  const errors: unknown[] = [];
  const pull = attachWebRefresh(box as never, (run: () => void) => {
    try {
      run();
    } catch (error) {
      errors.push(error);
    }
  });
  pull.update({
    onRefresh() {
      throw new Error('no network');
    },
  });
  send(box, 'touchstart', [at(0, 0)]);
  send(box, 'touchmove', [at(0, 200)]);
  send(box, 'touchend');
  expect([errors.length, looks(box)]).toEqual([1, 0]);
});
