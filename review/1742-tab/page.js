// Runs in the page. Builds a small screen with a Modal (or a <dialog>), and lets a handler of the app act on Tab.
// Each control is a text field or a button whose id is its name.
// A screen: { modal: [...], page: [...], before: [...], after: [...], root2: [...], closed: [...], inner: [...], shadow,
// buttons }. `closed`: a Modal of the second root that opens after the first one and closes again.
// An entry of `modal` is a name, or { rows: [...], cut } : a List whose first `cut` rows stand last in the document.
globalThis.T = (() => {
  let acts = [], ends = [], root, top, shadow, dialog;
  const by = {};
  const active = () => {
    let a = document.activeElement;
    if (shadow && a === shadow.host) a = shadow.activeElement ?? a;
    return a?.id || a?.localName || 'none';
  };
  const act = {
    prevent: (h, e) => e.preventDefault(),
    preventAndFocus: (h, e) => (e.preventDefault(), by[h.to].focus()),
    focus: (h) => by[h.to].focus(),
    stop: (h, e) => e.stopPropagation(),
    remove: (h) => by[h.from].remove(),
    blur: (h) => by[h.from].blur(),
    disable: (h) => (by[h.from].disabled = true),
    hide: (h) => (by[h.from].style.display = 'none'),
  };
  const hear = (target, at) => {
    for (const capture of [true, false])
      target.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') for (const h of acts) if (h.at === at && !!h.capture === capture) act[h.do](h, e);
      }, capture);
  };
  hear(window, 'window');
  hear(document, 'document');
  const control = (id, buttons) => {
    const el = (by[id] = document.createElement(buttons ? 'button' : 'input'));
    el.id = id;
    if (buttons) el.textContent = id;
    hear(el, id);
    return el;
  };
  const fill = (el, names = [], buttons) => {
    for (const x of names) {
      if (typeof x === 'string') { el.append(control(x, buttons)); continue; }
      const list = document.createElement('div');
      list.dataset.bakeVirtual = '';
      list.style.cssText = `position:relative;height:${x.rows.length * 30}px`;
      const order = x.rows.map((id, i) => [id, i]);
      for (const [id, i] of dialog ? order : [...order.slice(x.cut), ...order.slice(0, x.cut)]) {
        const slot = document.createElement('div');
        slot.dataset.bakeSlot = i;
        slot.style.cssText = `position:absolute;top:${i * 30}px`;
        slot.append(control(id, buttons));
        list.append(slot);
      }
      el.append(list);
      if (!dialog) ends.push(core.keepTabOrder(list));
    }
  };
  const box = (parent, names, buttons, isRoot) => {
    const el = document.createElement('div');
    if (isRoot) el.dataset.bakeRoot = '';
    parent.append(el);
    fill(el, names, buttons);
    return el;
  };
  const layer = (parent, names, buttons) => {
    const el = document.createElement(dialog ? 'dialog' : 'div');
    if (!dialog) { el.className = 'bake-modal'; el.tabIndex = -1; }
    hear(el, 'modal');
    parent.append(el);
    fill(el, names, buttons);
    if (dialog) { el.showModal(); ends.push(() => el.close()); }
    else {
      core.syncOverlay(el, { level: 0, trapFocus: true, passThrough: false });
      ends.push(() => core.syncOverlay(el, null));
    }
    return el;
  };
  return {
    active,
    open(s, asDialog, from, handlers) {
      dialog = asDialog; acts = []; ends = []; shadow = null;
      for (const k in by) delete by[k];
      document.body.replaceChildren();
      const b = s.buttons;
      box(document.body, s.before, b);
      let where = document.body;
      if (s.shadow) { where = document.createElement('div'); document.body.append(where); where = shadow = where.attachShadow({ mode: s.shadow }); }
      root = box(where, s.page, b, true);
      const second = s.root2 && box(document.body, s.root2, b, true);
      box(document.body, s.after, b);
      top = layer(root, s.modal, b);
      if (s.inner) layer(box(top, [], b, true), s.inner, b);
      if (s.closed) { const other = layer(second, s.closed, b); ends.pop()(); other.remove(); }
      by[from].focus();
      acts = handlers.map((h) => ({ from, ...h }));
    },
    close() { acts = []; for (const end of ends.reverse()) end(); },
  };
})();
