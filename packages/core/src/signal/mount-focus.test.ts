import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

test('a declarative modal enters the top layer only after its parent connects', () => {
  const host = createMockHost();
  const connected = [];
  const session = createSignalSession({
    ...host,
    showModal(handle) {
      connected.push(handle.parent?.parent === host.root());
    },
  });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View' },
        { op: 'create', id: 2, type: 'bake-modal', props: { visible: true, open: true } },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 1 },
      ],
    },
    { dispatchEvent() {} },
    (id) => ({ id }),
  );
  expect(connected).toEqual([true]);
  session.dispose();
});

function harness() {
  const host = createMockHost();
  const focused = [];
  const session = createSignalSession({
    ...host,
    focus(handle) {
      focused.push([handle._key, handle.attrs.get('value'), host._stats.commits]);
    },
  });
  const root = { dispatchEvent() {} };
  const apply = (...commands) => session.applyBatch({ commands }, root, (id) => ({ id }));
  const key = (id) => session.getHandle(id)._key;
  return { session, focused, apply, key };
}

test('autoFocus waits for connection and the committed value, then leaves controlled updates alone', async () => {
  const { session, focused, apply, key } = harness();
  const props = { autoFocus: true, value: 'Pedro' };
  apply(
    { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
    { op: 'insert', id: 1 },
    { op: 'create', id: 2, type: 'View' },
    { op: 'create', id: 3, type: 'bake-textinput', props },
    { op: 'insert', id: 3, parent: 2 },
  );
  await Promise.resolve();
  expect(focused).toEqual([]);
  apply({ op: 'insert', id: 2 });
  expect(focused).toEqual([]);
  await Promise.resolve();
  expect(focused).toEqual([[key(3), 'Pedro', 2]]);
  session.focus(1);
  apply({ op: 'update', id: 3, props: { ...props, value: 'Ada' } });
  await Promise.resolve();
  expect(session.activeElementId).toBe(1);
  expect(focused.map(([id]) => id)).toEqual([key(3), key(1)]);
  session.dispose();
});

test('autoFocus skips disabled fields and fields removed before the commit callback', async () => {
  const { session, focused, apply } = harness();
  apply(
    { op: 'create', id: 1, type: 'TextInput', props: { autoFocus: true, disabled: true } },
    { op: 'insert', id: 1 },
    { op: 'create', id: 2, type: 'TextInput', props: { autoFocus: true } },
    { op: 'insert', id: 2 },
  );
  apply({ op: 'remove', id: 2 });
  await Promise.resolve();
  apply({ op: 'update', id: 1, props: { autoFocus: true } });
  await Promise.resolve();
  expect(focused).toEqual([]);
  session.dispose();
});

test('autoFocus inside a newly opened modal takes precedence over its default focus walk', async () => {
  const { session, focused, apply, key } = harness();
  apply(
    { op: 'create', id: 1, type: 'bake-modal', props: { visible: true, open: true, 'aria-modal': 'true' } },
    { op: 'insert', id: 1 },
    { op: 'create', id: 2, type: 'View', props: { role: 'button' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'create', id: 3, type: 'TextInput', props: { autoFocus: true, defaultValue: 'Ada' } },
    { op: 'insert', id: 3, parent: 1 },
  );
  await Promise.resolve();
  expect(focused).toEqual([[key(3), 'Ada', 1]]);
  session.dispose();
});

test('a sheet opens without raising the keyboard and restores focus after editing', async () => {
  const { session, focused, apply, key } = harness();
  apply({ op: 'create', id: 1, type: 'View', props: { role: 'button' } }, { op: 'insert', id: 1 });
  session.focus(1);
  apply(
    { op: 'create', id: 2, type: 'bake-modal', props: { role: 'dialog', open: true, 'aria-modal': 'true' } },
    { op: 'insert', id: 2 },
    { op: 'create', id: 3, type: 'bake-textinput' },
    { op: 'insert', id: 3, parent: 2 },
  );
  await Promise.resolve();
  expect(session.getHandle(2).attrs.get('open')).toBe('');
  expect(session.getHandle(2).modalOpen).toBe(false);
  const field = key(3);
  expect(focused).toHaveLength(1);
  session.focus(3);
  apply({ op: 'remove', id: 2 });
  await Promise.resolve();
  expect(focused.map(([id]) => id)).toEqual([key(1), field, key(1)]);
  session.dispose();
});

test('modal focus skips the backdrop and returns to the trigger once on removal', async () => {
  const { session, focused, apply, key } = harness();
  apply({ op: 'create', id: 1, type: 'View', props: { role: 'button' } }, { op: 'insert', id: 1 });
  session.focus(1);
  apply(
    { op: 'create', id: 2, type: 'bake-modal', props: { visible: true, open: true, 'aria-modal': 'true' } },
    { op: 'insert', id: 2 },
    { op: 'create', id: 3, type: 'View', props: { role: 'button', tabIndex: -1 } },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'create', id: 4, type: 'View', props: { role: 'button', 'aria-label': 'Cancel' } },
    { op: 'insert', id: 4, parent: 2 },
  );
  await Promise.resolve();
  expect(session.activeElementId).toBe(4);
  const cancel = key(4);
  apply({ op: 'remove', id: 2 });
  await Promise.resolve();
  apply({ op: 'destroy', id: 2 });
  await Promise.resolve();
  expect(session.activeElementId).toBe(1);
  expect(focused.map(([id]) => id)).toEqual([key(1), cancel, key(1)]);
  session.dispose();
});

test.each(['ios', 'android'])(
  '%s delivers committed modal focus after Octane activates listeners',
  async (platform) => {
    const host = createMockHost();
    const seen = [];
    let opener;
    const session = createSignalSession({
      ...host,
      platform,
      showModal(_modal, trigger) {
        opener = trigger;
      },
      commit() {
        const [trigger, modal] = host.root().children;
        return { focusKey: host.key(modal ? modal.children[1] : trigger) };
      },
      focus() {
        throw Error('must not write committed focus back to the host');
      },
    });
    const root = { dispatchEvent: (_, event) => seen.push(event.target.id) };
    const element = (id) => ({ id });
    const apply = (...commands) => session.applyBatch({ commands }, root, element);
    apply({ op: 'create', id: 1, type: 'View', props: { role: 'button' } }, { op: 'insert', id: 1 });
    session.dispatchFromNative(root, element, null, session.getHandle(1)._key, 'press', 0, '');
    apply(
      { op: 'event', id: 1, type: 'focus', listener: { id: 10 } },
      {
        op: 'create',
        id: 2,
        type: 'bake-modal',
        props: { visible: true, 'data-bake-level': '0', 'aria-modal': 'true' },
      },
      { op: 'insert', id: 2 },
      { op: 'create', id: 3, type: 'View', props: { role: 'button', tabIndex: -1 } },
      { op: 'insert', id: 3, parent: 2 },
      { op: 'create', id: 4, type: 'View', props: { role: 'button' } },
      { op: 'insert', id: 4, parent: 2 },
      { op: 'event', id: 4, type: 'focus', listener: { id: 40 } },
    );
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual([4]);
    expect(opener).toBe(session.getHandle(1));
    expect(session.activeElementId).toBe(4);
    apply({ op: 'remove', id: 2 });
    await Promise.resolve();
    expect(seen).toEqual([4, 1]);
    expect(session.activeElementId).toBe(1);
    session.dispose();
  },
);
