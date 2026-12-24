// The page the focus laws of overlay.oracle.test.ts run on: layers as the renderers make them on the web,
// and the parts of a browser that web-overlay.js uses. The focus rules of HTML are here and in no law: an
// inert, disabled or removed control takes no focus, and removing the focused element leaves it on the body.
// So are the rules of its popovers: the last one shown is the highest, it gives the focus to an `autofocus`
// element in it, and one that is removed or moved is closed without an event.
import { syncOverlay } from '../src/web-overlay.js';

type Listener = { type: string; fn: (event: object) => void };
/** Layers closed in one change (React removes them and then cleans up, Octane may clean up first), or one by one. */
export const hows = ['removed first', 'cleaned first', 'one by one'] as const;
export type How = (typeof hows)[number];
/** `nested`: the layer is inside the element of the layer below it. */
export type Layer = { trap: boolean; nested: boolean };

export class El {
  children: El[] = [];
  parentElement: El | null = null;
  listeners: Listener[] = [];
  style = {};
  inert = false;
  disabled = false;
  tabIndex = -1;
  autofocus = false;
  popover: string | null = null;
  readonly page: Page;
  readonly id: string;
  constructor(page: Page, id: string) {
    this.page = page;
    this.id = id;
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
    this.page.changed(this.parentElement);
    this.page.top = this.page.top.filter((el) => !this.contains(el));
    this.parentElement.children = this.parentElement.children.filter((el) => el !== this);
    this.parentElement = null;
    if (this.contains(this.page.activeElement)) this.page.activeElement = this.page.body;
  }
  up(test: (el: El) => boolean): El | null {
    return test(this) ? this : (this.parentElement?.up(test) ?? null);
  }
  contains(other: El | null) {
    return other?.up((el) => el === this) != null;
  }
  closest(selector: string) {
    if (selector.includes('#root')) return this.up((el) => el === this.page.root);
    if (selector === '.bake-modal') return this.up((el) => el.id.startsWith('layer'));
    return this.up((el) => el.inert || el.disabled);
  }
  get isConnected() {
    return this.page.body.contains(this);
  }
  checkVisibility() {
    return this.isConnected;
  }
  querySelectorAll(selector = ''): El[] {
    const found = (el: El) => (selector === '[autofocus]' ? el.autofocus : el.tabIndex >= 0);
    return this.children.flatMap((el) => [...(found(el) ? [el] : []), ...el.querySelectorAll(selector)]);
  }
  removeAttribute(name: 'autofocus') {
    this[name] = false;
  }
  matches(selector: string) {
    if (selector !== ':popover-open') throw new Error(selector);
    return this.page.top.includes(this);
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
    this.page.stolen.push(control.id);
    control.focus();
  }
  hidePopover() {
    if (this.popover !== 'manual' || !this.isConnected) throw new Error('NotSupportedError or InvalidStateError');
    this.page.top = this.page.top.filter((el) => el !== this);
  }
  toggleAttribute() {}
  addEventListener(type: string, fn: Listener['fn'], { signal }: { signal: AbortSignal }) {
    const listener = { type, fn };
    this.listeners.push(listener);
    signal.addEventListener('abort', () => (this.listeners = this.listeners.filter((l) => l !== listener)));
  }
  fire(type: string, props: object) {
    for (const l of [...this.page.root.listeners])
      if (l.type === type) l.fn({ target: this, preventDefault() {}, stopImmediatePropagation() {}, ...props });
  }
  focus() {
    const relatedTarget = this.page.activeElement;
    if (relatedTarget === this || !this.checkVisibility() || this.closest(':disabled')) return;
    this.page.activeElement = this;
    this.fire('focusin', { relatedTarget: relatedTarget === this.page.body ? null : relatedTarget });
  }
}

/** Every layer, and the page as layer 0, has the controls `a`, `b` and `c`. `b` opens the next layer. */
export class Page {
  body: El = new El(this, 'body');
  root: El = new El(this, 'root');
  activeElement: El = this.body;
  head = new El(this, 'head');
  layers: El[] = [this.root];
  popovers = true;
  /** The open popovers, lowest first, and the controls that got the focus because one was shown. */
  top: El[] = [];
  stolen: string[] = [];
  private readonly observers: { targets: Set<El>; due: boolean; run: () => void }[] = [];
  readonly defaultView = { MutationObserver: this.observer() };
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
  ended() {
    for (let i = 0, due; (due = this.observers.filter((x) => x.due)).length; i++) {
      if (i > 10) throw new Error('the observers never end');
      for (const x of due) {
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
    if (how === 'removed first') remove(order);
    for (const n of order) {
      if (how === 'one by one') remove([n]);
      syncOverlay(this.layers[n] as never, null);
    }
    if (how === 'cleaned first') remove(order);
  }
  tab(shiftKey: boolean) {
    this.activeElement.fire('keydown', { key: 'Tab', shiftKey });
  }
}
