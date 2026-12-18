// <video> element handles of native targets (bake_document::media): the core renders a <video> with
// the platform player; its ref and event.target are element handles whose prototype adds the
// media element's members on top of the element APIs' (element-api.js, when the bundle has them):
// currentTime, duration, paused, ended, videoWidth, videoHeight, error, play(), pause().
// State comes with every media event (the core puts it on `target`); play() / pause() /
// currentTime = t call the player (`__bn.invokeViewCommand` / `__bnViews.Video`, installed by hosts
// that link it: bake build links it when the bundle renders <video>).
//
// host-runtime.js installs this only in bundles that render <video> (`bake build`: __BAKE_MEDIA__):
// the rest pay nothing for it.

const FIELDS = ['currentTime', 'duration', 'paused', 'ended', 'videoWidth', 'videoHeight', 'error'];
/** The DOM types of the player's events. */
const EVENTS = new Set(['loadedmetadata', 'play', 'pause', 'ended', 'timeupdate', 'error']);

function mediaError(message, code) {
  const e = new Error(message);
  e.name = code === 'E_UNAVAILABLE' ? 'NotSupportedError' : 'AbortError';
  e.code = code;
  return e;
}

function player(id, command, args) {
  const fn = globalThis.__bnViews?.Video?.[command];
  if (typeof fn === 'function') {
    try {
      return Promise.resolve(fn(id, ...args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  if (typeof globalThis.__bn?.invokeViewCommand === 'function') {
    try {
      return Promise.resolve(globalThis.__bn.invokeViewCommand(id, 'Video', command, args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  return Promise.reject(
    mediaError(
      '<video>.' +
        command +
        ': this host has no video player (rebuild the app: bake build links it when a bundle renders <video>)',
      'E_UNAVAILABLE',
    ),
  );
}

/** Installs the <video> handle prototype over `base` (the element handles' prototype, or null).
 *  `adopt(id, proto)` turns a handle made before its node was known as a <video> (a ref is set
 *  in the commit, before its batch is applied) into one. `resolveViewId(id)` maps the renderer id
 *  to the native view key (Signal Engine `bn.key(handle)`, falling back to `id`). Returns
 *  { proto, isVideo(id), track(commands), event(payloadOrId, elementOrType, detail, element) }. */
export function installMediaElement(base, adopt, resolveViewId) {
  const viewKey = typeof resolveViewId === 'function' ? resolveViewId : (id) => id;
  // Host ids of <video> elements (from the batches) and their media state (from the events).
  const videos = new Set();
  const states = new Map();
  const add = (id) => {
    if (videos.has(id)) return;
    videos.add(id);
    adopt(id, proto);
  };
  const state = (id) => {
    let s = states.get(id);
    if (!s)
      states.set(
        id,
        (s = { currentTime: 0, duration: NaN, paused: true, ended: false, videoWidth: 0, videoHeight: 0, error: null }),
      );
    return s;
  };
  const proto = Object.create(base ?? Object.prototype);
  for (const k of FIELDS) {
    if (k === 'currentTime') continue;
    Object.defineProperty(proto, k, {
      get() {
        return state(this.id)[k];
      },
      enumerable: true,
    });
  }
  Object.defineProperty(proto, 'currentTime', {
    enumerable: true,
    get() {
      return state(this.id).currentTime;
    },
    set(t) {
      const s = Number(t);
      if (!Number.isFinite(s)) throw new TypeError('currentTime must be a finite number');
      const st = state(this.id);
      st.currentTime = Math.max(0, s);
      player(viewKey(this.id), 'seek', [st.currentTime]).catch(() => {});
    },
  });
  proto.play = function play() {
    return player(viewKey(this.id), 'play', []);
  };
  // HTMLMediaElement.pause() returns nothing.
  proto.pause = function pause() {
    player(viewKey(this.id), 'pause', []).catch(() => {});
  };

  /** <video> host ids from a batch: create / recreate and template mounts (host ids are
   *  contiguous: first + run * nodes + index); destroyed ones go with their state. */
  function track(commands) {
    for (const c of commands) {
      switch (c.op) {
        case 'create':
        case 'recreate':
          if (c.type === 'video' || c.type === 'bake-view-video') add(c.id);
          else if (c.op === 'recreate' && videos.delete(c.id)) states.delete(c.id);
          break;
        case 'destroy':
          if (videos.delete(c.id)) states.delete(c.id);
          break;
        case 'mount-template':
          c.shape.forEach((s, i) => {
            if (s.type === 'video' || s.type === 'bake-view-video') add(c.nodes[i].id);
          });
          break;
        case 'mount-template-run':
        case 'mount-template-range': {
          const nodes = c.program.nodes;
          const count = c.op === 'mount-template-run' ? c.count : 1;
          nodes.forEach((n, i) => {
            if (n.type !== 'video' && n.type !== 'bake-view-video') return;
            for (let k = 0; k < count; k++) add(c.firstId + k * nodes.length + i);
          });
          break;
        }
      }
    }
  }

  /** A media event's payload: supports both legacy `(payload, element)` and Signal Engine
   *  `(id, type, detail, element)` calls. */
  function event(payloadOrId, elementOrType, detail, elementFn) {
    if (typeof payloadOrId === 'number') {
      const id = payloadOrId;
      const type = String(elementOrType || '').toLowerCase();
      if (!EVENTS.has(type)) return null;
      add(id);
      const s = state(id);
      const src =
        detail && typeof detail === 'object'
          ? detail.target && typeof detail.target === 'object'
            ? detail.target
            : detail
          : null;
      if (src) {
        for (const k of FIELDS) {
          if (k in src) s[k] = src[k] ?? (k === 'duration' ? NaN : k === 'error' ? null : s[k]);
        }
      }
      if (type === 'play' && !(src && 'paused' in src)) {
        s.paused = false;
        s.ended = false;
      } else if (type === 'pause' && !(src && 'paused' in src)) {
        s.paused = true;
      } else if (type === 'ended') {
        if (!(src && 'ended' in src)) s.ended = true;
        if (!(src && 'paused' in src)) s.paused = true;
      }
      return typeof elementFn === 'function' ? elementFn(id) : s;
    }
    const payload = payloadOrId;
    const element = elementOrType;
    const t = payload?.target;
    if (
      !EVENTS.has(payload?.type) ||
      t == null ||
      typeof t !== 'object' ||
      typeof t.id !== 'number' ||
      !('paused' in t)
    )
      return payload;
    add(t.id);
    const el = element(t.id);
    const s = state(t.id);
    for (const k of FIELDS) if (k in t) s[k] = t[k] ?? (k === 'duration' ? NaN : k === 'error' ? null : s[k]);
    return Object.assign({}, payload, { target: el, currentTarget: el, nativeEvent: null });
  }

  return { proto, isVideo: (id) => videos.has(id), track, event };
}
