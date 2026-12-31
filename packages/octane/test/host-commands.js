import { octaneRenderer } from '../src/octane-renderer.js';

export function createTestRoot(publicInstance = (id) => ({ id })) {
  const commands = [];
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      events: { classify: (type) => (/^on[A-Z]/.test(type) ? { type, priority: 'discrete' } : null) },
      updates: { classify: () => 'update' },
      getPublicInstance: (_, id) => publicInstance(id),
      prepareBatch: (_, batch) => ({
        apply: () => {
          commands.push(...batch.commands);
        },
        abort() {},
      }),
    },
    { scheduleMicrotask: queueMicrotask },
  );
  return { root, commands };
}
