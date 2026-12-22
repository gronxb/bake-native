import { runCleanups } from '@bake-native/core/host';
import { mountNative } from '@bake-native/core/host-runtime';

// The same driver contract as a reconciler, with every mutation specified by the app.
function createRoot(driver) {
  let next = 1;
  let commands = [];
  const listeners = new Map();
  const roots = new Set();
  const cleanups = [];

  function add(parent, type, props, handlers = {}) {
    const id = next++;
    const node = { id, parent, children: new Set(), listeners: [] };
    (parent ? parent.children : roots).add(node);
    commands.push({ op: 'create', id, type, props });
    for (const [type, handle] of Object.entries(handlers)) {
      const listener = { id: next++, priority: 'discrete' };
      listeners.set(listener.id, handle);
      node.listeners.push(listener.id);
      commands.push({ op: 'event', id, type, listener });
    }
    commands.push({ op: 'insert', parent: parent?.id ?? null, id, before: null });
    return node;
  }

  function destroy(node) {
    for (const child of node.children) destroy(child);
    for (const id of node.listeners) listeners.delete(id);
    commands.push({ op: 'destroy', id: node.id });
  }
  function remove(node) {
    (node.parent ? node.parent.children : roots).delete(node);
    commands.push({ op: 'remove', parent: node.parent?.id ?? null, id: node.id });
    destroy(node);
  }
  function update(node, props) {
    commands.push({ op: 'update', id: node.id, props });
  }
  function batch() {
    const result = { commands };
    commands = [];
    return result;
  }
  function commit() {
    if (commands.length) driver.prepareBatch(null, batch()).apply();
  }
  function draw(App) {
    for (const node of roots) remove(node);
    runCleanups(cleanups.splice(0));
    App({ add, update, remove, onCleanup: (fn) => cleanups.push(fn) });
  }
  return {
    render(App) {
      draw(App);
      commit();
    },
    prepare(App) {
      draw(App);
      return { status: 'prepared', batch: batch() };
    },
    dispatchEvent(id, event) {
      listeners.get(id)?.(event);
      commit();
    },
    dispose() {
      try {
        runCleanups(cleanups.splice(0));
      } finally {
        for (const node of roots) remove(node);
        commit();
      }
    },
  };
}

export function mount(App) {
  return mountNative(App, { createRoot });
}
