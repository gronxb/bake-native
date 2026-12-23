import { afterEach, expect, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

// The native side of a text field's focus, as the Rust core (`doc/interaction.rs`) and Android do it.
// The core sends a command for each change that the app asks for. Android plays the commands later, one
// after the other, and reports every focus and blur, also one that a command made (#638).
function open(platform: 'android' | 'ios' | 'macos' | 'windows') {
  const host = createMockHost();
  const queue: (() => void)[] = [];
  const log: string[] = [];
  const names = new Map<object, string>();
  let wanted: any = null;
  let sent: any = null;
  let shown: any = null;
  const sync = () => {
    if (sent === wanted) return;
    const [old, next] = [sent, wanted];
    if (old) queue.push(() => shown === old && show(null));
    if (next) queue.push(() => show(next));
    sent = wanted;
  };
  const session = createSignalSession({
    ...host,
    platform,
    focus(handle) {
      wanted = handle;
      sync();
    },
    blur(handle) {
      if (wanted === handle) wanted = null;
      sync();
    },
    focusReport(handle, focused) {
      const waits = wanted !== sent;
      if (focused) sent = handle;
      else if (sent === handle) sent = null;
      else return;
      if (!waits) wanted = sent;
    },
  });
  const on: Record<string, () => void> = {};
  const element = (id: number) => ({ id });
  const listeners = ['', 'focus a', 'blur a', 'focus b', 'blur b'];
  const root = {
    dispatchEvent(id: number) {
      log.push(listeners[id]);
      on[listeners[id]]?.();
    },
  };
  session.applyBatch(
    {
      commands: [1, 2].flatMap((id) => [
        { op: 'create', id, type: 'TextInput' },
        { op: 'insert', id, parent: null },
        { op: 'event', id, type: 'focus', listener: { id: 2 * id - 1 } },
        { op: 'event', id, type: 'blur', listener: { id: 2 * id } },
      ]),
    },
    root,
    element,
  );
  names.set(session.getHandle(1), 'a').set(session.getHandle(2), 'b');
  const report = (handle: any, type: 'focus' | 'blur') =>
    session.dispatchFromNative(root, element, null, handle._key, type, 0, '');
  const show = (handle: any) => {
    if (shown === handle) return;
    const old = shown;
    shown = handle;
    if (old) report(old, 'blur');
    if (handle) report(handle, 'focus');
  };
  return {
    session,
    log,
    on,
    a: 1,
    b: 2,
    tap: (id: number) => show(session.getHandle(id)),
    /** The commit that hides the field takes its view out of the window at once. Android reports the blur
     * after the commit (`removeChildImpl`), and a view outside the window still takes a focus. */
    hide(id: number) {
      const handle = session.getHandle(id);
      if (shown !== handle) return;
      shown = null;
      queue.push(() => report(handle, 'blur'));
    },
    /** Android empties its queue in one turn, with the commands that the reports add. */
    drain() {
      for (let steps = 0; queue.length; steps++) {
        if (steps === 50) throw new Error('the app hangs: ' + log.slice(0, 8).join(', '));
        queue.shift()!();
      }
    },
    /** macOS and Windows play no commands. After the turn they compare the core's focus with the last one
     * that the page heard of (`bake-host-gpui/src/host/focus_report.rs`). */
    compare() {
      for (let steps = 0; shown !== wanted; steps++) {
        if (steps === 50) throw new Error('the app hangs: ' + log.slice(0, 8).join(', '));
        show(wanted);
      }
    },
    state: () => ({
      shown: names.get(shown) ?? null,
      core: names.get(wanted) ?? null,
      active: ['', 'a', 'b'][session.activeElementId ?? 0] || null,
    }),
  };
}

let page: ReturnType<typeof open> | undefined;
afterEach(() => page?.session.dispose());
const at = (name: string | null) => ({ shown: name, core: name, active: name });

for (const platform of ['android', 'ios'] as const) {
  test(platform + ': focus() and blur() in one handler end with no focus, as in Chromium', () => {
    const p = (page = open(platform));
    p.session.focus(p.a);
    p.session.blur(p.a);
    p.drain();
    expect(p.log).toEqual(['focus a', 'blur a']);
    expect(p.state()).toEqual(at(null));
  });

  test(platform + ': focus() on two fields in one handler ends on the second one', () => {
    const p = (page = open(platform));
    p.session.focus(p.a);
    p.session.focus(p.b);
    p.drain();
    expect(p.log).toEqual(['focus a', 'blur a', 'focus b']);
    expect(p.state()).toEqual(at('b'));
  });

  test(platform + ': a focus() in the focus event of a tapped field wins', () => {
    const p = (page = open(platform));
    p.on['focus a'] = () => p.session.focus(p.b);
    p.tap(p.a);
    p.drain();
    expect(p.log).toEqual(['focus a', 'blur a', 'focus b']);
    expect(p.state()).toEqual(at('b'));
  });

  test(platform + ': a tapped field that its focus event hides hears one focus and one blur', () => {
    const p = (page = open(platform));
    p.on['focus a'] = () => p.hide(p.a);
    p.tap(p.a);
    p.drain();
    expect(p.log).toEqual(['focus a', 'blur a']);
    expect(p.state()).toEqual(at(null));
  });

  test(platform + ': the core knows a tapped field without sending a command for it', () => {
    const p = (page = open(platform));
    p.tap(p.a);
    p.tap(p.b);
    expect(p.state()).toEqual(at('b'));
    p.session.blur(p.b);
    p.drain();
    expect(p.log).toEqual(['focus a', 'blur a', 'focus b', 'blur b']);
    expect(p.state()).toEqual(at(null));
  });
}

// A known gap, not a promise: Chromium gives 'focus a', 'blur a' and here also 'focus b'. The list of
// findings after the gate has it (#702). The focus itself is right.
for (const platform of ['macos', 'windows'] as const) {
  test(platform + ': known gap, the page hears only the last focus of one handler', () => {
    const p = (page = open(platform));
    p.session.focus(p.a);
    p.session.blur(p.a);
    p.compare();
    expect(p.log).toEqual([]);
    expect(p.state()).toEqual(at(null));
    p.session.focus(p.a);
    p.session.focus(p.b);
    p.compare();
    expect(p.log).toEqual(['focus b']);
    expect(p.state()).toEqual(at('b'));
  });
}
