// The page the focus laws of overlay.oracle.test.ts run on: layers as the renderers make them on the web,
// and the parts of a browser that web-overlay.js uses. The focus rules of HTML are here and in no law: an
// inert, disabled or removed control takes no focus, and removing the focused element leaves it on the body.
import { syncOverlay } from '../src/web-overlay.js';

type Listener = { type: string; fn: (event: object) => void };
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
      el.parentElement = this;
      this.children.push(el);
    }
  }
  remove() {
    if (!this.parentElement) return;
    // Chromium sends `focusout` before the removal, WebKit and Firefox send nothing.
    if (this.contains(this.page.activeElement)) this.page.activeElement.blur();
    this.parentElement.children = this.parentElement.children.filter((el) => el !== this);
    this.parentElement = null;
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
  /** Every control here is a button, so none is a link without an address. The page answers nothing else. */
  matches(selector: string) {
    if (selector !== 'a:not([*|href], [tabindex])') throw new Error(`the page cannot answer matches('${selector}')`);
    return false;
  }
  get isConnected() {
    return this.page.body.contains(this);
  }
  checkVisibility({ visibilityProperty = false } = {}) {
    return this.isConnected && !this.up((el) => el.hidden === 'display' || (visibilityProperty && el.hidden != null));
  }
  querySelectorAll(): El[] {
    return this.children.flatMap((el) => [...(el.tabIndex >= 0 ? [el] : []), ...el.querySelectorAll()]);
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
  fire(type: string, props: object) {
    for (const l of [...this.page.root.listeners])
      if (l.type === type) l.fn({ target: this, preventDefault() {}, stopImmediatePropagation() {}, ...props });
  }
  focus() {
    const relatedTarget = this.page.activeElement;
    if (relatedTarget === this || !this.checkVisibility({ visibilityProperty: true }) || this.closest(':disabled'))
      return;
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
  /** What a MutationObserver of the page would have been told about attributes. */
  records = 0;
  private tasks: (() => void)[] = [];
  readonly defaultView = { queueMicrotask: (task: () => void) => void this.tasks.push(task) };
  private readonly spec: Layer[];

  constructor(spec: Layer[]) {
    this.spec = spec;
    this.body.append(this.root);
    this.fill(this.root, 0);
  }
  /** The script has ended: its microtasks run. */
  ended() {
    for (const task of this.tasks.splice(0)) task();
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
  tab(shiftKey: boolean) {
    this.activeElement.fire('keydown', { key: 'Tab', shiftKey });
  }
}
