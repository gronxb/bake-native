import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { host, hasNative, invoke } from '@bake-native/core';

function optional(module, method, ...args) {
  if (!hasNative(module + '.' + method)) return;
  try {
    return invoke(module, method, ...args);
  } catch (error) {
    // Some embedded hosts discover unavailable members only when invoked.
    if (!['E_UNAVAILABLE', 'E_UNKNOWN_MODULE', 'E_UNKNOWN_FUNCTION'].includes(error.code)) throw error;
  }
}

const listeners = new Set();
let override, system, disconnect;
const media = () => globalThis.window?.matchMedia?.('(prefers-color-scheme: dark)');
const schemeOf = (value) => (value === 'light' || value === 'dark' ? value : null);

function readSystem(query = media()) {
  if (query) return query.matches ? 'dark' : 'light';
  return schemeOf(optional('Appearance', 'getColorScheme')) ?? schemeOf(host.props.colorScheme) ?? 'light';
}

function getColorScheme() {
  return override ?? system ?? readSystem();
}

function notify(previous) {
  const colorScheme = getColorScheme();
  if (previous !== colorScheme) for (const cb of [...listeners]) cb({ colorScheme });
}

function connect() {
  const query = media();
  system = readSystem(query);
  function update(event) {
    const previous = getColorScheme();
    system =
      typeof event?.matches === 'boolean'
        ? event.matches
          ? 'dark'
          : 'light'
        : (schemeOf(event?.colorScheme ?? event) ?? readSystem(query));
    notify(previous);
  }
  if (query) {
    if (query.addEventListener) {
      query.addEventListener('change', update);
      return () => query.removeEventListener('change', update);
    }
    query.addListener(update);
    return () => query.removeListener(update);
  }
  const off = host.on('colorScheme', update);
  const unsubscribe = optional('Appearance', 'onChange', update);
  return () => {
    off();
    unsubscribe?.();
  };
}

export const Appearance = {
  getColorScheme,
  setColorScheme(scheme) {
    const previous = getColorScheme();
    override = schemeOf(scheme);
    optional('Appearance', 'setColorScheme', override);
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
          disconnect = system = undefined;
        }
      },
    };
  },
};

function subscribe(callback) {
  return Appearance.addChangeListener(callback).remove;
}

export function useColorScheme() {
  // Native baking also uses React's client snapshot. Only the post-commit
  // subscription may populate the cached system preference from the host.
  return useSyncExternalStore(
    subscribe,
    () => override ?? system ?? 'light',
    () => override ?? 'light',
  );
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
    if (key === 'translucent') optional('StatusBar', methods[key], next);
    else optional('StatusBar', methods[key], next, key === 'hidden' ? (animated ? 'fade' : 'none') : animated);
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
    optional('StatusBar', 'setBarStyle', style, animated);
  },
  setHidden(hidden, animation = 'none') {
    defaults.hidden = applied.hidden = hidden;
    optional('StatusBar', 'setHidden', hidden, animation);
  },
  setBackgroundColor(color, animated = false) {
    defaults.backgroundColor = applied.backgroundColor = color;
    optional('StatusBar', 'setBackgroundColor', color, animated);
  },
});
