import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMockHost, createSignalSession } from './host.js';
import { afterEach, test } from 'vitest';
import { rootKeyListener } from './keyboard.js';
import {
  FocusedInput,
  Keyboard,
  KeyboardController,
  keyboardPhaseListener,
  revealFieldDelta,
  settledKeyboardHeight,
  type KeyboardState,
} from './platform.js';

afterEach(() => {
  Keyboard._resetForTest();
  FocusedInput._resetForTest();
  delete (globalThis as Record<string, unknown>).__bakeTextFields;
  delete (globalThis as Record<string, unknown>).__bakeHostListeners;
  delete (globalThis as Record<string, unknown>).__bnModules;
  delete (globalThis as Record<string, unknown>).__bnViewport;
});

test('a root shortcut receives unfocused keys and shares the focused capture and bubble path', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  (globalThis as Record<string, unknown>).__bakeTextFields = { listenKey: rootKeyListener(session) };
  const trace: string[] = [];
  const root = { dispatchEvent: () => trace.push('field') };
  const element = (id: number) => ({ id });
  session.applyBatch({
    commands: [
      { op: 'create', id: 1, type: 'TextInput', props: {} },
      { op: 'insert', id: 1, parent: null },
      { op: 'event', id: 1, type: 'keydown', listener: { id: 1 } },
    ],
  }, root, element);
  const send = (id: number, key: string) =>
    session.dispatchFromNative(root, element, null, session.keyForId(id), 'keydown', 75, { key });
  const capture = Keyboard.addKeyListener('keydown', (event) => {
    trace.push('capture');
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    }
  }, { capture: true });
  const bubble = Keyboard.addKeyListener('keydown', (event) => {
    trace.push(event.key);
    if (event.key === 'k') event.preventDefault();
  });
  assert.equal(send(0, 'k'), 3);
  assert.equal(send(1, 'x'), 1);
  assert.equal(send(1, 'Escape'), 3);
  assert.deepEqual(trace, ['capture', 'k', 'capture', 'field', 'x', 'capture']);
  capture.remove();
  bubble.remove();
  assert.equal(bn.root().handlers, 0);
  assert.equal(send(0, 'k'), 0);
});

test('adjustResize reports a new keyboard top when switching layouts with zero overlap', () => {
  const host = new Map<string, Set<(payload: unknown) => void>>();
  const env = globalThis as Record<string, unknown>;
  env.__bakeHostListeners = host;
  const tops: number[] = [];
  Keyboard.addListener('keyboardDidShow', (event) => tops.push(event.endCoordinates.screenY));
  // Android consumes the keyboard in the window size. The numeric keyboard is
  // shorter than the text keyboard, but neither overlaps the resized viewport.
  for (const height of [540, 540, 496, 496, 540]) {
    env.__bnViewport = { width: 412, height, scale: 2.625 };
    for (const emit of host.get('__bakeKeyboard')!) {
      emit({ state: 'didShow', height: 0, visible: true, progress: 1 });
    }
  }
  assert.deepEqual(tops, [540, 496, 540]);
});

test('Keyboard receives __bakeKeyboard host events and updates state + endCoordinates', () => {
  (globalThis as Record<string, unknown>).__bnViewport = { width: 390, height: 844, scale: 3 };
  const hostMap = new Map<string, Set<(p: unknown) => void>>();
  (globalThis as Record<string, unknown>).__bakeHostListeners = hostMap;

  const seen: Array<[string, number, number, number, boolean]> = [];
  const subWillShow = Keyboard.addListener('keyboardWillShow', (e) => {
    seen.push(['willShow', e.height, e.targetHeight, e.progress, e.visible]);
  });
  const subMove = Keyboard.addListener('keyboardMove', (e) => {
    seen.push(['move', e.height, e.endCoordinates.screenY, e.progress, e.visible]);
  });
  const subDidShow = Keyboard.addListener('keyboardDidShow', (e) => {
    seen.push(['didShow', e.height, e.bottomInset, e.progress, e.visible]);
  });
  const subDidHide = Keyboard.addListener('keyboardDidHide', (e) => {
    seen.push(['didHide', e.height, e.endCoordinates.screenY, e.progress, e.visible]);
  });

  const emit = (payload: unknown) => {
    for (const fn of [...(hostMap.get('__bakeKeyboard') ?? [])]) fn(payload);
  };

  assert.equal(Keyboard.isVisible(), false);
  assert.equal(Keyboard.getHeight(), 0);

  emit({ state: 'willShow', height: 0, targetHeight: 336, bottomInset: 34, progress: 0, duration: 250, visible: true });
  emit({ state: 'move', height: 168, targetHeight: 336, bottomInset: 34, progress: 0.5, duration: 250, visible: true });
  emit({ state: 'didShow', height: 336, targetHeight: 336, bottomInset: 34, progress: 1, duration: 0, visible: true });

  assert.equal(Keyboard.isVisible(), true);
  assert.equal(Keyboard.getHeight(), 336);
  assert.equal(Keyboard.getState().bottomInset, 34);
  assert.equal(Keyboard.getState().progress, 1);

  emit({ state: 'didHide', height: 0, targetHeight: 0, bottomInset: 34, progress: 0, duration: 0, visible: false });

  assert.equal(Keyboard.isVisible(), false);
  assert.equal(Keyboard.getHeight(), 0);
  assert.deepEqual(seen, [
    ['willShow', 0, 336, 0, true],
    ['move', 168, 676, 0.5, true],
    ['didShow', 336, 34, 1, true],
    ['didHide', 0, 844, 0, false],
  ]);

  subWillShow.remove();
  subMove.remove();
  subDidShow.remove();
  subDidHide.remove();
});

test('Keyboard exposes dismissal without a global avoidance mode', () => {
  const calls: Array<[string, unknown?]> = [];
  (globalThis as Record<string, unknown>).__bnModules = {
    Keyboard: {
      dismiss: () => calls.push(['dismiss']),
    },
  };

  assert.equal('setAvoidanceMode' in Keyboard, false);
  Keyboard.dismiss();
  assert.deepEqual(calls, [['dismiss']]);
});

/** A native runtime's text-field bridge (host-runtime.js __bakeTextFields) over plain handles. */
function fakeTextFields(ids: number[]) {
  const handles = new Map(ids.map((id) => [id, { id, focus() {}, blur() {} }]));
  const watchers = new Set<(el: unknown) => void>();
  let active: number | null = null;
  let last: number | null = null;
  const focused: number[] = [];
  const bridge = {
    order: () => ids.map((id) => handles.get(id)),
    active: () => (active == null ? null : handles.get(active)),
    last: () => (last == null ? null : handles.get(last)),
    isTextField: (el: { id: number } | null) => el != null && handles.has(el.id),
    focus: (el: { id: number }) => {
      focused.push(el.id);
      move(el.id);
    },
    watch(fn: (el: unknown) => void) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
  /** The host reports focus on `id` (null: blur), as signal-driver's focus change listener does. */
  function move(id: number | null) {
    active = id;
    if (id != null) last = id;
    for (const fn of [...watchers]) fn(id == null ? { id: 999 } : handles.get(id));
  }
  (globalThis as Record<string, unknown>).__bakeTextFields = bridge;
  return { handles, move, focused };
}

test('KeyboardController.setFocusTo walks text fields in tree order and refocuses the last one', () => {
  const { handles, move, focused } = fakeTextFields([10, 20, 30]);
  const seen: unknown[] = [];
  const sub = FocusedInput.addListener((el) => seen.push(el && (el as { id: number }).id));
  move(20);
  assert.equal(FocusedInput.current(), handles.get(20));
  assert.equal(KeyboardController.canFocus('prev'), true);
  assert.equal(KeyboardController.setFocusTo('next'), true);
  assert.equal(FocusedInput.current(), handles.get(30));
  // The last field has no next one.
  assert.equal(KeyboardController.canFocus('next'), false);
  assert.equal(KeyboardController.setFocusTo('next'), false);
  assert.equal(KeyboardController.setFocusTo('prev'), true);
  // Focus on a non-text element (a toolbar button): no field is focused, the last one is kept.
  move(null);
  assert.equal(FocusedInput.current(), null);
  assert.equal(KeyboardController.setFocusTo('current'), true);
  assert.deepEqual(focused, [30, 20, 20]);
  assert.deepEqual(seen, [20, 30, 20, null, 20]);
  assert.throws(() => KeyboardController.setFocusTo('down' as never), TypeError);
  sub.remove();
});

test('KeyboardController.setFocusTo moves from a field focused before any keyboard API was used', () => {
  const { handles, move, focused } = fakeTextFields([10, 20, 30]);
  // A tap focuses Name, then pressing a Next button moves the host's focus off the field,
  // before anything has read FocusedInput.
  move(10);
  move(null);
  assert.equal(KeyboardController.setFocusTo('next'), true);
  assert.deepEqual(focused, [20]);
  assert.equal(FocusedInput.current(), handles.get(20));
});

test('keyboardPhaseListener runs start, each move, then end, and synthesizes start for end-only platforms', () => {
  const log: string[] = [];
  const listen = keyboardPhaseListener(() => ({
    onStart: (e) => log.push(`start ${e.height} ${e.progress}`),
    onMove: (e) => log.push(`move ${e.height} ${e.progress}`),
    onEnd: (e) => log.push(`end ${e.height} ${e.progress}`),
  }));
  const ev = (state: string, height: number, targetHeight: number, progress: number, visible: boolean) =>
    listen({ state, height, targetHeight, progress, visible, duration: 250, bottomInset: 0 } as never);
  ev('willShow', 0, 300, 0, true);
  ev('move', 150, 300, 0.5, true);
  ev('didShow', 300, 300, 1, true);
  ev('willHide', 300, 0, 1, false);
  ev('didHide', 0, 0, 0, false);
  // The web reports only the end.
  ev('didShow', 280, 280, 1, true);
  assert.deepEqual(log, [
    'start 300 1',
    'move 150 0.5',
    'end 300 1',
    'start 0 0',
    'end 0 0',
    'start 280 1',
    'end 280 1',
  ]);
  assert.equal(settledKeyboardHeight({ visible: true, height: 120, targetHeight: 300 } as never), 300);
  assert.equal(settledKeyboardHeight({ visible: false, height: 120, targetHeight: 0 } as never), 0);
});

test('JS scroll plans and Web use the current bake-core band calculation', () => {
  execFileSync(process.execPath, [
    fileURLToPath(new URL('../../../tools/codegen/keyboard.ts', import.meta.url)),
    '--check',
  ]);
});

test('Octane signal updates unbind a malformed toolbar instead of retaining its last transform', () => {
  const bindings: number[][] = [];
  const session = createSignalSession({
    ...createMockHost(),
    bindKeyboard: (_node: unknown, ...values: number[]) => bindings.push(values),
  });
  const send = (value: string, op = 'update') =>
    session.applyBatch(
      {
        commands: [
          { op, id: 1, type: 'bake-container', props: { 'data-bake-ime': value } },
          ...(op === 'create' ? [{ op: 'insert', id: 1 }] : []),
        ],
      },
      { dispatchEvent() {} },
      (id: number) => ({ id }),
    );
  try {
    send('5:0:44', 'create');
    assert.deepEqual(bindings.pop(), [5, 0, 44]);
    for (const value of [
      '5:0',
      '5::44',
      '5:0:',
      '5:0:44:1',
      '5:NaN:44',
      '5:0:Infinity',
      '5:-1:44',
      '5:0:-1',
      '5:0:1e40',
      '5: 0:44',
      '5:0:0x10',
      '5.1:0:44',
      '7:0:44',
    ]) {
      send('5:2:63.5');
      assert.deepEqual(bindings.pop(), [5, 2, 63.5]);
      send(value);
      assert.deepEqual(bindings.pop(), [0, 0, 0], value);
    }
  } finally {
    session.dispose();
  }
});

test('revealFieldDelta scrolls a field below the keyboard up by bottomOffset, and one above the scroller down', () => {
  (globalThis as Record<string, unknown>).__bnViewport = { width: 400, height: 800, scale: 2 };
  const rect = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom }) });
  const field = rect(560, 600);
  const scroller = { ...rect(100, 800), contains: (el: unknown) => el === field || el === upper };
  const upper = rect(40, 80);
  // Keyboard 300 tall: its top is at 500; the field's bottom (600) + 16 must clear it by 116.
  assert.equal(revealFieldDelta(scroller, field as never, 300, 16), 116);
  assert.equal(revealFieldDelta(scroller, rect(200, 240) as never, 300, 16), 0, 'already visible');
  assert.equal(revealFieldDelta(scroller, upper as never, 300, 0), -60, 'above the scroller: scroll up');
  assert.equal(revealFieldDelta(scroller, field as never, 0, 16), 0, 'no keyboard');
  assert.equal(revealFieldDelta(scroller, rect(560, 600) as never, 300, 16), 0, 'not inside the scroller');
  // Android adjustResize: the window already shrank, so the keyboard overlaps nothing (height 0) but
  // the scroller now ends at 500 and the field still has to move into it.
  const resized = { ...rect(100, 500), contains: (el: unknown) => el === field };
  assert.equal(revealFieldDelta(resized, field as never, 0, 16), 116, 'resized window, no overlap');

  // Offset native root below an opaque header (rootTop = 186, root viewport height = 500 ->
  // window Y [186, 686]): getBoundingClientRect returns OS window coords while keyboardHeight (200)
  // is the overlap with the root, so keyboard top is at window Y = 186 + 500 - 200 = 486.
  const prevBn = (globalThis as Record<string, unknown>).__bn;
  (globalThis as Record<string, unknown>).__bnViewport = { width: 320, height: 500, scale: 2 };
  const rootHandle = { id: 0 };
  (globalThis as Record<string, unknown>).__bn = {
    root: () => rootHandle,
    rect: (h: unknown) =>
      h === rootHandle ? { x: 24, y: 186, width: 320, height: 500 } : { x: 0, y: 0, width: 0, height: 0 },
  };
  try {
    const offsetField = rect(186 + 440, 186 + 480);
    const offsetScroller = { ...rect(186, 186 + 500), contains: (el: unknown) => el === offsetField };
    // Visible edge is 486; field bottom is 666; with 16px clearance: 666 - (486 - 16) = 196.
    assert.equal(revealFieldDelta(offsetScroller, offsetField as never, 200, 16), 196);
  } finally {
    (globalThis as Record<string, unknown>).__bn = prevBn;
    (globalThis as Record<string, unknown>).__bnViewport = { width: 400, height: 800, scale: 2 };
  }
});

test('keyboard scroll follows the animation in both directions and restores the original scroll position', () => {
  (globalThis as Record<string, unknown>).__bnViewport = { width: 400, height: 800, scale: 2 };
  const scroller = {
    contains: (el: unknown) => el === field,
    getBoundingClientRect: () => ({ top: 100, bottom: 800 }),
    scrollTop: 40,
    scrollTo({ top }: { top: number }) {
      this.scrollTop = top;
    },
  };
  const field = { getBoundingClientRect: () => ({ top: 740 - scroller.scrollTop, bottom: 780 - scroller.scrollTop }) };
  const session = {};
  const frame = (state: KeyboardState['state'], height: number, targetHeight: number, progress: number) => {
    Keyboard._syncScroll(
      session,
      scroller,
      field as never,
      {
        state,
        height,
        targetHeight,
        progress,
        visible: state !== 'didHide',
        duration: 250,
        bottomInset: 0,
      },
      60,
      false,
    );
    return scroller.scrollTop;
  };
  assert.equal(frame('willShow', 0, 300, 0), 40);
  assert.equal(frame('move', 150, 300, 0.5), 190);
  assert.equal(frame('didShow', 300, 300, 1), 340);
  scroller.scrollTop += 20; // User scrolls before dismissing.
  assert.equal(frame('willHide', 300, 0, 1), 360);
  assert.equal(frame('move', 150, 0, 0.5), 200);
  assert.equal(frame('didHide', 0, 0, 0), 40);
});

test('opening and Previous field both reveal above the scrollport, regardless of smooth behavior', () => {
  (globalThis as Record<string, unknown>).__bnViewport = { width: 400, height: 800, scale: 2 };
  for (const shown of [false, true]) {
    const calls: unknown[] = [];
    const el = {
      scrollTop: 260,
      contains: () => true,
      getBoundingClientRect: () => ({ top: 100, bottom: 700 }),
      scrollTo: (options: unknown) => calls.push(options),
    };
    const field = { getBoundingClientRect: () => ({ top: 40, bottom: 80 }) };
    const kb = {
      state: 'didShow',
      height: 300,
      targetHeight: 300,
      progress: 1,
      visible: true,
      duration: shown ? 0 : 250,
      bottomInset: 0,
    } as const;
    Keyboard._syncScroll({ shown }, el, field as never, kb, 20, false);
    assert.deepEqual(calls, [{ top: 200, behavior: shown ? 'smooth' : 'auto' }]);
  }
});

test('manual scroll overtaking an opening frame is preserved while the focused field fits', () => {
  (globalThis as Record<string, unknown>).__bnViewport = { width: 400, height: 500, scale: 2 };
  const el = {
    scrollTop: 280,
    contains: () => true,
    getBoundingClientRect: () => ({ top: 0, bottom: 500 }),
    scrollTo: () => assert.fail('must not reverse a manual scroll'),
  };
  for (const height of [0, 100]) {
    Keyboard._syncScroll(
      { showFrom: 40 },
      el,
      { getBoundingClientRect: () => ({ top: 380, bottom: 420 }) } as never,
      { state: 'move', height, targetHeight: height, progress: 0.25, visible: true, duration: 250, bottomInset: 0 },
      20,
      false,
    );
  }
});

test('Android adjustResize without willShow clears a field from the live user scroll and restores it', () => {
  const env = globalThis as Record<string, unknown>;
  env.__bnPlatform = 'android';
  env.__bnViewport = { width: 400, height: 500, scale: 2 };
  const session = {};
  let offset = 0;
  let subscribed = false;
  const el = {
    contains: () => true,
    getBoundingClientRect: () => ({ top: 0, bottom: 500 }),
    addEventListener(type: string) {
      if (type === 'scroll') subscribed = true;
    },
    get scrollTop() {
      return subscribed ? offset : 0;
    },
    scrollTo({ top }: { top: number }) {
      offset = top;
    },
  };
  const field = { getBoundingClientRect: () => ({ top: 780 - offset, bottom: 820 - offset }) };
  const sync = (kb: KeyboardState | null) => Keyboard._syncScroll(session, el, field as never, kb, 20, false);
  try {
    sync(null);
    offset = 260;
    sync({ state: 'didShow', height: 0, targetHeight: 0, progress: 1, visible: true, duration: 0, bottomInset: 0 });
    assert.equal(offset, 340);
    sync(null);
    assert.equal(offset, 260);
  } finally {
    delete env.__bnPlatform;
  }
});

test('native: the core gets when to scroll in every phase, and nothing is measured or scrolled here', () => {
  const env = globalThis as Record<string, unknown>;
  const measure = () => assert.fail('the core measures');
  const [reveal, smooth, restore, forget] = [0, 1, 2, 3];
  const calls: number[][] = [];
  const el = {
    contains: () => true,
    getBoundingClientRect: measure,
    get scrollTop() {
      return measure();
    },
    scrollTo: () => assert.fail('the core scrolls'),
  };
  const field = { getBoundingClientRect: measure };
  env.__bakeTextFields = {
    scrollToFocus: (scroller: unknown, gap: number, action: number) => {
      assert.equal(scroller, el);
      calls.push([gap, action]);
    },
  };
  try {
    for (const keep of [false, true]) {
      const session = {};
      const sync = (state: KeyboardState['state'], duration = 250, target: unknown = field) => {
        const kb = { state, height: 0, targetHeight: 300, progress: 0, visible: state !== 'didHide', bottomInset: 0 };
        Keyboard._syncScroll(session, el as never, target as never, { ...kb, duration }, 60, keep);
        return calls.splice(0);
      };
      const none = () => {
        Keyboard._syncScroll(session, el as never, field as never, null, 60, keep);
        return calls.splice(0);
      };
      assert.deepEqual(none(), [], 'mounted without a keyboard');
      // It opens now.
      assert.deepEqual(sync('willShow'), [[60, reveal]]);
      assert.deepEqual(sync('didShow'), [[60, reveal]]);
      // Focus moves while it is open.
      assert.deepEqual(sync('willShow', 0), [[60, smooth]]);
      assert.deepEqual(sync('didShow', 0), [[60, smooth]]);
      assert.deepEqual(sync('didShow', 0, null), [], 'no text field');
      assert.deepEqual(sync('willHide'), keep ? [] : [[0, restore]]);
      assert.deepEqual(sync('move'), keep ? [] : [[0, restore]]);
      assert.deepEqual(none(), [[0, keep ? forget : restore]]);
      assert.deepEqual(none(), [], 'once');
      // Mounted, or focused, with the keyboard open already.
      assert.deepEqual(sync('didShow'), [[60, reveal]]);
    }
  } finally {
    delete env.__bakeTextFields;
  }
});

test('late web keyboard subscription samples the current visual viewport before resize', () => {
  const env = globalThis as Record<string, unknown>;
  const visualViewport = Object.assign(new EventTarget(), { height: 508, offsetTop: 0 });
  env.window = { innerHeight: 844, visualViewport };
  env.__bnPlatform = 'web';
  try {
    const heights: number[] = [];
    Keyboard.addListener('change', (event) => heights.push(event.height));
    assert.equal(Keyboard.getHeight(), 336);
    visualViewport.dispatchEvent(new Event('resize'));
    assert.equal(Keyboard.getHeight(), 336);
    visualViewport.offsetTop = 30;
    visualViewport.dispatchEvent(new Event('scroll'));
    visualViewport.height = 800;
    visualViewport.dispatchEvent(new Event('resize'));
    assert.deepEqual(heights, [336, 306, 0]);
  } finally {
    delete env.window;
    delete env.__bnPlatform;
  }
});

test('native reads stay live while phase subscriptions leave motion off', () => {
  const env = globalThis as Record<string, unknown>;
  const bits = new Set<number>();
  let height = 100;
  env.__bn = {
    observeKeyboard: (bit: number, on: boolean) => (on ? bits.add(bit) : bits.delete(bit)),
    keyboardState: () => ({ height, state: 'move' }),
  };
  try {
    assert.equal(Keyboard.getHeight(), 100);
    assert.equal(bits.size, 0);
    const phase = Keyboard.addListener('keyboardDidShow', () => {});
    assert.deepEqual([...bits], [2]);
    const motion = Keyboard.addListener('change', () => {});
    assert.equal(bits.has(1), true);
    motion.remove();
    assert.deepEqual([...bits], [2]);
    phase.remove();
    height = 336;
    assert.equal(Keyboard.getState().height, 336);
    assert.equal(bits.size, 0);
  } finally {
    delete env.__bn;
  }
});
