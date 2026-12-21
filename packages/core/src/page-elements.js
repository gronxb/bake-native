// document.documentElement / document.body on native targets: the document's own elements.
// `bake build` rewrites the two to __bakePageHtml / __bakePageBody and includes this module only in
// bundles that name them (__BAKE_PAGE_ELEMENTS__, fail-closed.ts usesPageElements). What JS sets
// on them (className, classList, id, attributes, the inline style) goes to the core once per
// microtask through `send` (host-runtime.js: an `update` of their reserved batch ids): their
// selectors match it and the page styles cascade it. Reads return the assigned values.

/** Installs __bakePageHtml and __bakePageBody on `global`; `send(elements)` sends their props. */
export function installPageElements(global, send) {
  const pendingPage = new Set();
  function flush() {
    const elements = [...pendingPage];
    pendingPage.clear();
    send(elements);
  }
  const kebab = (name) => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()));
  const camelName = (name) => (name.startsWith('--') ? name : name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
  function pageElement(index, tagName) {
    const classes = [];
    const attrs = new Map();
    const style = new Map(); // camelCase -> value
    let id = '';
    const el = {
      __index: index,
      tagName,
      __props() {
        const props = {};
        if (classes.length) props.class = classes.join(' ');
        if (id) props.id = id;
        for (const [k, v] of attrs) props[k] = v;
        if (style.size) props.style = Object.fromEntries(style);
        return props;
      },
    };
    const changed = () => {
      if (pendingPage.size === 0) Promise.resolve().then(flush);
      pendingPage.add(el);
    };
    const setClasses = (list) => {
      const next = [];
      for (const c of list) if (c && !next.includes(c)) next.push(c);
      if (next.length === classes.length && next.every((c, i) => c === classes[i])) return;
      classes.length = 0;
      classes.push(...next);
      changed();
    };
    const parseStyle = (text) => {
      style.clear();
      for (const decl of String(text).split(';')) {
        const at = decl.indexOf(':');
        if (at > 0) style.set(camelName(decl.slice(0, at).trim()), decl.slice(at + 1).trim());
      }
      changed();
    };
    const setStyle = (name, value) => {
      const key = camelName(name);
      const v = value == null ? '' : String(value);
      if (v === '') {
        if (!style.delete(key)) return;
      } else {
        if (style.get(key) === v) return;
        style.set(key, v);
      }
      changed();
    };
    const styleTarget = {
      setProperty(name, value) {
        setStyle(name, value);
      },
      removeProperty(name) {
        const old = style.get(camelName(name)) ?? '';
        setStyle(name, '');
        return old;
      },
      getPropertyValue(name) {
        return style.get(camelName(name)) ?? '';
      },
      get cssText() {
        return [...style].map(([k, v]) => kebab(k) + ': ' + v + ';').join(' ');
      },
      set cssText(text) {
        parseStyle(text);
      },
    };
    el.style = new Proxy(styleTarget, {
      get(t, k) {
        return k in t ? t[k] : typeof k === 'string' ? (style.get(k) ?? '') : undefined;
      },
      set(t, k, v) {
        if (k === 'cssText') t.cssText = v;
        else setStyle(String(k), v);
        return true;
      },
    });
    el.classList = {
      add(...names) {
        setClasses([...classes, ...names]);
      },
      remove(...names) {
        setClasses(classes.filter((c) => !names.includes(c)));
      },
      toggle(name, force) {
        const on = force === undefined ? !classes.includes(name) : !!force;
        setClasses(on ? [...classes, name] : classes.filter((c) => c !== name));
        return on;
      },
      contains(name) {
        return classes.includes(name);
      },
      replace(a, b) {
        if (!classes.includes(a)) return false;
        setClasses(classes.map((c) => (c === a ? b : c)));
        return true;
      },
      item(i) {
        return classes[i] ?? null;
      },
      get length() {
        return classes.length;
      },
      get value() {
        return classes.join(' ');
      },
      toString() {
        return classes.join(' ');
      },
    };
    Object.defineProperty(el, 'className', {
      get() {
        return classes.join(' ');
      },
      set(v) {
        setClasses(String(v).split(/\s+/));
      },
    });
    Object.defineProperty(el, 'id', {
      get() {
        return id;
      },
      set(v) {
        const next = String(v);
        if (next !== id) {
          id = next;
          changed();
        }
      },
    });
    el.setAttribute = (name, value) => {
      const n = String(name).toLowerCase();
      if (n === 'class') el.className = value;
      else if (n === 'id') el.id = value;
      else if (n === 'style') parseStyle(value);
      else if (attrs.get(n) !== String(value)) {
        attrs.set(n, String(value));
        changed();
      }
    };
    el.getAttribute = (name) => {
      const n = String(name).toLowerCase();
      if (n === 'class') return classes.length ? classes.join(' ') : null;
      if (n === 'id') return id || null;
      if (n === 'style') return style.size ? styleTarget.cssText : null;
      return attrs.has(n) ? attrs.get(n) : null;
    };
    el.hasAttribute = (name) => el.getAttribute(name) !== null;
    el.removeAttribute = (name) => {
      const n = String(name).toLowerCase();
      if (n === 'class') setClasses([]);
      else if (n === 'id') el.id = '';
      else if (n === 'style') {
        if (style.size) {
          style.clear();
          changed();
        }
      } else if (attrs.delete(n)) changed();
    };
    return el;
  }
  global.__bakePageHtml = pageElement(0, 'HTML');
  global.__bakePageBody = pageElement(1, 'BODY');
}
