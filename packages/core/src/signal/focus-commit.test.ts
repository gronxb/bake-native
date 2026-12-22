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
  let focused = null;
  let onAttr = null;
  const session = createSignalSession({
    ...host,
    platform,
    focus: (h) => (focused = session.byKey.get(h._key).id),
    blur: () => (focused = null),
    attr: (h, name, value) => (host.attr(h, name, value), onAttr?.()),
    commit: () => (shown.push(focused), host.commit()),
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
    apply,
    send: (id, type, on = null) => {
      onEvent = on;
      session.dispatchFromNative(root, element, null, session.keyForId(id), type, 0, '');
    },
    duringWrite: (fn) => (onAttr = fn),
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

test('focus() on what the host reported as focused asks for nothing', async () => {
  const { session, shown, send } = page();
  send(1, 'focus');
  session.focus(1);
  await settle();
  expect(shown).toEqual([]);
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
