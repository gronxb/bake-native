/**
 * Check the browser side of J2 in web-overlay.js and back-handler.js at
 * listener installation, each press, focus change, Back and final removal.
 *
 * <Modal visible onPressOutside={tap}/> // only a primary outside tap calls tap
 * <Overlay visible/> // a miss reaches the blocker below
 * <Modal visible onRequestClose={close}/> // Escape reaches the focused root
 *
 * <Modal visible/><View><Text>page</Text><Overlay visible/></View> // the overlay is usable, "page" is not
 *
 * An element can detach before cleanup. For every pair of mounts, changing a
 * layer preserves the other root's listeners, active show and callback trace
 * (W2 J2, overlay O1–O5). The driver supplies browser hit and focus facts.
 * J2 containment also opens and closes a modal with up to two layers above it, anywhere in
 * a small page, and reads after each step which controls no inert element is around. The
 * model names them from the layers that are open and the parts they are in.
 * Real browser layout, pointer capture and IME integration are outside this model.
 */
import { oracleProperty, differs, pass, type Observation } from '@tanstack/oracles';
import { syncOverlay } from './web-overlay.js';
import { BackHandler, requestBack } from './back-handler.js';
import { El, Page } from '../test/overlay-page-oracle.ts';

const captures = (options: any) => options === true || options?.capture === true;

class Surface {
  /** The window of the page this is in. An event passes it on the way down and on the way up. */
  window?: Surface;
  listeners: { type: string; fn: Function; options: any }[] = [];
  /** As `window.event`: the event that is on its way. */
  event?: object;
  /** The handler of the app on this root. It hears an event after the layers. */
  app?: (event: { defaultPrevented: boolean; preventDefault(): void }) => void;
  addEventListener(type: string, fn: Function, options: any = {}) {
    const item = { type, fn, options };
    this.listeners.push(item);
    options.signal?.addEventListener('abort', () => this.listeners.splice(this.listeners.indexOf(item), 1));
  }
  removeEventListener(type: string, fn: Function, options?: any) {
    const same = (l: Surface['listeners'][number]) =>
      l.type === type && l.fn === fn && captures(l.options) === captures(options);
    this.listeners = this.listeners.filter((l) => !same(l));
  }
  fire(type: string, props: object = {}) {
    let prevented = false,
      stopped = false,
      ended = false;
    const event = {
      type,
      target: this,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = ended = true;
      },
      composedPath: () => [this],
      get cancelBubble() {
        return stopped;
      },
      BUBBLING_PHASE: 3,
      ...props,
    };
    if (this.window) this.window.event = event;
    // A node is asked for its listeners when the event gets there, so one that was added on the way counts.
    const outer = () => this.window?.listeners ?? [];
    const ways: [Surface | undefined, number, () => { type: string; fn: Function }[]][] = [
      [this.window, 1, () => outer().filter((l) => captures(l.options))],
      [this, 2, () => [...this.listeners]],
      [this, 2, () => (this.app ? [{ type, fn: this.app }] : [])],
      [this.window, 3, () => outer().filter((l) => !captures(l.options))],
    ];
    for (const [currentTarget, eventPhase, listeners] of ways) {
      if (stopped) break;
      Object.assign(event, { currentTarget, eventPhase });
      for (const entry of listeners()) if (entry.type === type && !ended) entry.fn(event);
    }
    return [prevented, stopped];
  }
}
function browser() {
  const calls: string[] = [];
  let hit: object;
  let styles = 0;
  const window = Object.assign(new Surface(), {
    /** The type of each listener, and whether it is passive. */
    read: () => window.listeners.map((l) => [l.type, l.options?.passive === true]),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  const doc = {
    body: { parentElement: null },
    defaultView: window,
    activeElement: null as any,
    elementFromPoint: () => hit,
    // Nothing is removed in this page while the focus is on it, so a range is asked for no place.
    createRange: () => ({
      collapsed: false,
      startOffset: 0,
      selectNode(node: object) {
        Object.assign(this, {
          startContainer: { nodeType: 1, ELEMENT_NODE: 1, closest: () => null, childNodes: [node] },
        });
      },
    }),
    head: {
      append() {
        styles++;
      },
    },
    createElement: () => ({
      remove() {
        styles--;
      },
    }),
  };
  function root(name: string, marked: boolean) {
    const container = Object.assign(new Surface(), {
      window,
      ownerDocument: doc,
      parentElement: doc.body,
      children: [] as any[],
      locked: false,
      toggleAttribute(_key: string, on: boolean) {
        this.locked = on;
      },
      querySelectorAll: () => [button, opener],
    });
    const wrap = {
      parentElement: container,
      children: [] as any[],
      inert: false,
      contains: (x: object) => x === modal,
    };
    const control = (id: string, tabIndex = 0, disabled = false, hidden = false) => ({
      tabIndex,
      inert: false,
      isConnected: true,
      closest: () => disabled,
      checkVisibility: (o: any) => !(hidden && o.visibilityProperty),
      // Every control here is a button, so none is a link without an address. The page answers nothing else.
      matches(selector: string) {
        if (selector !== 'a:not([*|href], [tabindex])')
          throw new Error(`the page cannot answer matches('${selector}')`);
        return false;
      },
      focus(opts?: any) {
        doc.activeElement = this;
        calls.push(name + id + (opts?.preventScroll ? '!' : ''));
      },
      contains: () => false,
    });
    const opener = control('open'),
      button = control('zero'),
      second = control('first', 1),
      disabled = control('disabled', 1, true);
    const buttons = [button, second, control('hidden', 1, false, true), disabled, control('minus', -1)];
    const modal: any = {
      ...control('modal'),
      ownerDocument: doc,
      parentElement: wrap,
      style: {},
      closest: () => (marked ? container : null),
      contains: (x: any) => x === modal || buttons.includes(x),
      querySelectorAll: () => buttons,
    };
    const floating: any = {
      ...control('float'),
      ownerDocument: doc,
      parentElement: container,
      style: {},
      closest: () => container,
      contains: (x: any) => x === floating,
      querySelectorAll: () => [],
    };
    const inert = { ...control('inert'), inert: true };
    container.children = [wrap, opener, floating, inert];
    wrap.children = [modal];
    const show = (level = 0, trapFocus = true) =>
      syncOverlay(modal, {
        level,
        trapFocus,
        passThrough: false,
        onPressOutside: () => calls.push(name + 'tap'),
        onRequestClose: () => calls.push(name + 'back'),
      });
    const float = (level: number) => syncOverlay(floating, { level, trapFocus: false, passThrough: true });
    const hide = () => syncOverlay(modal, null);
    const pointer = (type: string, target = modal, props = {}) => {
      hit = target;
      container.fire('pointer' + type, {
        target,
        clientX: 4,
        clientY: 4,
        pointerId: 1,
        button: 0,
        isPrimary: true,
        ...props,
      });
    };
    const read = () => [
      container.locked,
      opener.inert,
      inert.inert,
      wrap.inert,
      floating.inert,
      modal.inert,
      modal.style.zIndex,
      floating.style.zIndex,
    ];
    return { container, modal, floating, show, float, hide, opener, button, second, buttons, pointer, read };
  }
  return { doc, window, calls, root, styles: () => styles };
}
const check = (law: string) => (_: unknown, trace: readonly Observation[], expected: unknown) =>
  differs('result', law, trace[0]?.value, expected) ?? pass;
const corrupt = (law: string, name: string) => [
  {
    law,
    name,
    history: { enumerated: 0 },
    corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value: [] })),
  },
];
const actions = [
  'primary',
  'secondary',
  'non-primary',
  'cancel',
  'move',
  'child-down',
  'child-up',
  'drag-up',
  'reorder',
  'replace',
  'hide',
  'add',
];
oracleProperty<string, unknown>({
  id: 'J2 contacts',
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every pair of mounted roots, contact changes in one preserve the active show and press in the other.',
    authority: 'W2 J2 and O2',
    limits: 'The DOM supplies hit targets at an eight pixel drag threshold.',
  },
  histories: actions,
  model: (action) => (action === 'primary' ? ['Atap', 'Btap'] : ['Btap']),
  driver(action, observe) {
    const page = browser(),
      a = page.root('A', true),
      b = page.root('B', false);
    try {
      a.show(0, false);
      b.show(0, false);
      if (action === 'reorder') a.float(-1);
      b.pointer('down');
      a.pointer('move');
      a.pointer('cancel');
      a.pointer('up');
      a.pointer('down', action === 'child-down' ? a.button : a.modal, {
        isPrimary: action !== 'non-primary',
        button: action === 'secondary' ? 2 : 0,
      });
      a.pointer('move', a.modal, { clientX: 12 });
      a.pointer('move', a.modal, { pointerId: 2, clientX: 30 });
      a.pointer('cancel', a.modal, { pointerId: 2 });
      a.pointer('up', a.modal, { pointerId: 2 });
      if (action === 'cancel') a.pointer('cancel');
      if (action === 'move') a.pointer('move', a.modal, { clientY: 13 });
      if (action === 'reorder' || action === 'add') a.float(1);
      if (action === 'replace' || action === 'hide') a.hide();
      if (action === 'replace') a.show(0, false);
      a.pointer('up', action === 'child-up' ? a.button : a.modal, { clientX: action === 'drag-up' ? 13 : 4 });
      a.pointer('up');
      b.pointer('up');
      observe('result', page.calls);
    } catch (e) {
      observe('result', String(e));
    } finally {
      a.hide();
      b.hide();
      syncOverlay(a.floating, null);
    }
  },
  check: check('J2 contacts'),
  calibrations: corrupt('J2 contacts', 'both contacts lost'),
});

/** Parts of the page in each other. Each part and each layer has one control. */
const parts = { page: '', A: 'page', A1: 'A', A2: 'A1', B: 'page', B1: 'B' };
type Part = keyof typeof parts;
/** Where a modal and the layers around it are. `app` is a part or layer that the app itself made inert. */
type Around = {
  modal: Part;
  below: Part | null;
  above: (Part | 'modal')[];
  app: Part | 'above0' | null;
  modalFirst: boolean;
  /** The app makes this part inert when the modal has closed and another layer is still open. */
  later?: Part;
};
const places = Object.keys(parts) as Part[];
const around: Around[] = (['page', 'A'] as const).flatMap((modal) =>
  [[], ...[...places, 'modal' as const].flatMap((x, i, all) => [[x], ...all.slice(i).map((y) => [x, y])])].flatMap(
    (above) =>
      ([null, 'A', 'A1', 'B1', 'above0'] as const)
        .filter((app) => app !== 'above0' || above.length)
        .flatMap((app) =>
          [false, true].map((modalFirst): Around => ({
            modal,
            below: modalFirst && !app ? 'A1' : null,
            above,
            app,
            modalFirst,
          })),
        ),
  ),
);
for (const x of [...around].filter((x) => x.below && x.above.length < 2)) around.push({ ...x, later: 'B' });
/** The parts and layers in the order they open, and what each is in. */
function scene({ modal, below, above, modalFirst }: Around) {
  const layers = [...(below ? ['below'] : []), 'modal', ...above.map((_, i) => 'above' + i)];
  const inside: Record<string, string> = { ...parts, modal, ...(below && { below }) };
  above.forEach((part, i) => (inside['above' + i] = part));
  const rest = layers.filter((x) => x !== 'modal');
  // A layer goes with the modal it is in.
  const gone = layers.filter((x) => x !== 'modal' && inside[x] === 'modal');
  const closing = modalFirst
    ? [...gone, 'modal', ...rest.filter((x) => !gone.includes(x))]
    : [...rest.reverse(), 'modal'];
  return { layers, inside, closing };
}
/** The controls a user can reach after every step. `skip`: the old rule, which left a part with a higher layer alone. */
function reached(history: Around, skip = false) {
  const { layers, inside, closing } = scene(history);
  const way = (x: string): string[] => (x ? [x, ...way(inside[x])] : []);
  const at = (open: string[], step: number) => {
    const top = open.includes('modal') ? open.slice(open.indexOf('modal')) : null;
    const after = history.later && step >= layers.length && !top;
    return [...places, ...open].filter((x) => {
      if (after && way(x).includes(history.later!)) return false;
      if (history.app && way(x).includes(history.app)) return false;
      if (!top || way(x).some((y) => top.includes(y))) return true;
      const branch = way(x)
        .filter((y) => !way('modal').includes(y))
        .at(-1);
      return skip && !!branch && top.slice(1).some((y) => way(y).includes(branch));
    });
  };
  const steps = layers.map((_, i) => layers.slice(0, i + 1));
  for (const x of closing) steps.push(steps.at(-1)!.filter((y) => y !== x));
  const app = [history.app, history.later].filter((x) => x && !x.startsWith('above'));
  return [steps.map(at), app];
}
function walkAround(history: Around, observe: (key: string, value: unknown) => void) {
  const { layers, inside, closing } = scene(history);
  const page = new Page([]);
  const elements: Record<string, El> = { page: page.root };
  const open: string[] = [];
  const make = (x: string) => {
    const el = (elements[x] ??= new El(page, x));
    const control = new El(page, x + ' control');
    control.tabIndex = 0;
    el.append(control);
    if (inside[x]) elements[inside[x]].append(el);
    if (history.app === x) el.inert = true;
  };
  try {
    places.forEach(make);
    const trace: string[][] = [];
    const read = () => trace.push([...places, ...open].filter((x) => !elements[x].children[0].up((el) => el.inert)));
    elements.page.children = elements.page.children.filter((el) => !/^0/.test(el.id));
    for (const x of layers) {
      make(x);
      open.push(x);
      const trap = x === 'modal';
      syncOverlay(elements[x] as never, { level: 0, trapFocus: trap, passThrough: !trap });
      read();
    }
    for (const x of closing) {
      elements[x].remove();
      open.splice(open.indexOf(x), 1);
      syncOverlay(elements[x] as never, null);
      if (x === 'modal' && history.later) elements[history.later].inert = true;
      read();
    }
    observe('result', [trace, places.filter((x) => elements[x].inert)]);
  } catch (e) {
    observe('result', String(e));
  } finally {
    for (const x of open) syncOverlay(elements[x] as never, null);
  }
}
const samePart = around.findIndex((x) => x.modal === 'page' && x.above.join() === 'A1' && !x.app);

type Observe = (key: string, value: unknown) => void;
type PageWindow = ReturnType<typeof browser>['window'];
/** Wrong ways to hear Tab on the window. */
const windowFaults: Record<string, (window: PageWindow) => void> = {
  'the window keeps the listener for Tab': (window) => {
    window.removeEventListener = () => {};
  },
  'the window hears Tab twice': (window) => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type, fn, options) => {
      add(type, fn, options);
      add(type, (e: object) => fn(e), options);
    };
  },
  'the window hears Tab before the app': (window) => {
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type, fn, options) => {
      if (captures(options)) return add(type, fn, options);
      fn(Object.assign(window.event!, { currentTarget: window, eventPhase: 3 }));
    };
  },
  'a layer that lets the focus go hears Tab too': (window) => {
    const other = () => {};
    window.addEventListener('keydown', other);
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type, fn, options) => {
      window.removeEventListener('keydown', other);
      add(type, fn, options);
    };
  },
};
/** Two roots that both keep the focus, and Tab in the later one, in the earlier one and in neither. Then one of them closes. */
function bothTrap(marked: boolean, fault?: (window: PageWindow) => void) {
  const page = browser();
  fault?.(page.window);
  const a = page.root('A', marked),
    b = page.root('B', !marked);
  try {
    a.show();
    b.show();
    page.calls.length = 0;
    const tab = (at: Surface, from: object) => {
      page.doc.activeElement = from;
      return at.fire('keydown', { key: 'Tab', target: from })[0];
    };
    const outside = Object.assign(new Surface(), { window: page.window });
    // What the app finds when it hears the key: whether it is cancelled, and how often the focus has moved.
    const heard: unknown[] = [];
    for (const root of [a, b]) root.container.app = (e) => heard.push([e.defaultPrevented, page.calls.length]);
    const moved = [tab(b.container, b.second), tab(a.container, a.second), tab(outside, page.doc.body)];
    const both = page.window.read().length;
    const [closing, open] = marked ? [a, b] : [b, a];
    closing.hide();
    page.calls.push('closed');
    moved.push(tab(open.container, open.second), tab(open.container, open.button));
    const one = page.window.read().length;
    // The app has the last word: a Tab that it cancels moves nothing.
    const calls = page.calls.length;
    open.container.app = (e) => e.preventDefault();
    moved.push(tab(open.container, open.button), page.calls.length === calls);
    open.hide();
    return [moved, [...page.calls], heard, both, one, page.window.read().length];
  } finally {
    a.hide();
    b.hide();
  }
}
/** What `bothTrap` finds when the other root than `open` has closed. */
const oneLeft = (open: 'A' | 'B') => [
  [true, true, false, true, true, true, true],
  ['Bzero', 'Azero', (open === 'A' ? 'B' : 'A') + 'open!', 'closed', open + 'zero', open + 'first', open + 'open!'],
  [
    [false, 0],
    [false, 1],
    [false, 4],
    [false, 5],
  ],
  1,
  1,
  0,
];
function containment(marked: boolean | Around, observe: Observe, fault?: (window: PageWindow) => void) {
  if (typeof marked !== 'boolean') return walkAround(marked, observe);
  const page = browser();
  fault?.(page.window);
  const a = page.root('A', marked),
    b = page.root('B', !marked);
  const trace: unknown[] = [];
  try {
    syncOverlay(null, null);
    syncOverlay(null, { level: 0, trapFocus: true, passThrough: false });
    syncOverlay(a.modal, null);
    page.doc.activeElement = marked ? a.opener : null;
    b.show(0, false);
    const onWindow = [page.window.read()];
    a.show();
    a.float(1);
    trace.push(a.read());
    a.show(2);
    trace.push(a.read());
    const fire = (type: string, target: any, key?: string) => a.container.fire(type, { target, key })[0];
    trace.push([
      fire('wheel', a.modal),
      fire('wheel', a.button),
      fire('touchmove', a.opener),
      fire('touchmove', a.button),
      fire('wheel', a.floating),
      fire('keydown', a.button, 'Enter'),
    ]);
    trace.push(
      a.container.listeners.length === 11 &&
        a.container.listeners.every((l) => l.options.capture === true && l.options.passive === false),
      page.styles(),
    );
    onWindow.push(page.window.read());
    const tab = fire('keydown', a.second, 'Tab');
    fire('focusin', a.button);
    fire('focusin', a.opener);
    a.buttons.splice(0);
    fire('keydown', a.modal, 'Tab');
    fire('focusin', a.opener);
    a.show(2);
    a.hide();
    trace.push([
      fire('focusin', a.opener),
      fire('keydown', a.opener, 'Tab'),
      tab,
      b.container.locked,
      a.container.locked,
      a.read()[2],
    ]);
    trace.push([...page.calls], a.read().slice(0, 6));
    syncOverlay(a.floating, null);
    trace.push(page.styles(), a.container.listeners.length);
    onWindow.push(page.window.read());
    b.hide();
    trace.push(page.styles(), b.container.listeners.length);
    onWindow.push(page.window.read());
    trace.push(onWindow, bothTrap(marked, fault));
    observe('result', trace);
  } catch (e) {
    observe('result', String(e));
  } finally {
    a.hide();
    b.hide();
    syncOverlay(a.floating, null);
  }
}

oracleProperty<boolean | Around, unknown>({
  id: 'J2 containment',
  work: { ratio: 1 },
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every mounted pair, trapping, reordering and disposal leave the other root interactive and restore only a live local opener.',
    authority: 'W2 J2, O3 and O5',
    limits:
      'Tab order, containment and listener lifetime in two browser containers. Reach: up to three open layers of one root; the page does not change while a layer is open, and what the app made inert does not change while a layer traps the focus.',
  },
  histories: [true, false, ...around],
  model: (marked) =>
    typeof marked !== 'boolean'
      ? reached(marked)
      : [
          [true, true, true, false, false, false, '100000', '100001'],
          [true, true, true, false, true, false, '100001', '100000'],
          [true, false, true, false, true, false],
          true,
          2,
          [false, false, true, true, false, true],
          ['Afirst!', 'Azero', 'Azero', 'Amodal', 'Amodal', marked ? 'Aopen!' : 'Azero!'],
          [false, false, true, false, false, false],
          1,
          0,
          0,
          0,
          // On the window: only a layer that keeps the focus needs Tab there, and with a say in it.
          [[], [['keydown', false]], [], []],
          // The app hears each Tab before it has moved the focus. A root that closes leaves Tab to the other one.
          marked ? oneLeft('B') : oneLeft('A'),
        ],
  driver: (marked, observe) => containment(marked, observe),
  check: check('J2 containment'),
  calibrations: [
    ...corrupt('J2 containment', 'lost focus and locks'),
    {
      law: 'J2 containment',
      name: 'a part of the page with a higher layer stays reachable',
      history: { enumerated: 2 + samePart },
      corrupt: (trace: readonly Observation[]) => trace.map((o) => ({ ...o, value: reached(around[samePart], true) })),
    },
    ...Object.entries(windowFaults).map(([name, fault]) => ({
      law: 'J2 containment',
      name,
      history: { enumerated: 0 },
      driver: (marked: boolean | Around, observe: Observe) => containment(marked, observe, fault),
    })),
  ],
});

// React runs the effect of a layer after every render of it, also when nothing about the layer has changed.
const idle = around.filter((x) => !x.app && !x.later);
oracleProperty<Around, unknown>({
  id: 'J2 idle',
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every render that changes no level, trap or pass-through of an open layer, the page is not written to.',
    authority: 'Maintainer decision on BakeNative #870',
    limits: 'The attributes and styles that web-overlay.js writes, up to three open layers of one root.',
  },
  histories: idle,
  model: (history) => scene(history).layers.map(() => [true, 0]),
  driver(history, observe) {
    const { layers, inside } = scene(history);
    const page = new Page([]);
    const elements: Record<string, El> = { page: page.root };
    const open: string[] = [];
    const show = (x: string) =>
      syncOverlay(elements[x] as never, {
        level: 0,
        trapFocus: x === 'modal',
        passThrough: x !== 'modal',
        onRequestClose: () => {},
      });
    try {
      const make = (x: string) => elements[inside[x]]?.append((elements[x] ??= new El(page, x)));
      places.forEach(make);
      const trace = layers.map((x) => {
        make(x);
        open.push(x);
        page.records = 0;
        show(x);
        const opening = page.records > 0;
        page.records = 0;
        open.forEach(show);
        return [opening, page.records];
      });
      observe('result', trace);
    } catch (e) {
      observe('result', String(e));
    } finally {
      for (const x of open) syncOverlay(elements[x] as never, null);
    }
  },
  check: check('J2 idle'),
  calibrations: [
    {
      law: 'J2 idle',
      name: 'every render sets inert again',
      history: { enumerated: 0 },
      corrupt: (trace: readonly Observation[]) =>
        trace.map((o) => ({ ...o, value: (o.value as [boolean, number][]).map(([opening]) => [opening, 4]) })),
    },
  ],
});

// Escape targets the event's root. A platform Back request targets the focused
// container. A cancel followed by close must deliver the request only once.
oracleProperty<boolean, unknown>({
  id: 'J2 back',
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement:
      'For every pair of visible roots, Back and Escape reach the local blocker after IME and stop on teardown.',
    authority: 'W2 J2 and O4',
    limits: 'Simulated CloseWatcher and browser composition events.',
  },
  histories: [true, false],
  model: (watch) => [
    false,
    true,
    [false, false],
    [true, true],
    [false, true],
    [false, true],
    [true, true],
    [true, true],
    [false, false],
    ...(watch ? [[true, false], 2, [false, false], 3, 6, 7, 4] : []),
    ['Aback', 'Bback', 'Bback', ...(watch ? ['Aback', 'Aback', 'Aback', 'Aback'] : []), 'Bback', 'Bback'],
    0,
    watch ? 1 : 0,
    [true, true],
    ...(watch ? [5] : []),
    0,
    [3, [false, false], [false, false], true, true, [false, true], 1, 0],
  ],
  driver(watch, observe) {
    const page = browser(),
      a = page.root('A', true),
      b = page.root('B', false);
    const target = new Surface();
    const watchers: Surface[] = [];
    let destroys = 0;
    class Watcher extends Surface {
      constructor() {
        super();
        watchers.push(this);
      }
      destroy() {
        destroys++;
      }
    }
    const env = globalThis as any;
    const trace: unknown[] = [];
    const previous = [env.window, env.document];
    try {
      trace.push(requestBack());
      // A root installed without a browser can retire after the window appears.
      if (!watch) a.show(0, false);
      env.window = Object.assign(target, watch ? { CloseWatcher: Watcher } : {});
      env.document = page.doc;
      if (!watch) a.hide();
      a.show(0, false);
      b.show(0, false);
      page.doc.activeElement = a.modal;
      const escape = (el: object, isComposing = false) =>
        (el === a.modal ? a.container : el === b.modal ? b.container : target).fire('keydown', {
          key: 'Escape',
          target: el,
          isComposing,
        });
      trace.push(
        target.listeners.length === 0 && a.container.listeners.every((l) => l.options.capture === true),
        a.container.fire('keydown', { key: 'Enter', target: a.modal }),
        escape(a.modal),
        escape(a.modal, true),
      );
      a.container.fire('compositionstart', { target: a.modal });
      trace.push(escape(a.modal), escape(b.modal));
      a.container.fire('compositionend', { target: a.modal });
      trace.push(escape(b.modal), escape(page.doc.body));
      if (watch) {
        trace.push(watchers[0].fire('cancel', { cancelable: true }));
        watchers[0].fire('close');
        trace.push(watchers.length);
        trace.push(watchers[1].fire('cancel', { cancelable: false }));
        watchers[1].fire('close');
        trace.push(watchers.length, page.calls.length);
        watchers[2].fire('close');
        trace.push(page.calls.length, watchers.length);
      }
      a.hide();
      escape(a.modal);
      escape(b.modal);
      b.container.fire('compositionstart', { target: b.modal });
      b.hide();
      b.show(0, false);
      const last = escape(b.modal);
      trace.push(page.calls, target.listeners.length, destroys, last);
      if (watch) {
        page.doc.activeElement = b.modal;
        syncOverlay(b.modal, { level: 0, trapFocus: false, passThrough: false, onRequestClose: b.hide });
        watchers.at(-1)!.fire('close');
        trace.push(watchers.length);
      } else b.hide();
      trace.push(target.listeners.length);
      // The app sees Escape only outside mounted blockers. Its capture
      // listener must not inherit composition from either mount.
      let appCalls = 0;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        appCalls++;
        return false;
      });
      try {
        a.show(0, false);
        b.show(0, false);
        target.fire('compositionstart', { target: a.modal });
        const count = target.listeners.length;
        const blocked = target.fire('keydown', { key: 'Escape', target: b.modal });
        const fallback = escape(page.doc.body);
        page.doc.activeElement = page.doc.body;
        const ime = requestBack(true);
        target.fire('compositionstart', { target: page.doc.body });
        const composing = requestBack();
        const key = escape(page.doc.body);
        sub.remove();
        trace.push([count, blocked, fallback, ime, composing, key, appCalls, target.listeners.length]);
      } finally {
        sub.remove();
      }
      observe('result', trace);
    } catch (e) {
      observe('result', String(e));
    } finally {
      try {
        a.hide();
        b.hide();
      } catch (e) {
        observe('cleanup', String(e));
      }
      for (const [i, key] of ['window', 'document'].entries()) {
        if (previous[i] === undefined) delete env[key];
        else env[key] = previous[i];
      }
    }
  },
  check: check('J2 back'),
  calibrations: corrupt('J2 back', 'teardown lost sibling Back'),
});

// A layer losing its trap stays mounted. Removal instead excludes that layer's
// descendants from restoration, even during renderer cleanup before detachment.
oracleProperty<boolean, unknown>({
  id: 'J2 restore',
  owns: ['packages/core/src/web-overlay.js#syncOverlay'],
  law: {
    statement: 'For every root whose trap changes or unmounts, focus stays within the live controls of that root.',
    authority: 'W2 J2 and O3',
    limits: 'An empty root, an opener and a layer that can move to another document.',
  },
  histories: [true, false],
  model: (remove) => [['Afirst!', ...(remove ? [] : ['Azero!', 'Aopen!'])], 0, 1],
  driver(remove, observe) {
    const page = browser(),
      a = page.root('A', true);
    const other = browser();
    try {
      page.doc.activeElement = a.opener;
      a.show();
      if (remove) {
        a.container.querySelectorAll = () => [a.button, a.opener];
        a.opener.tabIndex = -1;
        a.hide();
      } else {
        // A modal becomes an overlay at another level in one change.
        syncOverlay(a.modal, { level: 1, trapFocus: false, passThrough: true });
        a.hide();
      }
      const calls = [...page.calls];
      a.container.ownerDocument = other.doc;
      a.modal.ownerDocument = other.doc;
      a.container.querySelectorAll = () => [];
      a.buttons.splice(0);
      a.show();
      const counts = [page.styles(), other.styles()];
      a.show(0, false); // no control is left that could take the focus
      a.hide();
      observe('result', [calls, ...counts]);
    } catch (e) {
      observe('result', String(e));
    } finally {
      a.hide();
    }
  },
  check: check('J2 restore'),
  calibrations: corrupt('J2 restore', 'restored into a removed subtree'),
});
