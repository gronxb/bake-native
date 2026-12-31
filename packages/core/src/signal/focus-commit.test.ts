// The core only marks the style of focus a script moves, so `:focus` and `:focus-visible` show at
// the next commit. The session asks for that commit once per task, for every renderer.
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const button = (id, props = {}) => [
  { op: 'create', id, type: 'View', props: { role: 'button', ...props } },
  { op: 'insert', id },
];

function page(...commands) {
  return pageOn('ios', ...commands);
}

function pageOn(platform, ...commands) {
  const host = createMockHost();
  // What the core has focused at each commit, by node id.
  const shown = [];
  // Each focus command: the node id, and whether the runtime gives the focus back.
  const asked = [];
  let focused = null;
  let onAttr = null;
  let next;
  const session = createSignalSession({
    ...host,
    platform,
    focus: (h, givesBack = false) => asked.push([(focused = session.byKey.get(h._key).id), givesBack]),
    blur: (h) => (focused = session.byKey.get(h._key).id === focused ? null : focused),
    // What the host did, as `focus_reported` in the core takes it.
    focusReport: (h, has) => {
      const { id } = session.byKey.get(h._key);
      if (has) focused = id;
      else if (focused === id) focused = null;
    },
    attr: (h, name, value) => (host.attr(h, name, value), onAttr?.()),
    commit: () => {
      const focusKey = next && session.keyForId(next);
      if (next) focused = next;
      next = undefined;
      shown.push(focused);
      return { ...host.commit(), focusKey };
    },
  });
  let onEvent = null;
  const root = { dispatchEvent: () => onEvent?.(), eventScope: (_, fn) => fn() };
  const element = (id) => ({ id });
  const apply = (...list) => session.applyBatch({ commands: list }, root, element);
  apply(...button(1), ...button(2), { op: 'event', id: 1, type: 'click', listener: { id: 10 } }, ...commands);
  shown.length = 0;
  return {
    session,
    shown,
    asked,
    apply,
    send: (id, type, on = null) => {
      onEvent = on;
      session.dispatchFromNative(root, element, null, session.keyForId(id), type, 0, '');
    },
    duringWrite: (fn) => (onAttr = fn),
    // What the core does by itself: moves its focus at once, or in the next commit.
    dropFocus: (id = null) => (focused = id),
    commitFocuses: (id) => (next = id),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('focus() and blur() outside a commit are each followed by exactly one commit', async () => {
  const { session, shown } = page();
  session.focus(1);
  expect(shown).toEqual([]);
  await settle();
  expect(shown).toEqual([1]);
  session.blur(1);
  await settle();
  expect(shown).toEqual([1, null]);
});

test('several moves in one task share one commit', async () => {
  const { session, shown } = page();
  session.focus(1);
  session.focus(2);
  session.blur(2);
  session.focus(1);
  await settle();
  expect(shown).toEqual([1]);
});

test('focus() on what has focus and blur() on what does not ask for nothing', async () => {
  const { session, shown } = page();
  session.focus(1);
  await settle();
  session.focus(1);
  session.blur(2);
  await settle();
  expect(shown).toEqual([1]);
});

test('focus() in an event handler uses the commit of its update, or one of its own', async () => {
  const { session, shown, apply, send } = page();
  send(1, 'press', () => {
    session.focus(2);
    apply({ op: 'update', id: 1, props: { role: 'button', 'aria-label': 'Pressed' } });
  });
  await settle();
  expect(shown).toEqual([2]);
  send(1, 'press', () => session.blur(2));
  await settle();
  expect(shown).toEqual([2, null]);
});

// A tap makes the button the active element but leaves the core's `:focus` where it was.
test('focus() on the button a tap is on, and blur() of what had focus before the tap, are committed', async () => {
  const { session, shown, send } = page();
  session.focus(2);
  await settle();
  send(1, 'press', () => session.focus(1));
  await settle();
  expect(shown).toEqual([2, 1]);
  send(2, 'press');
  await settle();
  expect(shown).toEqual([2, 1]);
  session.blur(1);
  await settle();
  expect(shown).toEqual([2, 1, null]);
});

test('focus() on what a desktop host, or a native text field, reported as focused asks for nothing', async () => {
  const desktop = pageOn('windows');
  desktop.send(1, 'focus');
  desktop.session.focus(1);
  await settle();
  expect(desktop.shown).toEqual([]);

  const field = [
    { op: 'create', id: 5, type: 'bake-textinput', props: {} },
    { op: 'insert', id: 5 },
  ];
  const mobile = page(...field);
  mobile.send(5, 'focus');
  await settle();
  mobile.session.focus(5);
  await settle();
  expect(mobile.shown).toEqual([5]);
});

// Only native text fields report focus on mobile. The core would know nothing of any other.
test('focus() on what a mobile host reported as focused, other than a text field, is committed', async () => {
  const { session, shown, send } = page();
  send(1, 'focus');
  session.focus(1);
  await settle();
  expect(shown).toEqual([1]);
});

const dialog = (...children) => [
  { op: 'create', id: 3, type: 'View', props: {} },
  { op: 'insert', id: 3 },
  ...children.flatMap((id) => [
    { op: 'create', id, type: 'View', props: { role: 'button' } },
    { op: 'insert', id, parent: 3 },
  ]),
];

// The core drops the focus of a node that leaves the tree (InputState::clear_node).
for (const [name, away, back] of [
  ['removed and inserted', [{ op: 'remove', id: 4, parent: 3 }], [{ op: 'insert', id: 4, parent: 3 }]],
  ['removed with its parent and inserted', [{ op: 'remove', id: 3 }], [{ op: 'insert', id: 3 }]],
  ['moved', [], [{ op: 'move', id: 4, parent: 3, before: 6 }]],
])
  test('focus() on the same node after it was ' + name + ' is committed', async () => {
    const { session, shown, apply, dropFocus } = page(...dialog(6, 4));
    session.focus(4);
    await settle();
    dropFocus();
    if (away.length) apply(...away);
    apply(...back);
    await settle();
    expect(shown.at(-1)).toBe(null);
    session.focus(4);
    await settle();
    expect(shown.at(-1)).toBe(4);
  });

// The core keeps the focus of a node that becomes disabled or hidden, so it stays shown.
for (const [name, command] of [
  ['disabled', { op: 'update', id: 1, props: { role: 'button', disabled: true } }],
  ['display: none', { op: 'update', id: 1, props: { role: 'button', style: { display: 'none' } } }],
  ['hidden by the renderer', { op: 'visibility', id: 1, state: 'hidden' }],
])
  test('focus stays shown on a node that becomes ' + name, async () => {
    const { session, shown, apply } = page();
    session.focus(1);
    await settle();
    apply(command);
    session.focus(1);
    await settle();
    expect(shown.at(-1)).toBe(1);
  });

// A dialog with nothing to focus takes the focus away in the core. The commit reports only a new focus.
test('focus() and blur() after a dialog opened or closed in the core are committed', async () => {
  const { session, shown, apply, dropFocus, commitFocuses } = page();
  session.focus(1);
  await settle();
  dropFocus();
  apply({ op: 'update', id: 2, props: { role: 'button', 'aria-label': 'open' } });
  session.focus(1);
  await settle();
  expect(shown.at(-1)).toBe(1);

  // Closing gives focus back to the opener, and the commit reports it.
  commitFocuses(2);
  apply({ op: 'update', id: 2, props: { role: 'button', 'aria-label': 'closed' } });
  await settle();
  const commits = shown.length;
  session.focus(2);
  await settle();
  expect(shown.length).toBe(commits);
  session.blur(2);
  await settle();
  expect(shown.at(-1)).toBe(null);

  // The core gave the focus back while the batch was written, so the commit reports no change.
  apply({ op: 'update', id: 2, props: { role: 'button', 'aria-label': 'again' } });
  dropFocus(1);
  session.blur(1);
  await settle();
  expect(shown.at(-1)).toBe(null);
});

test('focus() while a batch is written uses the commit of that batch', async () => {
  const { session, shown, apply, duringWrite } = page();
  duringWrite(() => session.focus(2));
  apply({ op: 'update', id: 1, props: { role: 'button', 'aria-label': 'Next' } });
  await settle();
  expect(shown).toEqual([2]);
});

test('focus that opening an aria-modal View moves is committed once', async () => {
  const { shown, apply } = page();
  apply(
    { op: 'create', id: 3, type: 'View', props: { role: 'dialog', 'aria-modal': 'true' } },
    { op: 'insert', id: 3 },
    { op: 'create', id: 4, type: 'View', props: { role: 'button' } },
    { op: 'insert', id: 4, parent: 3 },
  );
  await settle();
  expect(shown).toEqual([null, 4]);
});

// The core opens the keyboard of a focused field again when the app asks. A dialog that closes does not ask.
test('a focus() of the app and the focus that a closing dialog gives back differ for the core', async () => {
  const { session, asked, apply } = page(
    { op: 'create', id: 5, type: 'bake-textinput', props: {} },
    { op: 'insert', id: 5 },
  );
  session.focus(5);
  session.focus(5);
  apply(
    { op: 'create', id: 3, type: 'View', props: { role: 'dialog', 'aria-modal': 'true' } },
    { op: 'insert', id: 3 },
    ...button(4).map((command) => (command.op === 'insert' ? { ...command, parent: 3 } : command)),
  );
  await settle();
  apply({ op: 'remove', id: 3 });
  await settle();
  expect(asked).toEqual([
    [5, false],
    [5, false],
    [4, false],
    [5, true],
  ]);
});

test('focus a tap moves on a native text field is committed once each way', async () => {
  const { shown, send } = page({ op: 'create', id: 5, type: 'bake-textinput', props: {} }, { op: 'insert', id: 5 });
  send(5, 'focus');
  await settle();
  expect(shown).toEqual([5]);
  send(5, 'blur');
  await settle();
  expect(shown).toEqual([5, null]);
});

test("focus a desktop host reports is the core's own, so it asks for nothing", async () => {
  const field = [
    { op: 'create', id: 5, type: 'bake-textinput', props: {} },
    { op: 'insert', id: 5 },
  ];
  const { shown, send } = pageOn('windows', ...field);
  send(5, 'focus');
  send(5, 'blur');
  await settle();
  expect(shown).toEqual([]);
});

test('blur() of another element does not hide the blur() of the one that has focus', async () => {
  const { session, shown, apply } = page();
  session.focus(1);
  await settle();
  apply({ op: 'update', id: 2, props: { role: 'button', 'aria-label': 'Next' } });
  session.blur(2);
  await settle();
  session.blur(1);
  await settle();
  expect(shown.at(-1)).toBe(null);
});
