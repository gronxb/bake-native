// A style with a signal on a DOM element. The renderer gets one plain object per binding. When a
// signal changes, that object is updated in place and the changed properties go straight to the
// elements, so the renderer's next diff starts from what the elements really show.
// The writer of the compiled templates. It keeps an element hidden that Suspense hides, and gives
// it the new `display` when it shows again.
import { setStyle } from 'octane/internal/client';
import { SIGNAL_BINDING_READ, SIGNAL_BINDING_SUBSCRIBE } from 'octane/signals';
import { isSignal } from './style-binding.js';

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
    // What the elements show. A removed property stays as null, so its place in the order stays.
    this.style = {};
    // Every property a signal changed after the first render, and how often that happened.
    this.changed = {};
    this.version = -1;
    this.elements = new Set();
    this.stop = undefined;
  }

  update() {
    const next = this.binding[SIGNAL_BINDING_READ]();
    if (this.version >= 0 && next === this.last) return;
    this.last = next;
    const values = typeof next === 'string' ? parseDeclarations(next) : (next ?? NOTHING);
    const patch = {};
    let dirty = false;
    for (const name in this.style) {
      if (this.style[name] !== null && values[name] == null) {
        patch[name] = null;
        dirty = true;
      }
    }
    for (const name in values) {
      const value = values[name];
      if (value != null && value !== this.style[name]) {
        patch[name] = value;
        dirty = true;
      }
    }
    if (!dirty && this.version >= 0) return;
    Object.assign(this.style, patch);
    if (++this.version === 0) return;
    Object.assign(this.changed, patch);
    for (const styled of this.elements) setStyle(styled.element, patch, NOTHING);
  }

  add(styled) {
    if (this.elements.has(styled)) return;
    this.elements.add(styled);
    this.stop ??= this.binding[SIGNAL_BINDING_SUBSCRIBE](() => this.update());
    // A signal that changed between the render and the commit.
    if (styled.version !== this.version) setStyle(styled.element, this.changed, NOTHING);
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
    this.web?.delete(this);
    this.web = web;
    this.version = version;
    if (this.element !== null) web.add(this);
  }

  ref(user) {
    if (this.attach === undefined || this.user !== user) {
      this.user = user;
      this.attach = (element) => {
        this.element = element;
        this.web?.add(this);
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
