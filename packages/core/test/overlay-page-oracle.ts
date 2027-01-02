// The page the focus laws of overlay.oracle.test.ts run on: layers as the renderers make them on the web,
// and the parts of a browser that web-overlay.js uses. The focus rules of HTML are here and in no law: an
// inert, disabled or removed control takes no focus, and removing the focused element leaves it on the body.
// So are the rules of its popovers: the last one shown is the highest, it gives the focus to an `autofocus`
// element in it, and one that is removed or moved is closed without an event.
import { syncOverlay } from '../src/web-overlay.js';

type Listener = { type: string; fn: (event: object) => void; capture?: boolean };
/** What the handler of the app does to the focused control while Tab is down. */
export const vanishes = ['removed', 'box removed', 'hidden', 'disabled', 'blurred'] as const;
export type Vanish = (typeof vanishes)[number];
type Options = boolean | { capture?: boolean };
const captures = (options?: Options) => (typeof options === 'object' ? options.capture : options) === true;
/** Layers closed in one change (React removes them and then cleans up, Octane may clean up first), or one by one. */
export const hows = ['removed first', 'cleaned first', 'one by one'] as const;
export type How = (typeof hows)[number];
/** `nested`: the layer is inside the element of the layer below it. */
export type Layer = { trap: boolean; nested: boolean };

/** The CSS property that hides an element. */
export type Hidden = 'display' | 'visibility';

export class El {
  children: El[] = [];
  parentElement: El | null = null;
  listeners: Listener[] = [];
  readonly style: { zIndex: string };
  hidden?: Hidden;
  private off = false;
  private readonly attributes = new Set<string>();
  disabled = false;
  tabIndex = -1;
  autofocus = false;
  popover: string | null = null;
  readonly page: Page;
  readonly id: string;
  constructor(page: Page, id: string) {
    this.page = page;
    this.id = id;
    let z = '';
    this.style = {
      get zIndex() {
        return z;
      },
      set zIndex(value) {
        z = value;
        page.records++;
      },
    };
  }
  get inert() {
    return this.off;
  }
  set inert(on) {
    if (on || this.off) this.page.records++;
    this.off = on;
  }
  get ownerDocument() {
    return this.page;
  }
  append(...els: El[]) {
    for (const el of els) {
      el.remove();
      el.parentElement = this;
      this.children.push(el);
    }
    this.page.changed(this);
  }
  remove() {
    if (!this.parentElement) return;
    // Chromium sends `focusout` before the removal, WebKit and Firefox send nothing.
    if (this.contains(this.page.activeElement)) this.page.activeElement.blur();
    this.page.changed(this.parentElement);
    this.page.top = this.page.top.filter((el) => !this.contains(el));
    for (const range of this.page.ranges) range.removing(this);
    this.parentElement.children = this.parentElement.children.filter((el) => el !== this);
    this.parentElement = null;
  }
  up(test: (el: El) => boolean): El | null {
    return test(this) ? this : (this.parentElement?.up(test) ?? null);
  }
  get childNodes() {
    return this.children;
  }
  get parentNode() {
    return this.parentElement;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get lastChild() {
    return this.children.at(-1) ?? null;
  }
  get previousSibling() {
    const all = this.parentElement?.children ?? [];
    return all[all.indexOf(this) - 1] ?? null;
  }
  get nextSibling() {
    const all = this.parentElement?.children ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  /** Every control here is a button without one. */
  hasAttribute() {
    return false;
  }
  readonly nodeType = 1;
  readonly ELEMENT_NODE = 1;
  contains(other: El | null) {
    return other?.up((el) => el === this) != null;
  }
  closest(selector: string) {
    if (selector.includes('#root')) return this.up((el) => el === this.page.root);
    if (selector === '[data-bake-virtual]') return null; // no List is here
    if (selector === '.bake-modal') return this.up((el) => el.id.startsWith('layer'));
    return this.up((el) => el.inert || el.disabled);
  }
  /** Every control here is a button, so none is a link without an address. The page answers nothing else. */
  matches(selector: string) {
    if (selector === ':popover-open') return this.page.top.includes(this);
    if (selector !== 'a:not([*|href], [tabindex])') throw new Error(`the page cannot answer matches('${selector}')`);
    return false;
  }
  get isConnected() {
    return this.page.body.contains(this);
  }
  checkVisibility({ visibilityProperty = false } = {}) {
    return this.isConnected && !this.up((el) => el.hidden === 'display' || (visibilityProperty && el.hidden != null));
  }
  querySelectorAll(selector = ''): El[] {
    const found = (el: El) => (selector === '[autofocus]' ? el.autofocus : el.tabIndex >= 0);
    return this.children.flatMap((el) => [...(found(el) ? [el] : []), ...el.querySelectorAll(selector)]);
  }
  get showPopover() {
    return this.page.popovers ? () => this.show() : undefined;
  }
  private show() {
    if (this.popover !== 'manual' || !this.isConnected) throw new Error('NotSupportedError or InvalidStateError');
    if (this.page.top.includes(this)) return;
    this.page.top.push(this);
    const control = this.querySelectorAll('[autofocus]').find((el) => !el.closest(':disabled'));
    if (!control) return;
    this.page.stolen.push(this.page.activeElement.id + ' -> ' + control.id);
    control.focus();
  }
  hidePopover() {
    if (this.popover !== 'manual' || !this.isConnected) throw new Error('NotSupportedError or InvalidStateError');
    this.page.top = this.page.top.filter((el) => el !== this);
  }
  toggleAttribute(name: string, on: boolean) {
    if (this.attributes.has(name) !== on) this.page.records++;
    if (on) this.attributes.add(name);
    else this.attributes.delete(name);
  }
  addEventListener(type: string, fn: Listener['fn'], { signal }: { signal: AbortSignal }) {
    const listener = { type, fn };
    this.listeners.push(listener);
    signal.addEventListener('abort', () => (this.listeners = this.listeners.filter((l) => l !== listener)));
  }
  /** The user clicks beside every control. */
  blur() {
    this.page.activeElement = this.page.body;
    this.fire('focusout', { relatedTarget: null });
  }
  /** The event passes the window, reaches the root, where the app hears it after the layers, and then the window again. */
  fire(type: string, props: object) {
    let stopped = false;
    let ended = false;
    const path = this.path(); // what the handlers remove stays on it
    const event = {
      target: this,
      defaultPrevented: false,
      currentTarget: null as object | null,
      eventPhase: 0,
      BUBBLING_PHASE: 3,
      get cancelBubble() {
        return stopped;
      },
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = ended = true;
      },
      composedPath: () => path,
      ...props,
    };
    const { page } = this;
    const { root, defaultView } = page;
    // A node is asked for its listeners when the event gets there, so one that was added on the way counts.
    const ways: [object, number, () => Listener[]][] = [
      [defaultView, 1, () => page.onWindow.filter((l) => l.capture)],
      [root, 1, () => [...root.listeners]],
      [root, 3, () => (page.app ? [{ type: 'keydown', fn: page.app }] : [])],
      [defaultView, 3, () => page.onWindow.filter((l) => !l.capture)],
    ];
    for (const [node, phase, listeners] of ways) {
      if (stopped) break;
      Object.assign(event, { currentTarget: node, eventPhase: phase });
      for (const l of listeners()) if (l.type === type && !ended) l.fn(event);
    }
  }
  private path(): El[] {
    return [this, ...(this.parentElement?.path() ?? [])];
  }
  focus() {
    const relatedTarget = this.page.activeElement;
    if (relatedTarget === this || !this.checkVisibility({ visibilityProperty: true }) || this.closest(':disabled'))
      return;
    this.page.activeElement = this;
    this.fire('focusin', { relatedTarget: relatedTarget === this.page.body ? null : relatedTarget });
  }
}

/** A live range. The browser moves each end of it when the element it is in, or one before it there, is removed. */
class Place {
  private start!: [El, number];
  private end!: [El, number];
  get startContainer() {
    return this.start[0];
  }
  get startOffset() {
    return this.start[1];
  }
  get collapsed() {
    return this.start.every((x, i) => x === this.end[i]);
  }
  selectNode(el: El) {
    const parent = el.parentElement!;
    const at = parent.children.indexOf(el);
    this.start = [parent, at];
    this.end = [parent, at + 1];
  }
  setStart(el: El, offset: number) {
    this.start = [el, offset];
  }
  removing(el: El) {
    const parent = el.parentElement!;
    const at = parent.children.indexOf(el);
    for (const end of [this.start, this.end])
      if (el.contains(end[0])) end.splice(0, 2, parent, at);
      else if (end[0] === parent && at < end[1]) end[1]--;
  }
  /** Where the point is: the index of each element on the way down to it. */
  private static way(el: El, offset: number): number[] {
    const up = el.parentElement;
    return up ? [...Place.way(up, up.children.indexOf(el)), offset] : [offset];
  }
  comparePoint(el: El, offset: number) {
    const point = Place.way(el, offset);
    const compare = (own: number[]) => {
      const i = point.findIndex((n, i) => n !== own[i]);
      if (i < 0) return point.length - own.length;
      return i < own.length ? point[i] - own[i] : 1;
    };
    if (compare(Place.way(...this.start)) < 0) return -1;
    return compare(Place.way(...this.end)) > 0 ? 1 : 0;
  }
}

/** Every layer, and the page as layer 0, has the controls `a`, `b` and `c`. `b` opens the next layer. */
export class Page {
  body: El = new El(this, 'body');
  root: El = new El(this, 'root');
  activeElement: El = this.body;
  head = new El(this, 'head');
  layers: El[] = [this.root];
  /** What a MutationObserver of the page would have been told about attributes. */
  records = 0;
  private tasks: (() => void)[] = [];
  popovers = true;
  /** The open popovers, lowest first, and each move of the focus because one was shown. */
  top: El[] = [];
  stolen: string[] = [];
  private readonly observers: { targets: Set<El>; due: boolean; run: () => void }[] = [];
  onWindow: Listener[] = [];
  /** The key handler of the app, on the root. */
  app?: () => void;
  readonly ranges: Place[] = [];
  createRange() {
    const range = new Place();
    this.ranges.push(range);
    return range;
  }
  readonly defaultView = {
    addEventListener: (type: string, fn: Listener['fn'], options?: Options) => {
      const capture = captures(options);
      if (!this.onWindow.some((l) => l.type === type && l.fn === fn && l.capture === capture))
        this.onWindow.push({ type, fn, capture });
    },
    removeEventListener: (type: string, fn: Listener['fn'], options?: Options) => {
      const capture = captures(options);
      this.onWindow = this.onWindow.filter((l) => l.type !== type || l.fn !== fn || l.capture !== capture);
    },
    queueMicrotask: (task: () => void) => void this.tasks.push(task),
    MutationObserver: this.observer(),
  };
  private readonly spec: Layer[];

  constructor(spec: Layer[]) {
    this.spec = spec;
    this.body.append(this.root);
    this.fill(this.root, 0);
  }
  private observer() {
    const page = this;
    return class {
      readonly own: Page['observers'][number];
      constructor(run: () => void) {
        this.own = { targets: new Set(), due: false, run };
        page.observers.push(this.own);
      }
      observe(el: El, options: { childList: boolean }) {
        if (options.childList) this.own.targets.add(el);
      }
      disconnect() {
        this.own.targets.clear();
        this.own.due = false;
      }
    };
  }
  /** Children were added to or removed from `el`. The observers hear of it when the script has ended. */
  changed(el: El) {
    for (const x of this.observers) x.due ||= x.targets.has(el);
  }
  /** The script has ended: its microtasks run, and the observers hear of what they and it changed. */
  ended() {
    for (let i = 0; this.tasks.length || this.observers.some((x) => x.due); i++) {
      if (i > 10) throw new Error('the page never comes to rest');
      for (const task of this.tasks.splice(0)) task();
      for (const x of this.observers.filter((x) => x.due)) {
        x.due = false;
        x.run();
      }
    }
  }
  createElement() {
    return new El(this, 'style');
  }
  private fill(el: El, n: number) {
    for (const name of 'abc') {
      const control = new El(this, n + name);
      control.tabIndex = 0;
      el.append(control);
    }
  }
  /** Adds a control to layer `id[0]` that takes the focus at once. Gives back whether it has it. */
  mount(id: string) {
    const control = new El(this, id);
    control.tabIndex = 0;
    this.layers[Number(id[0])].append(control);
    control.focus();
    return this.activeElement === control;
  }
  control(id: string) {
    return this.layers[Number(id[0])].children.find((el) => el.id === id)!;
  }
  focused() {
    return this.activeElement.id;
  }
  /** Opens every layer from `b` of the one below. `auto`: `c` of every layer but the first has `autoFocus`, which acts before the layer's effect. */
  open(auto: boolean) {
    this.spec.forEach(({ trap, nested }, i) => {
      const n = i + 1;
      this.control(i + 'b').focus();
      const el = new El(this, 'layer' + n);
      this.fill(el, n);
      this.layers.push(el);
      (nested ? this.layers[i] : this.root).append(el);
      if (auto && i) this.control(n + 'c').focus();
      syncOverlay(el as never, { level: 0, trapFocus: trap, passThrough: !trap });
    });
  }
  close(order: number[], how: How) {
    // A layer inside a removed one goes with it, and stays inside it.
    const remove = (ns: number[]) =>
      ns
        .map((n) => this.layers[n])
        .filter((el, _, all) => !all.some((other) => other !== el && other.contains(el)))
        .forEach((el) => el.remove());
    this.ended();
    if (how === 'removed first') remove(order);
    this.ended();
    for (const n of order) {
      if (how === 'one by one') remove([n]);
      syncOverlay(this.layers[n] as never, null);
      if (how === 'one by one') this.ended();
    }
    if (how === 'cleaned first') remove(order);
    this.ended();
  }
  /** `vanish`: what the handler of the app does to the focused control. */
  tab(shiftKey: boolean, vanish?: Vanish) {
    const el = this.activeElement;
    if (vanish) this.app = () => this.vanish(el, vanish);
    el.fire('keydown', { key: 'Tab', shiftKey });
    this.app = undefined;
  }
  private vanish(el: El, how: Vanish) {
    if (how === 'removed') el.remove();
    if (how === 'box removed') el.parentElement!.remove();
    if (how === 'hidden') el.hidden = 'display';
    if (how === 'disabled') el.disabled = true;
    // An element that cannot have the focus any more loses it before the next key at the latest.
    if (this.activeElement === el) el.blur();
    this.ended();
  }
  /** Puts the control into a box of its own, where it is. */
  box(id: string) {
    const control = this.control(id);
    const parent = control.parentElement!;
    const box = new El(this, 'box');
    parent.children[parent.children.indexOf(control)] = box;
    box.parentElement = parent;
    box.children = [control];
    control.parentElement = box;
    return control;
  }
}
