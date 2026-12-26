// The keyboard side of a native page: the commands a renderer made for it, in the runtime's own tree, with the
// text field bridge of host-runtime.js. So `KeyboardController` finds and focuses the fields as in an app.
import assert from 'node:assert/strict';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { FocusedInput, KeyboardController } from '@bake-native/core';

/** `KeyboardController` steps through the two text fields of `commands`, and stops at the last one. */
export function stepThroughFields(commands: any[], platform: string, names: [string, string]) {
  const session = createSignalSession(createMockHost({ platform }));
  const handles = new Map<number, { id: number }>();
  const handle = (id: number | null) => (id == null ? null : (handles.get(id) ?? handles.set(id, { id }).get(id)!));
  const watchers = new Set<(el: unknown) => void>();
  const env = globalThis as Record<string, unknown>;
  try {
    session.applyBatch({ commands: commands.filter((c) => c.op !== 'event') }, { dispatchEvent() {} }, handle);
    session.setFocusChangeListener((id: number | null) => {
      for (const watcher of [...watchers]) watcher(handle(id));
    });
    env.__bakeTextFields = {
      order: () => session.textFieldIds().map(handle),
      active: () => handle(session.activeElementId),
      last: () => null,
      isTextField: (el: { id: number } | null) => el != null && session.isTextField(el.id),
      focus: (el: { id: number }) => session.focus(el.id),
      watch(fn: (el: unknown) => void) {
        watchers.add(fn);
        return () => watchers.delete(fn);
      },
    };
    const focused = () => {
      const id = (FocusedInput.current() as unknown as { id: number } | null)?.id;
      return commands.find((c) => c.op === 'create' && c.id === id)?.props['aria-label'];
    };
    const first = commands.find((c) => c.op === 'create' && c.props['aria-label'] === names[0]);
    assert.ok(first, `${names[0]} is on screen`);
    assert.equal(focused(), undefined);
    session.focus(first.id);
    assert.equal(focused(), names[0]);
    assert.equal(KeyboardController.setFocusTo('next'), true);
    assert.equal(focused(), names[1]);
    assert.equal(KeyboardController.setFocusTo('next'), false);
    assert.equal(KeyboardController.setFocusTo('prev'), true);
    assert.equal(focused(), names[0]);
  } finally {
    (FocusedInput as unknown as { _resetForTest(): void })._resetForTest();
    delete env.__bakeTextFields;
    session.dispose();
  }
}
