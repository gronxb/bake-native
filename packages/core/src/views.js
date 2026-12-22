// Native views (docs/design/native-views.md): the runtime half of the components
// `bake native view gen` writes. A view's ref methods (its spec's commands) go through
// `viewCommand`:
//
//   web     the element's own method (the custom element implements the command)
//   native  the JSI host bridge (`__bn.invokeViewCommand(node, view, command, args)` or
//           `__bnViews.<View>.<command>(node, ...args)`): the host hops to main once, runs the
//           command on the node's view (queued until the view is attached), and settles the Promise
//
// Errors carry `code`: E_DETACHED (the view is gone), E_UNAVAILABLE (this host does not
// implement the view: a fail-closed build should have refused the bundle), plus whatever the
// implementation rejects with.

function error(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Deterministic `CustomView` type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
 * mapped into `[1000, 60999]`). Matches `BakeNativeCustomViewRegistry.typeId(for:)` in Swift,
 * `BakeNativeCustomViewRegistry.typeIdFor(name)` in Kotlin, and `custom_view_type_id(name)` in Rust.
 */
export function customViewTypeId(name) {
  const str = String(name ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      h = Math.imul(h ^ cp, 0x01000193) >>> 0;
    } else if (cp < 0x800) {
      h = Math.imul(h ^ (0xc0 | (cp >> 6)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    } else if (cp < 0x10000) {
      h = Math.imul(h ^ (0xe0 | (cp >> 12)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 6) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    } else {
      h = Math.imul(h ^ (0xf0 | (cp >> 18)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 12) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | ((cp >> 6) & 0x3f)), 0x01000193) >>> 0;
      h = Math.imul(h ^ (0x80 | (cp & 0x3f)), 0x01000193) >>> 0;
    }
  }
  return 1000 + (h % 60000);
}

/** Views BakeNative brings itself. A host may lack one: the desktop hosts have none. */
export const BUILTIN_VIEWS = ['CameraView', 'WebView'];

const definedNames = new Map();
/** Types the host has, and types it lacked when they were first used in release. */
const foundTypes = new Set();
const reportedTypes = new Set();

/**
 * Fails when this host has no view for `typeId`: an error in a checked build, one log entry per view
 * in release. Runs when a node is created. The host is asked at the first node of each view, so an
 * app may register a view until then, and never again once it has the view. A host that does not
 * answer (the build's first render, a test host) is not checked.
 */
export function requireRegisteredView(typeId) {
  if (foundTypes.has(typeId) || reportedTypes.has(typeId)) return;
  const answer = askHost(typeId);
  if (answer === true) foundTypes.add(typeId);
  if (answer !== false) return;
  const builtin = BUILTIN_VIEWS.find((name) => customViewTypeId(name) === typeId);
  const name = definedNames.get(typeId) ?? builtin;
  const view = name === undefined ? `with type number ${typeId}` : `"${name}"`;
  const text =
    `The native view ${view} is not registered on this host. Register it under the same name before ` +
    'it is first shown. In a starter app, rebuild the app.' +
    (builtin ? ` BakeNative brings no ${builtin} of its own on this host.` : '');
  if (typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__) throw new Error('BakeNative fail-closed: ' + text);
  reportedTypes.add(typeId);
  console.error('[BakeNative] ' + text);
}

/** Compile a renderer's named props and event callbacks once per view definition. */
export function customViewBindings(spec) {
  if (spec.name) definedNames.set(Number.isFinite(spec.typeId) ? spec.typeId : customViewTypeId(spec.name), spec.name);
  const events = new Map(spec.events?.map((name) => [name, 'on' + name[0].toUpperCase() + name.slice(1)]));
  return (props) => {
    const customPayload =
      typeof spec.serializePayload === 'function'
        ? spec.serializePayload(props)
        : spec.props
          ? Object.fromEntries(spec.props.map((key) => [key, props[key]]))
          : props.customPayload;
    if (!events.size && typeof spec.onEvent !== 'function')
      return { customPayload, onCustomEvent: props.onCustomEvent };
    return {
      customPayload,
      onCustomEvent(ev) {
        const type = String(ev?.type ?? '');
        const detail = ev?.detail !== undefined ? ev.detail : (ev?.nativeEvent ?? null);
        if (typeof spec.onEvent === 'function')
          return spec.onEvent({ type, detail, nativeEvent: ev?.nativeEvent ?? detail }, props);
        const key = events.get(type);
        if (key) props[key]?.(detail);
      },
    };
  };
}

/**
 * Runs command `command` of view `view` on the element / node handle `el` (the component's ref)
 * with `args`. Always a Promise.
 */
export function viewCommand(el, view, command, args) {
  if (el == null)
    return Promise.reject(error(`${view}.${command}: the view is not mounted (or was removed)`, 'E_DETACHED'));
  if (import.meta.env?.BAKE_TARGET === 'web' || typeof el.id !== 'number') {
    const fn = el[command];
    if (typeof fn !== 'function')
      return Promise.reject(
        error(
          `${view}.${command}: <${el.localName ?? 'element'}> has no such method (is its web implementation registered?)`,
          'E_UNAVAILABLE',
        ),
      );
    try {
      return Promise.resolve(fn.apply(el, args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  const fn = globalThis.__bnViews?.[view]?.[command];
  if (typeof fn === 'function') {
    try {
      return Promise.resolve(fn(el.id, ...args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  if (typeof globalThis.__bn?.invokeViewCommand === 'function') {
    try {
      return Promise.resolve(globalThis.__bn.invokeViewCommand(el.id, view, command, args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  return Promise.reject(
    error(
      `${view}.${command}: this host does not implement the ${view} view (its build registration links only the views the bundle uses: rebuild the app)`,
      'E_UNAVAILABLE',
    ),
  );
}

function askHost(typeId) {
  try {
    return globalThis.__bn?.invokeModule?.('BakeViews', 'isRegistered', [typeId]);
  } catch {
    return undefined;
  }
}
