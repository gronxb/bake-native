import { Fragment, use, version as reactVersion } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';
import createReconciler from 'react-reconciler';
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js';
import { flushPreparedCaughtErrors } from './prepared-errors.js';

const emptyContext = {};
const noError = Symbol();
// A portal's container (dom.js): each session reads it as its own root.
const portalRoot = {};
const liveSessions = new Set();

/** A portal into the root of the tree that renders it, after the screen. */
export function rootPortal(children, key = null) {
  return {
    $$typeof: Symbol.for('react.portal'),
    key: key == null ? null : String(key),
    children,
    containerInfo: portalRoot,
    implementation: null,
  };
}

/** react-dom's flushSync: `fn`, then every update it scheduled, before this returns. */
export function flushSync(fn) {
  const [first, ...others] = liveSessions;
  if (!first) return fn?.();
  try {
    return first.flushSync(fn);
  } finally {
    for (const session of others) session.flushSync();
  }
}
// A list slot (`List` marks each with its number) shows one row at a time: the row React mounts
// there may take over the native views of the row it replaces in the same commit.
const reusesChild = (attrs) => attrs['data-bake-slot'] !== undefined && attrs['data-bake-recycle'] !== 'off';
// Elements whose native view holds nothing of its own besides what the props say. Form controls,
// <details>, <dialog>, images, media and native views keep state on the host (a typed value, an
// open state, a decoded image, a player): their views are never handed to another element.
const plain = new Set(
  `#text a abbr address article aside b blockquote button cite code dd dfn div dl dt em fieldset
  figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i kbd label legend li main mark menu nav ol p pre samp search
  section small span strong table caption thead tbody tfoot tr td th time u ul var br svg g path rect circle ellipse line polyline polygon defs symbol use linearGradient
  radialGradient stop clipPath mask text tspan title desc bake-container bake-text`.split(/\s+/),
);
const popover = (attrs) =>
  attrs.popover !== undefined || attrs.popovertarget !== undefined || attrs.popoverTarget !== undefined;
const svgAttributes = Object.assign(Object.create(null), {
  strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset',
  strokeOpacity: 'stroke-opacity',
  fillOpacity: 'fill-opacity',
  fillRule: 'fill-rule',
  clipRule: 'clip-rule',
  clipPath: 'clip-path',
});

// `on` and an uppercase letter: an event handler prop.
function isEventProp(key) {
  if (key.charCodeAt(0) !== 111 || key.charCodeAt(1) !== 110) return false;
  const third = key.charCodeAt(2);
  return third >= 65 && third <= 90;
}

// React DOM's onChange of a <textarea> and of an <input> of these types listens to `input`: it
// runs on every edit, not when the value is committed (Return, blur). A checkbox, radio, select
// or file input keeps `change`. (react-dom ChangeEventPlugin: isTextInputElement.)
const INPUT_CHANGE_TYPES = new Set([
  '',
  'text',
  'search',
  'password',
  'email',
  'tel',
  'url',
  'number',
  'range',
  'date',
  'datetime',
  'datetime-local',
  'month',
  'week',
  'time',
  'color',
]);
function changeIsInput(type, props) {
  if (type === 'textarea' || type === 'bake-textinput') return true;
  return type === 'input' && INPUT_CHANGE_TYPES.has(typeof props.type === 'string' ? props.type.toLowerCase() : '');
}

let readEvents;
let readOnlyStyle = false;

function readProps(props, driver, type) {
  const attrs = {};
  let events;
  let propCount = 0;
  let hasStyle = false;
  for (const key in props) {
    if (key === 'children') continue;
    propCount++;
    if (key === 'style') hasStyle = true;
    const value = props[key];
    if (key === 'ref' || value === undefined) continue;
    if (isEventProp(key)) {
      if (value === null) continue;
      if (key === 'onChange' && typeof value === 'function' && changeIsInput(type, props)) continue;
      const event = driver.events.classify(key);
      if (!event || typeof value !== 'function') throw new TypeError(`Expected a supported event handler for ${key}`);
      if (events?.has(event.type)) throw new Error(`Multiple React handlers for native event '${event.type}'`);
      (events ??= new Map()).set(event.type, { callback: value, priority: event.priority });
    } else {
      if (typeof value === 'function')
        throw new TypeError(
          `Cannot send a function as native prop '${key}'. Pass a serializable value or use a supported event handler.`,
        );
      // As react-dom writes them: a boolean on an aria- or data- attribute is its text, so
      // `[aria-expanded="true"]` selects it and `false` is a value, not a missing attribute.
      attrs[svgAttributes[key] ?? key] =
        typeof value === 'boolean' && key.charCodeAt(4) === 45 && (key.startsWith('aria-') || key.startsWith('data-'))
          ? String(value)
          : value;
    }
  }
  // onChange of a text field, textarea or range: on `input`, after an onInput of the same element
  // (React DOM runs onInput, then onChange, for one input event).
  const onChange = props.onChange;
  if (typeof onChange === 'function' && changeIsInput(type, props)) {
    const event = driver.events.classify('onInput');
    const own = events?.get(event.type);
    const callback = own
      ? function (e) {
          own.callback.call(this, e);
          return onChange.call(this, e);
        }
      : onChange;
    (events ??= new Map()).set(event.type, { callback, priority: event.priority });
  }
  readEvents = events;
  readOnlyStyle = !events && propCount === 1 && hasStyle;
  return attrs;
}

// The text of an element whose children are one string or number ('' for an empty string, which
// has no text node), else undefined.
function textChild(props) {
  const children = props.children;
  if (typeof children === 'string') return children;
  if (typeof children === 'number' || typeof children === 'bigint') return '' + children;
  return undefined;
}

const PROPS_SAME = 0;
const PROPS_ONLY_STYLE = 1;
const PROPS_OTHER = 2;

// Compare previous and next React props (`children` aside) in one pass:
// PROPS_SAME if identical, PROPS_ONLY_STYLE if only `style` differs (and both have `style`), else PROPS_OTHER.
function diffProps(a, b, onlyStylePrev) {
  if (a === b) return PROPS_SAME;
  let n = 0;
  let styleChanged = false;
  for (const key in b) {
    if (key === 'children') continue;
    n++;
    if (a[key] === b[key]) continue;
    if (key === 'style') {
      styleChanged = true;
      continue;
    }
    return PROPS_OTHER;
  }
  if (onlyStylePrev) {
    if (n !== 1) return PROPS_OTHER;
    return styleChanged ? PROPS_ONLY_STYLE : PROPS_SAME;
  }
  for (const key in a) if (key !== 'children') n--;
  if (n !== 0) return PROPS_OTHER;
  return styleChanged ? PROPS_ONLY_STYLE : PROPS_SAME;
}

function sameAttributes(a, b) {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (a[key] !== b[key] && !(key === 'style' && a.style && b.style && sameAttributes(a.style, b.style))) return false;
  }
  return true;
}

// What an update changes in a node's host props, found in one pass over them.
const SAME = 0; // nothing: no command
const CHANGED = 1;
const TRANSFORM = 2; // only `style.transform`, between two style objects with the same keys

// `a`: the host props a node has, `b`: its next ones (readProps: no undefined values).
function compareAttributes(a, b) {
  let n = 0;
  let style = false;
  for (const key in b) {
    n++;
    if (a[key] === b[key]) continue;
    if (key !== 'style') return CHANGED;
    style = true;
  }
  for (const key in a) n--;
  if (n !== 0) return CHANGED;
  return style ? compareStyles(a.style, b.style) : SAME;
}

function compareStyles(a, b) {
  if (!a || !b) return CHANGED;
  // CSS text, a list: compared as before.
  if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b))
    return sameAttributes(a, b) ? SAME : CHANGED;
  let n = 0;
  let transform = false;
  for (const key in b) {
    n++;
    const value = b[key];
    // A key set to undefined declares nothing: equal only when both objects say the same.
    if (value === undefined) return sameAttributes(a, b) && sameAttributes(b, a) ? SAME : CHANGED;
    if (value === a[key]) continue;
    if (key !== 'transform') return CHANGED;
    transform = true;
  }
  for (const key in a) n--;
  if (n !== 0) return CHANGED;
  if (!transform) return SAME;
  return 'transform' in a ? TRANSFORM : CHANGED;
}

function createSession(driver, options) {
  const container = { id: null, children: [] };
  const signal = driver.signal ?? null;
  const bn = signal?.bn ?? null;
  let nextId = 1;
  let nextListener = 1;
  let version = 0;
  let commands = [];
  let directDirty = false;
  let siblingMoves;
  let waiting;
  let priority = NoEventPriority;
  let insideInput = false;
  let rendering = false;
  let failure = noError;
  let capturedTree;
  const listeners = new Map();

  function updateEvents(node, next) {
    const previous = node.events;
    if (next)
      for (const [type, event] of next) {
        const old = previous?.get(type);
        event.id = old?.id ?? nextListener++;
        if (!old) {
          const listener = { id: event.id, priority: event.priority };
          emit({ op: 'event', id: node.id, type, listener });
        }
        listeners.set(event.id, event.callback);
      }
    if (previous)
      for (const [type, listener] of previous) {
        if (next?.has(type)) continue;
        listeners.delete(listener.id);
        emit({ op: 'event', id: node.id, type, listener: null });
      }
    node.events = next;
  }

  function mountSubtree(node, parentId, beforeId) {
    node.id = nextId++;
    commands.push({ op: 'create', id: node.id, type: node.type, props: node.attrs });
    if (node.initialEvents) {
      updateEvents(node, node.initialEvents);
      node.initialEvents = null;
    }
    commands.push({ op: 'insert', parent: parentId, id: node.id, before: beforeId });
    for (const child of node.children) mountSubtree(child, node.id, null);
  }

  function detach(parent, node) {
    const siblings = parent.children;
    if (siblings[0] === node) siblings.shift();
    else if (siblings[siblings.length - 1] === node) siblings.pop();
    else siblings.splice(siblings.indexOf(node), 1);
    node.parent = null;
  }

  function finishSiblingMoves() {
    if (!siblingMoves) return;
    const { parent, from, to, count, before } = siblingMoves;
    siblingMoves = null;
    const children = parent.children;
    // Moving adjacent siblings to one anchor swaps two blocks, A B -> B A.
    // Send the shorter block. Each move preserves the native node and its descendants.
    const split = from + count;
    if (split === to) return;
    const moveAcross = to - split < count;
    const anchor = moveAcross ? children[from].id : (before?.id ?? null);
    const moved = moveAcross ? children.slice(split, to) : children.slice(from, split);
    const destination = moveAcross ? from : to - count;
    if (moveAcross) children.copyWithin(from + moved.length, from, split);
    else children.copyWithin(from, split, to);
    for (let i = 0; i < moved.length; i++) {
      children[destination + i] = moved[i];
      commands.push({ op: 'move', parent: parent.id, id: moved[i].id, before: anchor });
    }
  }

  function emit(command) {
    finishSiblingMoves();
    commands.push(command);
  }

  function place(parent, node, before = null) {
    if (node === before) return;
    const run = siblingMoves;
    if (
      run &&
      run.parent === parent &&
      run.before === before &&
      run.from + run.count < run.to &&
      parent.children[run.from + run.count] === node
    ) {
      run.count++;
      return;
    }
    finishSiblingMoves();
    if (node.parent === parent) {
      const from = parent.children.indexOf(node);
      const to = before ? parent.children.indexOf(before) : parent.children.length;
      if (from < to) {
        siblingMoves = { parent, before, from, to, count: 1 };
        return;
      }
      parent.children.splice(from, 1);
      parent.children.splice(to, 0, node);
    } else {
      if (node.parent) detach(node.parent, node);
      node.parent = parent;
      if (before) parent.children.splice(parent.children.indexOf(before), 0, node);
      else parent.children.push(node);
    }
    const beforeId = before?.id ?? null;
    if (node.id) commands.push({ op: 'move', parent: parent.id, id: node.id, before: beforeId });
    else if (parent.removed && parent.children.length === 1) {
      const old = parent.removed;
      parent.removed = null;
      reuse(old, node, parent.id);
    } else mountSubtree(node, parent.id, beforeId);
  }

  function destroy(node) {
    for (const child of node.children) destroy(child);
    if (node.removed) {
      destroy(node.removed);
      node.removed = null;
    }
    if (node.events) for (const listener of node.events.values()) listeners.delete(listener.id);
    commands.push({ op: 'destroy', id: node.id });
  }

  function release(parentId, node) {
    commands.push({ op: 'remove', parent: parentId, id: node.id });
    destroy(node);
  }

  function remove(parent, node) {
    finishSiblingMoves();
    detach(parent, node);
    // The only child of an element that reuses views waits for the child React places next.
    if (parent.reuse && parent.children.length === 0 && !parent.removed) {
      parent.removed = node;
      (waiting ??= []).push(parent);
    } else release(parent.id, node);
  }

  // Views a node may hand over: plain elements React showed and nothing else holds. A node with
  // an element handle (a ref, an event target) may have listeners, pointer capture or direct
  // writes on it, which go away only when the node does. A driver that cannot say whether a
  // node has a handle hands over nothing. A popover and its invoker are the core's to track
  // (the shown state, the element that showed it) without a handle.
  const held = driver.hasPublicInstance ? (id) => driver.hasPublicInstance(id) : () => true;
  const reusable = (old, node) =>
    old.type === node.type &&
    plain.has(old.type) &&
    !old.hidden &&
    !old.exposed &&
    !popover(old.attrs) &&
    !held(old.id);

  // `node` (new, not sent yet) takes over the native views of `old`, which React removed in this
  // commit: the same ids, updated where the props differ. Children pair by position. A node that
  // cannot hand over its view is replaced with its subtree. React never learns about it: the old
  // components unmounted and the new ones mounted, so listeners get new ids (a delivery still
  // on its way to the old element finds nothing).
  function reuse(old, node, parentId) {
    if (!reusable(old, node)) {
      mountSubtree(node, parentId, old.id);
      release(parentId, old);
      return;
    }
    const id = (node.id = old.id);
    if (old.removed) {
      release(id, old.removed);
      old.removed = null;
    }
    const events = node.initialEvents;
    node.initialEvents = null;
    if (old.events)
      for (const [type, listener] of old.events) {
        listeners.delete(listener.id);
        if (!events?.has(type)) commands.push({ op: 'event', id, type, listener: null });
      }
    if (events)
      for (const [type, event] of events) {
        event.id = nextListener++;
        listeners.set(event.id, event.callback);
        commands.push({ op: 'event', id, type, listener: { id: event.id, priority: event.priority } });
      }
    node.events = events;
    if (!sameAttributes(old.attrs, node.attrs)) {
      driver.updates.classify(node.type, old.attrs, node.attrs);
      commands.push({ op: 'update', id, props: node.attrs });
    }
    const before = old.children;
    const after = node.children;
    const shared = Math.min(before.length, after.length);
    for (let i = 0; i < shared; i++) reuse(before[i], after[i], id);
    for (let i = shared; i < after.length; i++) mountSubtree(after[i], id, null);
    for (let i = shared; i < before.length; i++) release(id, before[i]);
  }

  // Removed children nothing took over.
  function releaseWaiting() {
    if (!waiting) return;
    for (const parent of waiting) {
      // Taken over, or destroyed with its parent.
      if (!parent.removed) continue;
      release(parent.id, parent.removed);
      parent.removed = null;
    }
    waiting = null;
  }

  // An element whose only child is a string or a number (shouldSetTextContent, as React DOM) has no
  // fiber for it. Its native tree is the one a text fiber made: one '#text' child, with the same
  // ids and commands.
  function setText(node, value) {
    const text = node.text;
    if (text && text.attrs.value === value) return;
    if (text && value) {
      if (signal && commands.length === 0 && !siblingMoves) {
        let p = node._sig;
        if (!p || p.destroyed) p = node._sig = signal.nodes.get(node.id);
        if (
          p &&
          !p.destroyed &&
          p.handle &&
          p.wasCollapsedText &&
          p.children.length === 1 &&
          p.children[0].id === text.id
        ) {
          text.attrs.value = value;
          p.children[0].textValue = value;
          bn.text(p.handle, value);
          directDirty = true;
          return;
        }
      }
      text.attrs = { value };
      emit({ op: 'update', id: text.id, props: text.attrs });
    } else if (text) dropText(node);
    else if (value) {
      finishSiblingMoves();
      node.text = { type: '#text', attrs: { value }, children: [], parent: node };
      node.children.push(node.text);
      mountSubtree(node.text, node.id, null);
    }
  }

  function dropText(node) {
    const text = node.text;
    if (!text) return;
    finishSiblingMoves();
    node.text = null;
    detach(node, text);
    release(node.id, text);
  }

  function takeBatch() {
    const batch = { renderer: driver.id, version: ++version, commands };
    commands = [];
    return batch;
  }

  const inRoot =
    (fn) =>
    (parent, ...rest) =>
      fn(parent === portalRoot ? container : parent, ...rest);
  const hide = (node) => {
    node.hidden = true;
    emit({ op: 'visibility', id: node.id, state: 'hidden' });
  };
  const show = (node) => {
    node.hidden = false;
    emit({ op: 'visibility', id: node.id, state: 'visible' });
  };
  const renderer = createReconciler({
    isPrimaryRenderer: true,
    supportsMutation: true,
    supportsMicrotasks: true,
    getRootHostContext: () => emptyContext,
    getChildHostContext: (parent) => parent,
    getPublicInstance(node) {
      node.exposed = true;
      return driver.getPublicInstance(container, node.id);
    },
    shouldSetTextContent: (_type, props) => textChild(props) !== undefined,
    createInstance(type, props) {
      const attrs = readProps(props, driver, type);
      const node = {
        type,
        attrs,
        initialEvents: readEvents,
        children: [],
        reuse: reusesChild(attrs),
        text: null,
        _sig: undefined,
        onlyStyle: readOnlyStyle,
      };
      const value = textChild(props);
      if (value) node.children.push((node.text = { type: '#text', attrs: { value }, children: [], parent: node }));
      return node;
    },
    resetTextContent: dropText,
    createTextInstance: (value) => ({ type: '#text', attrs: { value }, children: [] }),
    appendInitialChild(parent, child) {
      child.parent = parent;
      parent.children.push(child);
    },
    finalizeInitialChildren(node, _type, props) {
      if (props === capturedTree?.props) capturedTree.children = node.children;
      return false;
    },
    appendChild: place,
    appendChildToContainer: inRoot(place),
    insertBefore: place,
    insertInContainerBefore: inRoot(place),
    removeChild: remove,
    removeChildFromContainer: inRoot(remove),
    preparePortalMount() {},
    hideInstance: hide,
    unhideInstance: show,
    hideTextInstance: hide,
    unhideTextInstance: show,
    clearContainer() {
      finishSiblingMoves();
      while (container.children.length) remove(container, container.children[container.children.length - 1]);
    },
    prepareForCommit: () => null,
    resetAfterCommit() {
      finishSiblingMoves();
      releaseWaiting();
      if (commands.length) {
        directDirty = false;
        driver.prepareBatch(container, takeBatch()).apply();
        driver.finishReactCommit?.();
      } else if (directDirty) {
        directDirty = false;
        signal.commitDirect();
        driver.finishReactCommit?.();
      }
    },
    commitUpdate(node, type, previous, next) {
      const value = textChild(next);
      if (value !== undefined) setText(node, value);
      // As React DOM: props that are the same values as before, children aside, change nothing.
      const diff = diffProps(previous, next, node.onlyStyle);
      if (diff === PROPS_SAME) return;
      if (signal && commands.length === 0 && !siblingMoves && (diff === PROPS_ONLY_STYLE || !node.events)) {
        let rec = node._sig;
        if (!rec || rec.destroyed) rec = node._sig = signal.nodes.get(node.id);
        if (rec && signal.tryUpdateDirect(rec, type, previous, next, diff === PROPS_ONLY_STYLE, node.attrs)) {
          directDirty = true;
          return;
        }
      }
      const attrs = readProps(next, driver, type);
      const events = readEvents;
      node.onlyStyle = readOnlyStyle;
      node.reuse = reusesChild(attrs);
      if (node.events || events) updateEvents(node, events);
      const change = compareAttributes(node.attrs, attrs);
      if (change === SAME) return;
      driver.updates.classify(type, node.attrs, attrs, undefined, change === TRANSFORM);
      node.attrs = attrs;
      emit({ op: 'update', id: node.id, props: attrs });
    },
    commitTextUpdate(node, _oldText, value) {
      if (signal && commands.length === 0 && !siblingMoves) {
        let rec = node._sig;
        if (!rec || rec.destroyed) rec = node._sig = signal.nodes.get(node.id);
        const p = rec?.parent;
        if (rec && !rec.destroyed && p && p.wasCollapsedText && p.children.length === 1 && p.handle) {
          node.attrs.value = value;
          if (rec.textValue !== value) {
            rec.textValue = value;
            bn.text(p.handle, value);
          }
          directDirty = true;
          return;
        }
      }
      node.attrs = { value };
      emit({ op: 'update', id: node.id, props: node.attrs });
    },
    detachDeletedInstance() {},
    scheduleTimeout: (...args) => setTimeout(...args),
    cancelTimeout: (id) => clearTimeout(id),
    noTimeout: -1,
    scheduleMicrotask: options.scheduleMicrotask ?? ((fn) => queueMicrotask(fn)),
    setCurrentUpdatePriority: (value) => {
      priority = value;
    },
    getCurrentUpdatePriority: () => priority,
    resolveUpdatePriority: () => priority || DefaultEventPriority,
    maySuspendCommit: () => false,
    maySuspendCommitOnUpdate: () => false,
    maySuspendCommitInSyncRender: () => false,
    startSuspendingCommit: () => null,
    suspendOnActiveViewTransition() {},
    waitForCommitToBeReady: () => null,
    trackSchedulerEvent() {},
    resolveEventType: () => null,
    resolveEventTimeStamp: () => -1,
    shouldAttemptEagerTransition: () => false,
    // What React DevTools' hook is told about this renderer (bake dev only, see below).
    ...(typeof __BAKE_DEV__ !== 'undefined' &&
      __BAKE_DEV__ && { rendererPackageName: '@bake-native/react', rendererVersion: reactVersion }),
  });
  // React Fast Refresh in a `bake dev` bundle (`bake build` defines __BAKE_DEV__ as false, so
  // none of this is in its bundle): the refresh runtime installed its hook before this module ran
  // (@bake-native/core hmr-runtime.js, refresh-runtime.js). Injected, it learns this renderer's
  // scheduleRefresh and every root it commits, so an edited component re-renders in place and
  // keeps its state.
  if (typeof __BAKE_DEV__ !== 'undefined' && __BAKE_DEV__ && globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__)
    renderer.injectIntoDevTools();
  function onUncaughtError(error) {
    if (rendering || insideInput) failure = error;
    else if (!options.onUncaughtError)
      (options.scheduleMicrotask ?? queueMicrotask)(() => {
        throw error;
      });
    options.onUncaughtError?.(error);
  }
  function onCaughtError(error, errorInfo) {
    options.onCaughtError?.(error, errorInfo);
  }
  const root = renderer.createContainer(
    container,
    ConcurrentRoot,
    null,
    false,
    null,
    '',
    onUncaughtError,
    onCaughtError,
    onUncaughtError,
    null,
  );

  function checkError() {
    if (failure === noError) return;
    const error = failure;
    failure = noError;
    throw error;
  }

  function render(element) {
    rendering = true;
    try {
      renderer.updateContainerSync(element, root, null, null);
      renderer.flushSyncWork();
      checkError();
    } finally {
      rendering = false;
    }
  }

  function runInput(fn) {
    if (insideInput) return fn();
    insideInput = true;
    try {
      const result = renderer.flushSyncFromReconciler(fn);
      checkError();
      return result;
    } finally {
      insideInput = false;
    }
  }

  function prepare(App, props) {
    // JSX preserves the props object so the baker can observe reads inside the component.
    // The second sibling suspends the root after the first sibling finishes rendering.
    // React never enters the commit phase, so refs, class lifecycles and effects cannot run.
    const pending = new Promise(() => {});
    function HoldCommit() {
      return use(pending);
    }
    const screen = jsx('bake-capture-root', { children: jsx(App, props) }, 'screen');
    capturedTree = { props: screen.props };
    try {
      render(jsxs(Fragment, { children: [screen, jsx(HoldCommit, {}, 'hold')] }));
      if (options.onCaughtError) flushPreparedCaughtErrors(root.current?.alternate);
    } finally {
      // Cancel suspended work before the isolated bake session leaves scope.
      render(null);
    }
    if (!capturedTree.children?.length)
      throw new Error(
        'React produced no first frame. Render deterministic content or a synchronous pending branch before reading runtime data.',
      );
    for (const child of capturedTree.children) mountSubtree(child, null, null);
    return { status: 'prepared', batch: takeBatch() };
  }

  return {
    render,
    prepare,
    runInput,
    flushSync: (fn) => renderer.flushSyncFromReconciler(fn),
    dispatchEvent: (id, payload) => runInput(() => listeners.get(id)?.(payload)),
  };
}

export const reactRenderer = {
  reservedRootProps: ['key', 'ref'],
  createRoot(driver, options = {}) {
    let live;
    let disposed = false;
    function session() {
      if (disposed) throw new Error('Cannot render into a disposed React root.');
      if (!live) liveSessions.add((live = createSession(driver, options)));
      return live;
    }
    return {
      render: (App, props) => session().render(jsx(App, props)),
      prepare: (App, props) => createSession(driver, options).prepare(App, props),
      runInput: (fn) => (disposed ? undefined : session().runInput(fn)),
      eventScope: (_priority, fn) => (disposed ? undefined : session().runInput(fn)),
      dispatchEvent: (id, payload) => live?.dispatchEvent(id, payload),
      dispose() {
        const current = live;
        live = null;
        disposed = true;
        liveSessions.delete(current);
        current?.render(null);
      },
    };
  },
};
