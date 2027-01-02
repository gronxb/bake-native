// Shared: bundles, pages, one screen on `<dialog>`, parent and head.
import { join } from 'node:path';
import * as pw from 'playwright';
import { build } from 'vite';

const posix = (p) => p.replaceAll('\\', '/');
export async function bundle(repo) {
  const core = posix(join(repo, 'packages/core/src'));
  const id = posix(join(import.meta.dirname, `entry-${repo.replace(/\W/g, '')}.js`));
  const code = `export { keepTabOrder } from '${core}/web-tab-order.js';\nexport { syncOverlay } from '${core}/web-overlay.js';`;
  const result = await build({
    configFile: false, root: import.meta.dirname, logLevel: 'error',
    plugins: [{ name: 'entry', enforce: 'pre', resolveId: (s) => (posix(s) === id ? id : null), load: (p) => (p === id ? code : null) }],
    build: { write: false, minify: false, lib: { entry: id, formats: ['iife'], name: 'core' } },
  });
  return (Array.isArray(result) ? result : [result])[0].output.find((x) => x.type === 'chunk').code;
}

const RUNTIME = () => {
  const live = new Map(), ids = new WeakMap(), wraps = new WeakMap();
  let last = 0, calls = 0, mine = false;
  const nid = (x) => (ids.has(x) || ids.set(x, ++last), ids.get(x));
  const realAdd = EventTarget.prototype.addEventListener, realRemove = EventTarget.prototype.removeEventListener;
  const cap = (o) => (o?.capture ?? o) === true;
  EventTarget.prototype.addEventListener = function (type, fn, o) {
    const me = this ?? window;
    if (type !== 'keydown' || mine || !fn) return realAdd.call(me, type, fn, o);
    if (!wraps.has(fn)) wraps.set(fn, function (e) { calls++; return fn.call(this, e); });
    const key = `${nid(me)} ${nid(fn)} ${cap(o)}`;
    live.set(key, `${me === window ? 'window' : me === document ? 'document' : (me.id || me.localName)} ${cap(o) ? 'capture' : 'bubble'}`);
    o?.signal?.addEventListener('abort', () => live.delete(key));
    return realAdd.call(me, type, wraps.get(fn), o);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, o) {
    const me = this ?? window;
    if (type !== 'keydown' || mine || !fn) return realRemove.call(me, type, fn, o);
    live.delete(`${nid(me)} ${nid(fn)} ${cap(o)}`);
    return realRemove.call(me, type, wraps.get(fn) ?? fn, o);
  };
  const ranges = [];
  const realRange = document.createRange;
  Document.prototype.createRange = function () { const r = realRange.call(this); ranges.push(new WeakRef(r)); return r; };
  let ends = [], off = new AbortController(), log = [];
  const on = (t, type, fn, c) => { mine = true; realAdd.call(t, type, fn, { capture: c, signal: off.signal }); mine = false; };
  const $ = (id, root = document) => {
    const hit = root.getElementById ? root.getElementById(id) : root.querySelector('#' + id);
    if (hit) return hit;
    for (const h of root.querySelectorAll('[data-shadow]')) { const x = h.shadowRoot && $(id, h.shadowRoot); if (x) return x; }
    return null;
  };
  const attr = (c) => `id="${c.id}"${c.rank ? ` tabindex="${c.rank}"` : ''}`;
  const KIND = {
    button: (c) => `<button ${attr(c)}>${c.id}</button>`,
    input: (c) => `<input ${attr(c)}>`, number: (c) => `<input type="number" ${attr(c)}>`, check: (c) => `<input type="checkbox" ${attr(c)}>`,
    radio: (c) => `<input type="radio" name="g" ${attr(c)}>`,
    area: (c) => `<textarea ${attr(c)}></textarea>`, select: (c) => `<select ${attr(c)}><option>1</select>`,
    link: (c) => `<a href="#x" ${attr(c)}>${c.id}</a>`, div: (c) => `<div role="button" id="${c.id}" tabindex="${c.rank || 0}">${c.id}</div>`,
    empty: (c) => `<div role="button" id="${c.id}" tabindex="${c.rank || 0}" style="height:10px"></div>`,
    edit: (c) => `<div contenteditable ${attr(c)}>${c.id}</div>`, span: (c) => `<span ${attr(c)}>${c.id}</span>`,
    head: (c) => `<h2 id="${c.id}" tabindex="-1">${c.id}</h2>`, title: (c) => `<h3 id="${c.id}">title ${c.id}</h3>`,
    frame: (c) => `<iframe ${attr(c)} style="height:20px"></iframe>`,
  };
  const html = (n, kind) => {
    if (Array.isArray(n)) return n.map((x) => html(x, kind)).join('');
    if (n.t === 'c') return KIND[n.k](n);
    if (n.t === 'p') return `<p>${html(n.kids, kind)}</p>`.replaceAll('<p>', '<section>').replaceAll('</p>', '</section>');
    if (n.t === 'text') return 'text';
    if (n.t === 'g') return `<div id="${n.id}" tabindex="${n.rank || 0}">${html(n.kids, kind)}row</div>`;
    if (n.t === 'shadow') return `<div id="${n.id}" data-shadow="${encodeURIComponent(html(n.kids, kind))}"></div>`;
    if (n.t === 'list') {
      const slots = n.rows.map((r, i) => `<div data-bake-slot style="position:absolute;left:0;top:${i * 30}px;height:30px">${html(r, kind)}</div>`);
      const all = kind === 'dialog' ? slots : [...slots.slice(n.cut), ...slots.slice(0, n.cut)];
      return `<div ${kind === 'dialog' ? '' : 'data-bake-virtual '}style="position:relative;height:${n.rows.length * 30}px">${all.join('')}</div>`;
    }
  };
  const fill = (root) => { for (const h of root.querySelectorAll('[data-shadow]')) { const s = h.attachShadow({ mode: 'open' }); s.innerHTML = decodeURIComponent(h.dataset.shadow); fill(s); } };
  const layer = (kind, id, content) => {
    const el = document.createElement(kind === 'dialog' ? 'dialog' : 'div');
    el.id = id;
    if (kind !== 'dialog') Object.assign(el, { className: 'bake-modal', tabIndex: -1, style: 'position:fixed;inset:0;margin:0' });
    el.innerHTML = html(content, kind);
    return el;
  };
  const show = (kind, el) => {
    if (kind === 'dialog') { el.showModal(); ends.push(() => el.open && el.close()); }
    else { core.syncOverlay(el, { level: 0, trapFocus: true, passThrough: false }); ends.push(() => core.syncOverlay(el, null)); }
  };
  const close = () => { for (const end of ends.splice(0).reverse()) end(); };
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const send = (t, key, bubbles) => t.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles, cancelable: true }));
  const fresh = (r) => { const b = document.createElement('button'); b.id = b.textContent = 'N'; if (r) b.tabIndex = r; return b; };
  const ACT = {
    nothing() {}, prevent: (c) => c.e.preventDefault(), stop: (c) => c.e.stopPropagation(), stopNow: (c) => c.e.stopImmediatePropagation(),
    focus: (c, x) => $(x)?.focus(), blur: (c) => c.el.blur(), remove: (c) => c.el.remove(),
    removeBox: (c) => (['SECTION', 'DIV'].includes(c.el.parentElement?.tagName) && !c.el.parentElement.classList.contains('bake-modal') && !c.el.parentElement.dataset.bakeRoot ? c.el.parentElement : c.el).remove(),
    hide: (c) => (c.el.style.display = 'none'), invisible: (c) => (c.el.style.visibility = 'hidden'), disable: (c) => (c.el.disabled = true), inert: (c) => (c.el.inert = true),
    text: (c) => (c.el.textContent = 'n'), empty: (c) => (c.el.textContent = ''), rmTab: (c) => c.el.removeAttribute('tabindex'), setTab: (c, r) => (c.el.tabIndex = r),
    before: (c, r) => c.el.before(fresh(r)), after: (c, r) => c.el.after(fresh(r)), append: (c, r) => c.el.append(fresh(r)), prepend: (c, r) => c.el.prepend(fresh(r)),
    textBefore: (c) => c.el.before('err'), boxBefore: (c) => c.el.before(document.createElement('p')),
    moveEnd: (c) => c.el.parentElement?.append(c.el), rmPrev: (c) => c.el.previousElementSibling?.remove(), rmNext: (c) => c.el.nextElementSibling?.remove(),
    disNext: (c) => c.el.nextElementSibling && (c.el.nextElementSibling.disabled = true),
    enter: (c) => send(c.el, 'Enter', true), tabEl: (c) => send(c.el, 'Tab', true), tabElQuiet: (c) => send(c.el, 'Tab', false), tabDoc: () => send(document, 'Tab', true),
    wrap: (c) => { const b = document.createElement('div'); c.el.before(b); b.append(c.el); },
    replace: (c) => c.el.replaceWith('saved'), close: () => close(), throw: () => { throw new Error('planned'); },
  };
  globalThis.R = {
    $, deep, close, ranges, show, layer, on, html, fill,
    keep: (l) => ends.push(core.keepTabOrder(l)),
    live: () => [...live.values()], calls: () => calls, zero: () => (calls = 0),
    at: () => { const a = deep(); return a?.id || a?.localName || 'none'; },
    log: () => log.splice(0),
    open(kind, s) {
      close(); off.abort(); off = new AbortController(); log = [];
      document.activeElement?.blur?.();
      document.body.innerHTML = '<div data-bake-root></div>' + (s.outside ? '<button id="O">O</button>' : '');
      const root = document.body.firstChild;
      let armed = false;
      const inner = s.inner ? 'M2' : 'M';
      const bind = (h, t) => on(t, 'keydown', (e) => {
        if (!armed || e.key !== 'Tab' || !e.isTrusted || h.done) return;
        h.done = true;
        for (const [name, arg] of h.acts) ACT[name]({ el: s.el, e }, arg);
      }, h.cap);
      const hs = s.handlers.map((h) => ({ ...h, done: false }));
      const global = { document, window };
      for (const h of hs) if (h.early && global[h.at]) bind(h, global[h.at]);
      const el = layer(kind, 'M', s.tree);
      root.append(el); fill(el);
      if (s.inner) { const two = layer(kind, 'M2', s.inner); el.append(two); fill(two); }
      if (kind !== 'dialog') for (const l of document.querySelectorAll('[data-bake-virtual]')) ends.push(core.keepTabOrder(l));
      show(kind, el);
      if (s.inner) show(kind, $('M2'));
      for (const h of hs) if (!(h.early && global[h.at]) && global[h.at]) bind(h, global[h.at]);
      const start = s.from.startsWith('@') ? null : $(s.from);
      start?.focus();
      if (s.from === '@root') $(inner).focus();
      this.arm = () => {
        armed = true;
        s.el = deep();
        for (const h of hs) { const t = { el: s.el, parent: s.el?.parentElement, modal: $(inner) }[h.at]; if (t) bind(h, t); }
      };
      if (s.defaultValue && start) start.oninput = () => (start.defaultValue = start.value);
    },
  };
};

export async function pages(engine, variants) {
  const browser = await pw[engine].launch();
  const out = { browser, errors: {} };
  for (const [name, code] of Object.entries(variants)) {
    const page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
    out.errors[name] = [];
    page.on('pageerror', (e) => out.errors[name].push(e.message));
    await page.setContent('<!doctype html><body></body>');
    await page.evaluate(`(${RUNTIME})()`);
    if (code) await page.addScriptTag({ content: code + ';globalThis.core=core;' });
    out[name] = page;
  }
  return out;
}

/** Runs one screen. Gives where the focus is after each press. */
export async function one(page, kind, s) {
  await page.evaluate(([k, x]) => R.open(k, x), [kind, s]);
  if (s.from.startsWith('@click')) {
    const box = await page.locator('#' + s.from.slice(7)).boundingBox();
    if (!box) return ['nobox'];
    await page.mouse.click(box.x + 5, box.y + box.height / 2);
  }
  if (s.typed) for (const k of s.typed) k === '\n' ? await page.keyboard.press('Enter') : await page.keyboard.type(k);
  await page.evaluate(() => R.arm());
  const at = [];
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press(s.key);
    // A control that cannot have the focus any more loses it when the page is drawn.
    at.push(await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(R.at()))))));
  }
  return at;
}
const prevents = (s) => s.handlers.some((h) => h.acts.some(([n]) => n === 'prevent'));
/** Whether `x` is as the `<dialog>` did. At its end a `<dialog>` gives the focus to the browser, and a Modal goes round. */
export const same = (ref, x, s) => x[0] === ref[0] || (ref[0] === 'body' && !prevents(s) && x[0] === ref[1]);
export const B = (id, rank = 0, k = 'button') => ({ t: 'c', id, k, rank });
export const P = (...kids) => ({ t: 'p', kids });
export const G = (id, ...kids) => ({ t: 'g', id, kids });
export const L = (cut, ...rows) => ({ t: 'list', cut, rows: rows.map((r) => [r].flat()) });
export const H = (at, acts, cap = false, early = false) => ({ at, acts: acts.map((a) => [a].flat()), cap, early });
export const S = (tree, from, key, handlers = [], more = {}) => ({ tree, from, key, handlers: [handlers].flat(), ...more });

export const rnd = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const line = (s) => {
  const n = (x) => (Array.isArray(x) ? x.map(n).join(' ') : x.t === 'c' ? x.id + (x.k === 'button' ? '' : ':' + x.k) + (x.rank ? '^' + x.rank : '') : x.t === 'p' ? `(${n(x.kids)})` : x.t === 'g' ? `${x.id}{${n(x.kids)}}` : x.t === 'text' ? '"t"' : x.t === 'shadow' ? `${x.id}#(${n(x.kids)})` : `L/${x.cut}[${x.rows.map(n).join(' | ')}]`);
  const h = s.handlers.map((h) => `${h.early ? 'early ' : ''}${h.at}${h.cap ? '!' : ''}: ${h.acts.map((a) => a.join(' ')).join(', ')}`).join(' ; ');
  return `[${n(s.tree)}]${s.inner ? ` > [${n(s.inner)}]` : ''}${s.outside ? ' O' : ''} ${s.key} on ${s.from}${s.typed ? ' typed ' + JSON.stringify(s.typed) : ''}${s.defaultValue ? ' dv' : ''} {${h}}`;
};
