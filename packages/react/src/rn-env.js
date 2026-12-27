import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { hasNative, invoke } from '@bake-native/core';

// The module has its literal name here: with a computed one, the build must count a call to every module.
function statusBar(method, ...args) {
  if (!hasNative('StatusBar') || !hasNative('StatusBar.' + method)) return;
  try {
    return invoke('StatusBar', method, ...args);
  } catch (error) {
    // Some embedded hosts discover unavailable members only when invoked.
    if (!['E_UNAVAILABLE', 'E_UNKNOWN_MODULE', 'E_UNKNOWN_FUNCTION'].includes(error.code)) throw error;
  }
}

const listeners = new Set();
let override, disconnect;
// The browser's matchMedia, or the native one over the engine's `@media`. A server has none.
const darkQuery = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)');
const schemeOf = (value) => (value === 'light' || value === 'dark' ? value : null);

function getColorScheme() {
  return override ?? (darkQuery()?.matches ? 'dark' : 'light');
}

function notify(previous) {
  const colorScheme = getColorScheme();
  if (previous !== colorScheme) for (const cb of [...listeners]) cb({ colorScheme });
}

function connect() {
  const query = darkQuery();
  const update = () => {
    if (!override) notify();
  };
  query?.addEventListener('change', update);
  return () => query?.removeEventListener('change', update);
}

export const Appearance = {
  getColorScheme,
  setColorScheme(scheme) {
    const previous = getColorScheme();
    override = schemeOf(scheme);
    notify(previous);
  },
  addChangeListener(callback) {
    if (!listeners.size) disconnect = connect();
    const listener = (payload) => callback(payload);
    listeners.add(listener);
    return {
      remove() {
        if (listeners.delete(listener) && !listeners.size) {
          disconnect();
          disconnect = undefined;
        }
      },
    };
  },
};

function subscribe(callback) {
  return Appearance.addChangeListener(callback).remove;
}

export function useColorScheme() {
  // A server rendered light. The browser takes over that page first and shows its own scheme right after.
  return useSyncExternalStore(subscribe, getColorScheme, () => override ?? 'light');
}

const stack = [];
const defaults = { barStyle: 'default', hidden: false, backgroundColor: 'transparent', translucent: false };
const methods = {
  barStyle: 'setBarStyle',
  hidden: 'setHidden',
  backgroundColor: 'setBackgroundColor',
  translucent: 'setTranslucent',
};
const applied = { ...defaults };

function applyStack() {
  for (const key of Object.keys(methods)) {
    let index = stack.length - 1;
    while (index >= 0 && stack[index][key] == null) index--;
    const entry = stack[index];
    const next = entry?.[key] ?? defaults[key];
    if (next === applied[key]) continue;
    applied[key] = next;
    const animated = !!entry?.animated;
    if (key === 'translucent') statusBar(methods[key], next);
    else statusBar(methods[key], next, key === 'hidden' ? (animated ? 'fade' : 'none') : animated);
  }
}

function pushStackEntry(props) {
  const entry = { ...props };
  stack.push(entry);
  applyStack();
  return entry;
}

function popStackEntry(entry) {
  const index = stack.indexOf(entry);
  if (index < 0) return;
  stack.splice(index, 1);
  applyStack();
}

function replaceStackEntry(entry, props) {
  const replacement = { ...props };
  const index = stack.indexOf(entry);
  if (index >= 0) {
    stack[index] = replacement;
    applyStack();
  }
  return replacement;
}

export function StatusBar(props) {
  const entry = useRef(null);
  useLayoutEffect(() => {
    entry.current = entry.current ? replaceStackEntry(entry.current, props) : pushStackEntry(props);
  }, [props]);
  useLayoutEffect(
    () => () => {
      popStackEntry(entry.current);
      entry.current = null;
    },
    [],
  );
  return null;
}

Object.assign(StatusBar, {
  pushStackEntry,
  popStackEntry,
  replaceStackEntry,
  setBarStyle(style, animated = false) {
    defaults.barStyle = applied.barStyle = style;
    statusBar('setBarStyle', style, animated);
  },
  setHidden(hidden, animation = 'none') {
    defaults.hidden = applied.hidden = hidden;
    statusBar('setHidden', hidden, animation);
  },
  setBackgroundColor(color, animated = false) {
    defaults.backgroundColor = applied.backgroundColor = color;
    statusBar('setBackgroundColor', color, animated);
  },
});
