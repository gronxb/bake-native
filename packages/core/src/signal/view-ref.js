import { transform } from '../transform.js';
import { transformFunctions, unitOpacity } from '../view-ref.js';

export function createSignalViewRefs(signalSession) {
  const { bn } = signalSession;
  const bnTranslate = typeof bn?.translate === 'function' ? bn.translate : null;
  const bindTranslation = bn?.bindTranslation;
  class SignalViewRef {
    constructor(el, id) {
      this.$$bakeView = el;
      this._id = id;
      this._rec = signalSession.nodes?.get(id) ?? null;
      this._attached = Boolean(this._rec?.handle);
      this._handle = null;
      this._translate = null;
    }
    setTransform(t, y) {
      if (signalSession.closing) return false;
      let x = t;
      if (typeof t !== 'number') {
        if (t?._pure === 1) {
          x = t._tx;
          y = t._ty;
        } else {
          const f = transformFunctions(t);
          if (f.length !== 3 || f[0] !== 1) return signalSession.setTransformDirect(this._id, t);
          x = f[1];
          y = f[2];
        }
      }
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw new RangeError('View ref: setTransform takes finite numbers');
      if (bnTranslate) {
        let rec = this._rec;
        if (!rec || rec.destroyed) this._rec = rec = signalSession.nodes.get(this._id) ?? null;
        if (!rec?.handle) {
          this._handle = this._translate = null;
          return false;
        }
        if (bindTranslation && this._handle !== rec.handle) {
          this._handle = rec.handle;
          this._translate = bindTranslation(rec.handle);
        }
        // Call without a receiver so Hermes needn't wrap the ref in a JSI handle on every frame.
        const translate = this._translate;
        const applied = translate ? translate(x, y) : bnTranslate(rec.handle, x, y);
        if (applied !== true) signalSession.scheduleDirectCommit();
        return true;
      }
      return signalSession.setTransformDirect(this._id, typeof t === 'number' ? transform().translate(x, y) : t);
    }
    setOpacity(o) {
      if (signalSession.closing) return false;
      unitOpacity(o);
      return signalSession.setOpacityDirect(this._id, o);
    }
    measureInWindow(callback) {
      if (typeof callback !== 'function') return;
      if (!this.$$bakeView) return;
      if (
        !signalSession.closing &&
        typeof signalSession.hasPendingChanges === 'function' &&
        signalSession.hasPendingChanges()
      ) {
        signalSession.commitDirect?.();
      }
      let r = null;
      if (signalSession.nodes) {
        let rec = this._rec;
        if (!rec || rec.destroyed) {
          const live = signalSession.nodes.get(this._id) ?? null;
          if (live) this._rec = rec = live;
        }
        if (rec?.handle) this._attached = true;
        // Matches React Native v0.89.1 ReactNativeElement.js: a ref handle that has no native node
        // at all (never attached) does not invoke callback.
        if (!this._attached && !rec?.handle) return;
        // Matches React Native v0.89.1 DOM.cpp / NativeDOM.cpp: a node whose surface is gone or
        // that is no longer in the current tree invokes callback(0, 0, 0, 0).
        if (!rec || rec.destroyed || !rec.handle || (rec !== signalSession.rootRec && rec.parent === null)) {
          callback(0, 0, 0, 0);
          return;
        }
        if (typeof signalSession.measureInWindow === 'function') r = signalSession.measureInWindow(this._id);
        else if (typeof bn?.measureInWindow === 'function') r = bn.measureInWindow(rec.handle);
        else if (typeof signalSession.getRect === 'function') r = signalSession.getRect(this._id);
        else if (typeof bn?.rect === 'function') r = bn.rect(rec.handle);
      } else {
        if (typeof this._id !== 'number') return;
        if (typeof signalSession.measureInWindow === 'function') r = signalSession.measureInWindow(this._id);
        else if (typeof signalSession.getRect === 'function') r = signalSession.getRect(this._id);
      }
      if (!r) {
        callback(0, 0, 0, 0);
        return;
      }
      callback(Number(r.x) || 0, Number(r.y) || 0, Number(r.width) || 0, Number(r.height) || 0);
    }
  }
  const signalViewRefs = new WeakMap();
  return {
    detach(el) {
      const ref = signalViewRefs.get(el);
      if (ref) ref._id = ref._rec = ref._handle = ref._translate = null;
    },
    ref(el) {
      if (el == null) return null;
      let handle = signalViewRefs.get(el);
      if (handle === undefined) {
        handle = new SignalViewRef(el, el.id ?? el);
        signalViewRefs.set(el, handle);
      }
      return handle;
    },
  };
}
