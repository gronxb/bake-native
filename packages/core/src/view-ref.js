// `View` refs (docs/design/view-ref.md): `ref.current.setTransform(transform().translate(x, y))`
// and `ref.current.setOpacity(0.5)` set a view's transform and opacity from a frame loop, as
// `element.style.transform = ...` does on the web. The React and Octane `View` hand out the same
// ref, one per host element (`viewRefCallback`).
//
// Web writes the inline style. Native delegates to the host's Signal session.

import { transform } from './transform.js';

/** The functions of `transform()` value `t` (kind, x, y, ...). */
export function transformFunctions(t) {
  const f = t?.$$bakeTransform;
  if (!Array.isArray(f))
    throw new TypeError('View ref: setTransform takes a transform() value, for example transform().translate(x, y)');
  for (let i = 1; i < f.length; i += 3) {
    if (!Number.isFinite(f[i]) || !Number.isFinite(f[i + 1]))
      throw new RangeError('View ref: setTransform takes finite numbers (' + t + ')');
  }
  return f;
}

/** Opacity `o`, a number from 0 to 1. */
export function unitOpacity(o) {
  if (typeof o !== 'number' || !(o >= 0 && o <= 1))
    throw new RangeError('View ref: setOpacity takes a number from 0 to 1 (' + o + ')');
  return o;
}

class WebView {
  constructor(el) {
    this.$$bakeView = el;
  }
  setTransform(t, y) {
    if (typeof t === 'number' && y !== undefined) t = transform().translate(t, y);
    transformFunctions(t);
    this.$$bakeView.style.transform = String(t);
  }
  setOpacity(o) {
    this.$$bakeView.style.opacity = String(unitOpacity(o));
  }
  measureInWindow(callback) {
    if (typeof callback !== 'function') return;
    const el = this.$$bakeView;
    // Matches React Native v0.89.1 ReactNativeElement.js: if the ref has no underlying DOM/native
    // node at all (never attached), do not invoke callback.
    if (!el || typeof el.getBoundingClientRect !== 'function') return;
    // Matches React Native v0.89.1 DOM.cpp / NativeDOM.cpp: a previously mounted node that is no
    // longer connected to the current tree invokes callback(0, 0, 0, 0).
    if ('isConnected' in el && !el.isConnected) {
      callback(0, 0, 0, 0);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (!rect) {
      callback(0, 0, 0, 0);
      return;
    }
    callback(rect.x ?? rect.left ?? 0, rect.y ?? rect.top ?? 0, rect.width ?? 0, rect.height ?? 0);
  }
}

/** Fallback native ViewRef table when no Signal session is installed. */
export function createFallbackViewRefs() {
  return {
    ref(el) {
      return el == null
        ? null
        : {
            $$bakeView: el,
            setTransform(t, y) {
              if (typeof t === 'number' && y !== undefined) t = transform().translate(t, y);
              transformFunctions(t);
              return false;
            },
            setOpacity(o) {
              unitOpacity(o);
              return false;
            },
            measureInWindow(callback) {
              if (typeof callback !== 'function') return;
              if (typeof el.id !== 'number') return;
              if (typeof globalThis.__bakeElement === 'function') {
                const g = globalThis.__bakeElement(0, el.id);
                if (g) {
                  callback(Number(g[0]) || 0, Number(g[1]) || 0, Number(g[2]) || 0, Number(g[3]) || 0);
                  return;
                }
              }
              callback(0, 0, 0, 0);
            },
          };
    },
  };
}

// A native bundle without the writer: `bake build` found no `.setTransform`, `.setOpacity`, or
// `.measureInWindow` in it.
function excluded() {
  throw new Error(
    'View ref: this bundle was built without View refs, because bake build found no .setTransform(, .setOpacity(, or .measureInWindow( call in it. Call the method by its name on the ref (ref.current.setTransform(...)).',
  );
}
const EXCLUDED = { setTransform: excluded, setOpacity: excluded, measureInWindow: excluded };

const webRefs = new WeakMap();

/** The `ViewRef` of host element `el`: a DOM element, or a native element handle. */
export function viewRef(el) {
  if (el == null) return null;
  if (typeof __BAKE_TARGET__ === 'undefined' ? typeof el.id !== 'number' : __BAKE_TARGET__ === 'web') {
    let ref = webRefs.get(el);
    if (ref === undefined) webRefs.set(el, (ref = new WebView(el)));
    return ref;
  }
  const writer = globalThis.__bakeViewRefs;
  return writer === undefined ? EXCLUDED : writer.ref(el);
}

const hostRefs = new WeakMap();

/** The host `ref` of a `View` whose `ref` prop is `ref`: gives it the element's `ViewRef`. One
 *  host ref per `ref`, so the renderer keeps it attached across renders. `ref` is a ref object, a
 *  callback (which may return its cleanup), or in Octane an array of those. */
export function viewRefCallback(ref) {
  let host = hostRefs.get(ref);
  if (host === undefined) hostRefs.set(ref, (host = (el) => attach(ref, viewRef(el))));
  return host;
}

function attach(ref, view) {
  if (typeof ref === 'function') {
    const cleanup = ref(view);
    return typeof cleanup === 'function'
      ? cleanup
      : () => {
          ref(null);
        };
  }
  if (Array.isArray(ref)) {
    const cleanups = ref.map((r) => (r == null ? undefined : attach(r, view)));
    return () => {
      for (const cleanup of cleanups) cleanup?.();
    };
  }
  ref.current = view;
  return () => {
    ref.current = null;
  };
}

/** A written `View`'s style: a stacking context on every target, so what its ref writes moves
 *  and fades the whole subtree, descendants with a z-index included. */
export function writtenStyle(style) {
  return typeof style === 'string' ? 'isolation:isolate;' + style : { isolation: 'isolate', ...style };
}
