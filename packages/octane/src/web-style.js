// A style with a signal on a DOM element. The renderer gets one plain object per binding. When a
// signal changes, that object is updated in place and the changed properties go straight to the
// elements, so the renderer's next diff starts from what the elements really show.
// The writer of the compiled templates. It keeps an element hidden that Suspense hides, and gives
// it the new `display` when it shows again.
import { setStyle } from 'octane/internal/client';
import { webSourceOrder } from '@bake-native/core/host';
import { SIGNAL_BINDING_READ, SIGNAL_BINDING_SUBSCRIBE } from 'octane/signals';

/** The declarations of a CSS text. A semicolon in quotes or parentheses is part of a value. */
export function parseDeclarations(text) {
  const out = {};
  for (const part of text
    .replace(/\/\*[^]*?\*\//g, '')
    .match(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\([^)]*\)|[^;])+/g) ?? []) {
    const colon = part.indexOf(':');
    if (colon > 0) out[part.slice(0, colon).trim()] = part.slice(colon + 1).trim();
  }
  return out;
}

function attachRef(ref, element) {
  if (ref == null) return undefined;
  if (typeof ref === 'function') {
    const cleanup = ref(element);
    return typeof cleanup === 'function' ? cleanup : () => ref(null);
  }
  ref.current = element;
  return () => {
    ref.current = null;
  };
}

const NOTHING = {};

class WebStyle {
  constructor(binding) {
    this.binding = binding;
    this.last = undefined;
    // What the elements show, in source order.
    this.style = {};
    // Every property that an earlier value had and this one does not.
    this.removed = {};
    this.version = -1;
    this.elements = new Set();
    this.stop = undefined;
  }

  /** Whether an element that shows `other` shows this style, longhands and shorthands included. */
  same(other) {
    const names = Object.keys(this.style);
    const others = Object.keys(other.style);
    return (
      names.length === others.length &&
      names.every((name, i) => name === others[i] && this.style[name] === other.style[name])
    );
  }

  update() {
    const next = this.binding[SIGNAL_BINDING_READ]();
    if (this.version >= 0 && next === this.last) return;
    this.last = next;
    const { style, removed } = this;
    // No two names of the values set the same side, or a change of one changes the text of all
    // (webSourceOrder). So the names that changed are enough, the removed ones first.
    const values = typeof next === 'string' ? webSourceOrder(parseDeclarations(next)) : (next ?? NOTHING);
    const patch = {};
    for (const name in style) if (values[name] == null) patch[name] = removed[name] = null;
    for (const name in values) if (values[name] != null && values[name] !== style[name]) patch[name] = values[name];
    if (this.version >= 0 && Object.keys(patch).length === 0) return;
    // In source order, as the values are.
    for (const name in style) delete style[name];
    for (const name in values) {
      if (values[name] == null) continue;
      delete removed[name];
      style[name] = values[name];
    }
    if (++this.version > 0) for (const styled of this.elements) setStyle(styled.element, patch, NOTHING);
  }

  add(styled) {
    if (this.elements.has(styled)) return;
    this.elements.add(styled);
    this.stop ??= this.binding[SIGNAL_BINDING_SUBSCRIBE](() => this.update());
    // The element had another style before, or a signal changed between the render and the commit.
    if (styled.version !== this.version) setStyle(styled.element, { ...this.removed, ...this.style }, NOTHING);
    this.update();
  }

  delete(styled) {
    if (!this.elements.delete(styled) || this.elements.size > 0) return;
    this.stop();
    this.stop = undefined;
  }
}

const styles = new WeakMap();

export function webStyle(binding) {
  let style = styles.get(binding);
  if (style === undefined) styles.set(binding, (style = new WebStyle(binding)));
  return style;
}

/** One element with a signal in its style. It moves between bindings without a new ref. */
export class StyledElement {
  element = null;
  web = null;
  version = 0;
  user = undefined;
  attach = undefined;

  follow(web, version) {
    const last = this.web;
    last?.delete(this);
    this.web = web;
    // The renderer wrote what is different from the style before, which can be a plain one, without
    // the family of each property. So the element gets the whole style once.
    this.version = last !== null && this.element !== null && web.same(last) ? version : -1;
    if (this.element !== null) web.add(this);
  }

  ref(user) {
    if (this.attach === undefined || this.user !== user) {
      this.user = user;
      this.attach = (element) => {
        // `bake build` looks for the first fetches of a web app on a host without a DOM: no `style`.
        this.element = element.style === undefined ? null : element;
        if (this.element !== null) this.web?.add(this);
        const detach = attachRef(user, element);
        // The element is gone, hidden by Suspense, or has a plain style now.
        return () => {
          this.web?.delete(this);
          this.element = null;
          this.version = -1;
          detach?.();
        };
      };
    }
    return this.attach;
  }
}
