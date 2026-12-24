const ALIASES = { press: 'click', doubleclick: 'dblclick' };

/** The DOM event that a prop listens to (`onPress` is `click`), or null for a prop that is no listener. */
export function classifyEvent(name) {
  if (!/^on[A-Z]/.test(name)) return null;
  const type = name.slice(2).toLowerCase();
  return { type: ALIASES[type] ?? type, priority: 'discrete' };
}
