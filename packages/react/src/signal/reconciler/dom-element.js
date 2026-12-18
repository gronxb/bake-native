// Public DOM-like element wrapper exposed to refs and synthetic event targets.

import { composeBakeTransformMatrix } from '@bake-native/core/host';
import { REF_EVENT_MASK } from './constants.js';
import { computeRefListenerMask } from './handlers.js';

export function formatDataset(attrs) {
  const out = {};
  for (const [k, v] of attrs.entries()) {
    if (!k.startsWith('data-')) continue;
    const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    out[camel] = v === true ? 'true' : String(v);
  }
  return out;
}

export function normalizeScrollToArgs(optsOrX, y) {
  if (optsOrX && typeof optsOrX === 'object') {
    return {
      x: Number(optsOrX.x ?? optsOrX.left ?? 0) || 0,
      y: Number(optsOrX.y ?? optsOrX.top ?? 0) || 0,
      animated: Boolean(optsOrX.animated || optsOrX.behavior === 'smooth'),
    };
  }
  return {
    x: Number(optsOrX) || 0,
    y: Number(y) || 0,
    animated: false,
  };
}

export function normalizeBoundingRect(rect) {
  const r = rect || { x: 0, y: 0, width: 0, height: 0 };
  const x = Number(r.x) || 0;
  const y = Number(r.y) || 0;
  const width = Number(r.width) || 0;
  const height = Number(r.height) || 0;
  return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
}

function readOffsetMetrics(bn, handle) {
  if (typeof bn.offsetMetrics === 'function') {
    const m = bn.offsetMetrics(handle);
    if (m) return m;
  }
  const r = typeof bn.rect === 'function' ? bn.rect(handle) : null;
  const n = normalizeBoundingRect(r);
  return {
    left: n.x,
    top: n.y,
    width: n.width,
    height: n.height,
    clientLeft: 0,
    clientTop: 0,
    clientWidth: n.width,
    clientHeight: n.height,
    parentKey: 0,
  };
}

function resolveOffsetParentHandle(parentKey, handle, state, bn) {
  if (!parentKey) return null;
  const hit = state.handleByKey.get(parentKey);
  if (hit) return hit;
  if (typeof bn.key !== 'function') return null;
  let cur = state.parentOf.get(handle);
  while (cur) {
    if (bn.key(cur) === parentKey) return cur;
    cur = state.parentOf.get(cur);
  }
  return null;
}

export function normalizeRefListenerKey(type, options) {
  const base = String(type).toLowerCase();
  const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
  return { base, capture, key: base + (capture ? 'capture' : '') };
}

export function createDomElement(handle, ctx) {
  const { state, getBn, scheduleHydrationCommit } = ctx;
  const meta = state.getMeta(handle);
  const el = {
    handle,
    nodeType: 1,
    get id() {
      const v = meta.attrs.get('id');
      return v !== undefined && v !== null ? String(v) : '';
    },
    set id(v) {
      const s = v == null ? '' : String(v);
      meta.attrs.set('id', s);
      const bn = getBn();
      if (typeof bn.attr === 'function') bn.attr(handle, 'id', s || null);
    },
    get tagName() {
      return meta.tagName ? String(meta.tagName).toUpperCase() : '';
    },
    get type() {
      const t = meta.attrs.get('type');
      if (t !== undefined && t !== null) return String(t);
      if (meta.tagName === 'textarea') return 'textarea';
      return '';
    },
    get value() {
      return meta.value;
    },
    set value(v) {
      const s = v == null ? '' : String(v);
      meta.value = s;
      const bn = getBn();
      if (typeof bn.attr === 'function') {
        bn.attr(handle, 'value', s);
        scheduleHydrationCommit(bn);
      }
    },
    get checked() {
      return Boolean(meta.checked);
    },
    set checked(v) {
      meta.checked = Boolean(v);
    },
    get scrollTop() {
      return meta.scrollTop;
    },
    set scrollTop(v) {
      meta.scrollTop = Number(v) || 0;
    },
    get scrollLeft() {
      return meta.scrollLeft;
    },
    set scrollLeft(v) {
      meta.scrollLeft = Number(v) || 0;
    },
    get dataset() {
      return formatDataset(meta.attrs);
    },
    getAttribute(name) {
      if (name === 'class' || name === 'className') {
        return meta.className || null;
      }
      if (!meta.attrs.has(name)) return null;
      const v = meta.attrs.get(name);
      return v === true ? 'true' : String(v);
    },
    focus() {
      const bn = getBn();
      if (typeof bn.focus === 'function') bn.focus(handle, false);
    },
    blur() {
      const bn = getBn();
      if (typeof bn.blur === 'function') bn.blur(handle);
    },
    scrollTo(optsOrX, y) {
      const bn = getBn();
      const { x: sx, y: sy, animated } = normalizeScrollToArgs(optsOrX, y);
      meta.scrollLeft = sx;
      meta.scrollTop = sy;
      if (typeof bn.scrollTo === 'function') {
        bn.scrollTo(handle, sx, sy, animated);
      }
    },
    measure(cb) {
      const bn = getBn();
      const r = typeof bn.rect === 'function' ? bn.rect(handle) : { x: 0, y: 0, width: 0, height: 0 };
      if (typeof cb === 'function') cb(r.x, r.y, r.width, r.height, r.x, r.y);
      return r;
    },
    getBoundingClientRect() {
      const bn = getBn();
      const r = typeof bn.rect === 'function' ? bn.rect(handle) : null;
      return normalizeBoundingRect(r);
    },
    get offsetLeft() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).left) || 0);
    },
    get offsetTop() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).top) || 0);
    },
    get offsetWidth() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).width) || 0);
    },
    get offsetHeight() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).height) || 0);
    },
    get offsetParent() {
      const bn = getBn();
      const parentHandle = resolveOffsetParentHandle(readOffsetMetrics(bn, handle).parentKey, handle, state, bn);
      return parentHandle ? getDomElement(parentHandle, ctx) : null;
    },
    get clientLeft() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).clientLeft) || 0);
    },
    get clientTop() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).clientTop) || 0);
    },
    get clientWidth() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).clientWidth) || 0);
    },
    get clientHeight() {
      return Math.round(Number(readOffsetMetrics(getBn(), handle).clientHeight) || 0);
    },
    setTransform(a, b, c, d, tx, ty) {
      const bn = getBn();
      const bnTranslate = typeof bn.translate === 'function' ? bn.translate : null;
      if (b === undefined && a != null && typeof a === 'object' && a._pure === 1 && bnTranslate) {
        if (bnTranslate(handle, a._tx, a._ty) !== true) scheduleHydrationCommit(bn);
        return;
      }
      const hasTranslate = bnTranslate !== null;
      const hasTransform = typeof bn.transform === 'function';
      if (!hasTranslate && !hasTransform) return;
      let applied;
      if (b === undefined && a != null && (typeof a === 'object' || typeof a === 'string')) {
        const f = typeof a === 'object' ? a.$$bakeTransform : null;
        if (Array.isArray(f) && f.length === 3 && f[0] === 1) {
          applied = hasTranslate ? bnTranslate(handle, f[1], f[2]) : bn.transform(handle, 1, 0, 0, 1, f[1], f[2]);
        } else {
          const m = composeBakeTransformMatrix(a);
          if (!m) return;
          if (hasTranslate && m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) {
            applied = bnTranslate(handle, m[4], m[5]);
          } else if (hasTransform) {
            applied = bn.transform(handle, m[0], m[1], m[2], m[3], m[4], m[5]);
          } else {
            return;
          }
        }
      } else if (hasTranslate && a === 1 && b === 0 && c === 0 && d === 1) {
        applied = bnTranslate(handle, tx, ty);
      } else if (hasTransform) {
        applied = bn.transform(handle, a, b, c, d, tx, ty);
      } else {
        return;
      }
      if (applied !== true) {
        scheduleHydrationCommit(bn);
      }
    },
    setOpacity(v) {
      const bn = getBn();
      if (typeof bn.opacity === 'function') {
        bn.opacity(handle, v);
        scheduleHydrationCommit(bn);
      }
    },
    setPointerCapture(pointerId) {
      state.capturedPointers.set(pointerId, handle);
    },
    releasePointerCapture(pointerId) {
      if (state.capturedPointers.get(pointerId) === handle) state.capturedPointers.delete(pointerId);
    },
    hasPointerCapture(pointerId) {
      return state.capturedPointers.get(pointerId) === handle;
    },
    showPopover(opts) {
      const bn = getBn();
      const ld = meta.attrs.get('popover') !== 'manual';
      meta.popoverOpen = true;
      // The element that showed it (`{ source }`): a press inside it does not light-dismiss it.
      const source = opts?.source?.handle ?? null;
      if (typeof bn.showPopover === 'function') bn.showPopover(handle, ld, source);
      scheduleHydrationCommit(bn);
    },
    hidePopover() {
      const bn = getBn();
      meta.popoverOpen = false;
      if (typeof bn.hideOverlay === 'function') bn.hideOverlay(handle);
      scheduleHydrationCommit(bn);
    },
    togglePopover(opts) {
      const force = typeof opts === 'boolean' ? opts : opts?.force;
      const wantOpen = force === undefined ? !meta.popoverOpen : Boolean(force);
      if (wantOpen) el.showPopover(typeof opts === 'object' ? opts : undefined);
      else el.hidePopover();
      return wantOpen;
    },
    addEventListener(type, fn, options) {
      if (fn == null) return;
      const { base, key } = normalizeRefListenerKey(type, options);
      if (!(base in REF_EVENT_MASK)) {
        const err = new Error(`E_UNSUPPORTED: addEventListener("${base}") is not supported on native targets.`);
        err.code = 'E_UNSUPPORTED';
        throw err;
      }
      if (!meta.refListeners) meta.refListeners = new Map();
      let set = meta.refListeners.get(key);
      if (!set) {
        set = new Set();
        meta.refListeners.set(key, set);
      }
      if (options?.once) {
        const once = function (event) {
          el.removeEventListener(type, once, options);
          return typeof fn === 'function' ? fn.call(this, event) : fn.handleEvent(event);
        };
        once.__bakeOnceOf = fn;
        set.add(once);
      } else {
        set.add(fn);
      }
      const bn = getBn();
      state.ensureKey(bn, handle, meta);
      const nextMask = (meta.propHandlerMask || 0) | computeRefListenerMask(meta);
      if (nextMask !== meta.handlerMask) {
        bn.handlers(handle, nextMask);
        meta.handlerMask = nextMask;
        scheduleHydrationCommit(bn);
      }
    },
    removeEventListener(type, fn, options) {
      if (!meta.refListeners) return;
      const { key } = normalizeRefListenerKey(type, options);
      const set = meta.refListeners.get(key);
      if (!set) return;
      if (!set.delete(fn)) {
        for (const f of set) {
          if (f.__bakeOnceOf === fn) {
            set.delete(f);
            break;
          }
        }
      }
      if (set.size === 0) {
        meta.refListeners.delete(key);
        if (meta.refListeners.size === 0) meta.refListeners = null;
        const bn = getBn();
        const nextMask = (meta.propHandlerMask || 0) | computeRefListenerMask(meta);
        if (nextMask !== meta.handlerMask) {
          bn.handlers(handle, nextMask);
          meta.handlerMask = nextMask;
          scheduleHydrationCommit(bn);
        }
      }
    },
  };
  return el;
}

export function getDomElement(handle, ctx) {
  if (!handle) return null;
  let el = ctx.state.domElementByHandle.get(handle);
  if (el) return el;
  el = createDomElement(handle, ctx);
  ctx.state.domElementByHandle.set(handle, el);
  return el;
}
