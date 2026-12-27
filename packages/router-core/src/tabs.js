import { group as defineGroup } from '@bake-native/core';

// Core's immutable group builders return fresh descriptors. Carry the tab
// definition across both builders without changing route or frame metadata.
function withTabs(descriptor, items) {
  return Object.freeze({
    ...descriptor,
    tabItems: items,
    bake: (flag) => withTabs(descriptor.bake(flag), items),
    default: (flag) => withTabs(descriptor.default(flag), items),
  });
}

export function tab(id, { title, icon, routes, hideTabBarOn = [] }) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(id)) throw new RangeError('Invalid tab id');
  if (!title || typeof title !== 'string' || !icon || typeof icon !== 'string')
    throw new TypeError('A tab needs a title and icon');
  if (!Array.isArray(routes) || !routes.length || routes.some((r) => r?.__bnKind !== 'route'))
    throw new TypeError('A tab needs routes');
  if (!Array.isArray(hideTabBarOn) || hideTabBarOn.some((path) => !routes.some((r) => r.path === path)))
    throw new RangeError('Unknown hideTabBarOn route');
  return Object.freeze({
    id,
    title,
    icon,
    routes: Object.freeze([...routes]),
    hideTabBarOn: Object.freeze([...hideTabBarOn]),
  });
}

export function tabs(items) {
  if (!Array.isArray(items) || !items.length) throw new RangeError('Expected at least one tab');
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new RangeError('Duplicate tab id');
  return Object.freeze({ __bnKind: 'tabs', items: Object.freeze([...items]) });
}

function unpack(entries) {
  const definition = entries.find((entry) => entry?.__bnKind === 'tabs');
  if (!definition) return { routes: entries };
  if (entries.length !== 1) throw new TypeError('Use one tabs(...) per navigation group');
  return { routes: definition.items.flatMap((item) => item.routes), items: definition.items };
}

export function group(name, entries, options) {
  const { routes, items } = unpack(entries);
  const descriptor = defineGroup(name, routes, options);
  return items ? withTabs(descriptor, items) : descriptor;
}

export function tabConfiguration(entries) {
  const groups = new Map();
  const { routes, items } = unpack(entries);
  if (items) groups.set(null, items);
  for (const entry of routes) {
    const nested = entry?.tabItems;
    if (nested) groups.set(entry.name, nested);
  }
  return { routes, groups };
}

// A Map preserves mount order when focus moves between already visited tabs.
export function tabHistory(items, initial, createRoot) {
  const owner = (path) => items.find((item) => item.routes.some((route) => route.path === path));
  let selected = owner(initial.route.path);
  if (!selected) return null;
  const stacks = new Map([[selected.id, [initial]]]);
  const bar = items.map(({ id, title, icon }) => ({ id, title, icon }));
  return {
    get active() {
      return selected.id;
    },
    get screens() {
      return stacks.get(selected.id);
    },
    set screens(value) {
      stacks.set(selected.id, value);
    },
    select(id) {
      const item = items.find((item) => item.id === id);
      if (!item) throw new RangeError('Unknown tab: ' + id);
      if (!stacks.has(id)) stacks.set(id, [createRoot(item.routes[0].path)]);
      selected = item;
    },
    validate(path) {
      const target = owner(path);
      if (target && target !== selected) throw new RangeError('Call switchTab before navigating to ' + path);
    },
    dismissInactive(key, reduce) {
      for (const [id, screens] of stacks) {
        if (id === selected.id) continue;
        const next = reduce(screens, { type: 'dismiss', key });
        if (next !== screens) {
          stacks.set(id, next);
          return true;
        }
      }
      return false;
    },
    mapStacks(change) {
      for (const [id, screens] of stacks) stacks.set(id, change(screens));
    },
    layout() {
      const current = this.screens;
      return {
        bar,
        active: selected.id,
        hidden: selected.hideTabBarOn.includes(current[current.length - 1].route.path),
        stackHidden: current.every((screen) => selected.hideTabBarOn.includes(screen.route.path)),
        stacks: Array.from(stacks, ([id, screens]) => ({ id, stackId: initial.key + '-' + id, screens })),
      };
    },
  };
}
