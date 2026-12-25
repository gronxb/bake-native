// A focus change can change styles, so the core keeps a scroll behind it for the commit
// (`scroll_before_layout.rs` in bake-core). The session has to run that commit, once.
import { expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

const END = 350;
const [button, field, scroller, sheet] = [1, 2, 3, 4];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A button, a text field, a sheet and a scroll view that ends at 350. The host does what the core does with a scroll. */
function page(platform = 'ios') {
  const host = createMockHost();
  let dirty = false;
  let offset = 0;
  let wish: number | null = null;
  const log: string[] = [];
  const heard: number[] = [];
  let onClick = () => {};
  const root = {
    dispatchEvent: (listener: number, event: any) => {
      if (listener === 10) onClick();
      else heard.push(event.nativeEvent?.contentOffset?.y ?? event.scrollTop);
    },
    eventScope: (_: unknown, fn: () => unknown) => fn(),
  };
  const element = (id: number) => ({ id });
  const send = (id: number, type: string, payload = 0) =>
    session.dispatchFromNative(root, element, null, session.keyForId(id), type, payload, '');
  const move = (y: number) => {
    const to = Math.max(0, Math.min(END, y));
    if (to === offset) return;
    offset = to;
    // The hosts report an offset after the commit.
    queueMicrotask(() => send(scroller, 'scroll', to));
  };
  const session: any = createSignalSession({
    ...host,
    platform,
    focus: () => {
      log.push('focus');
      dirty = true;
    },
    focusReport: () => (dirty = true),
    stylesheet: () => (dirty = true),
    attr: (...args: any[]) => {
      (host.attr as any)(...args);
      dirty = true;
    },
    scrollTo: (_: unknown, _x: number, y: number) => {
      log.push(`scroll to ${y}`);
      if (dirty) wish = y;
      else move(y);
      return dirty;
    },
    commit: () => {
      log.push('commit');
      dirty = false;
      if (wish !== null) move(wish);
      wish = null;
      return host.commit();
    },
  } as any);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: button, type: 'View', props: { role: 'button' } },
        { op: 'create', id: field, type: 'TextInput', props: {} },
        { op: 'create', id: scroller, type: 'ScrollView', props: {} },
        { op: 'create', id: sheet, type: 'Modal', props: { role: 'dialog', open: true } },
        ...[button, field, scroller, sheet].map((id) => ({ op: 'insert', id })),
        { op: 'event', id: button, type: 'click', listener: { id: 10 } },
        { op: 'event', id: scroller, type: 'scroll', listener: { id: 11 } },
      ],
    },
    root,
    element,
  );
  log.length = 0;
  return {
    session,
    log,
    heard,
    offset: () => offset,
    send,
    press: async (work: () => void) => {
      onClick = work;
      send(button, 'press');
      await settle();
    },
  };
}

test('focus() and then scrollTo() in one event end in one commit and one scroll event', async () => {
  const { session, log, heard, offset, press } = page();
  await press(() => {
    session.focus(field);
    session.scrollTo(scroller, 0, 9999);
    // What the app asked for, until the scroll event.
    expect([session.getScrollOffset(scroller).y, offset(), heard]).toEqual([9999, 0, []]);
  });
  expect(log).toEqual(['focus', 'scroll to 9999', 'commit']);
  expect([offset(), session.getScrollOffset(scroller).y, heard]).toEqual([END, END, [END]]);
});

test('of two scrolls behind a focus change the app hears the last one', async () => {
  const { session, log, heard, offset, press } = page();
  await press(() => {
    session.focus(field);
    session.scrollTo(scroller, 0, 100);
    session.scrollTo(scroller, 0, 40);
  });
  expect(log).toEqual(['focus', 'scroll to 100', 'scroll to 40', 'commit']);
  expect([offset(), session.getScrollOffset(scroller).y, heard]).toEqual([40, 40, [40]]);
});

test('a scroll with nothing waiting runs at once and needs no commit', async () => {
  const { session, log, heard, offset, press } = page();
  await press(() => {
    session.scrollTo(scroller, 0, 100);
    expect(offset()).toBe(100);
  });
  expect([log, heard]).toEqual([['scroll to 100'], [100]]);
});

// These three change the core and ask for no commit. An app sees nothing of it: its next scroll does.
test.each([
  ['the user drags a sheet away', 'ios', (at: any) => at.send(sheet, 'dismiss')],
  ['a stylesheet comes', 'ios', (at: any) => at.session.addStylesheet('.a {}')],
  ['a desktop reports the focus of a field', 'macos', (at: any) => at.send(field, 'focus')],
])('a scroll after a write without a commit still arrives: %s', async (_, platform, write) => {
  const at = page(platform);
  write(at);
  await settle();
  expect(at.log, 'SETUP: the write itself commits nothing').toEqual([]);
  at.session.scrollTo(scroller, 0, 9999);
  expect(at.offset(), 'SETUP: the scroll waits').toBe(0);
  await settle();
  expect(at.log).toEqual(['scroll to 9999', 'commit']);
  expect([at.offset(), at.heard]).toEqual([END, [END]]);
});
