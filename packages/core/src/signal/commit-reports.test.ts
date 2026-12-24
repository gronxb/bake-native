import { afterEach, expect, test, vi } from 'vitest';
import { createLater, deferReports } from './commit-reports.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

afterEach(() => vi.unstubAllGlobals());

/** Two text fields. `inCommit` runs once inside the next commit, as the reports of iOS do. */
function open() {
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  const bn = createMockHost();
  const log: string[] = [];
  const page = { inCommit: null as null | (() => void), on: {} as Record<string, () => void> };
  const commit = bn.commit;
  bn.commit = () => {
    const result = commit();
    const work = page.inCommit;
    page.inCommit = null;
    work?.();
    return result;
  };
  const session = createSignalSession(bn);
  const element = (id: number) => ({ id });
  const names: string[] = [];
  const root = {
    dispatchEvent(id: number) {
      log.push(names[id]);
      page.on[names[id]]?.();
    },
  };
  const batch = (commands: object[]) => {
    session.applyBatch({ commands }, root, element);
    log.push('commit');
  };
  const listen = (id: number, type: string) => {
    names.push(type + ' ' + id);
    return { op: 'event', id, type, listener: { id: names.length - 1 } };
  };
  batch(
    [1, 2].flatMap((id) => [
      { op: 'create', id, type: 'TextInput' },
      { op: 'insert', id, parent: null },
      ...['focus', 'blur', 'input', 'change', 'press', 'bind'].map((type) => listen(id, type)),
    ]),
  );
  const drain = () => {
    while (microtasks.length) microtasks.shift()!();
  };
  const key = (id: number) => session.getHandle(id)._key;
  // As `JsiBridge::dispatchEvent`: each event empties the microtask queue, wherever it arrives.
  const sendKey = (at: number, type: string, extra = '') => {
    session.dispatchFromNative(root, element, null, at, type, 0, extra);
    drain();
  };
  drain();
  log.length = 0;
  return {
    bn,
    session,
    page,
    log,
    batch,
    drain,
    key,
    sendKey,
    send: (id: number, type: string) => sendKey(key(id), type),
  };
}
const style = (id: number) => ({ op: 'update', id, props: { style: { opacity: 0.5 } } });

test('the reports of a commit arrive after it, in the order of the host', () => {
  const { page, log, batch, drain, send } = open();
  page.inCommit = () => {
    for (const type of ['input', 'change', 'blur']) send(1, type);
    send(2, 'focus');
    expect(log).toEqual([]);
  };
  batch([style(1)]);
  drain();
  expect(log).toEqual(['commit', 'input 1', 'change 1', 'blur 1', 'focus 2']);
});

test('a report that waits still waits when the next commit starts first', () => {
  const { page, log, batch, drain, send } = open();
  page.inCommit = () => send(1, 'blur');
  batch([style(1)]);
  page.inCommit = () => send(2, 'focus');
  batch([style(2)]);
  expect(log).toEqual(['commit', 'commit']);
  drain();
  expect(log).toEqual(['commit', 'commit', 'blur 1', 'focus 2']);
});

test('onLayout of one commit does not run inside the next one', () => {
  const { bn, page, log, batch, drain, send } = open();
  batch([{ op: 'event', id: 1, type: 'layout', listener: { id: 0 } }]);
  drain();
  log.length = 0;
  bn.rect = () => ({ x: 0, y: 0, width: 20, height: 20 });
  batch([style(1)]);
  page.inCommit = () => send(2, 'keydown');
  batch([style(2)]);
  expect(log).toEqual(['commit', 'commit']);
  drain();
  expect(log).toHaveLength(3);
});

test('a handler may retire the session', () => {
  const { session, page, log, batch, drain, send } = open();
  page.on['blur 1'] = () => session.dispose();
  page.inCommit = () => {
    send(1, 'blur');
    send(2, 'focus');
  };
  batch([style(1)]);
  drain();
  expect(log).toEqual(['commit', 'blur 1']);
});

test('the host gets its answers inside the commit, and a list binds its rows after it', () => {
  const { page, log, batch, drain, send } = open();
  page.inCommit = () => {
    for (const type of ['bind', 'press', 'blur']) send(1, type);
  };
  batch([style(1)]);
  drain();
  expect(log).toEqual(['press 1', 'commit', 'bind 1', 'blur 1']);
});

test('a report outside a commit arrives at once', () => {
  const { log, send } = open();
  send(1, 'focus');
  send(1, 'blur');
  expect(log).toEqual(['focus 1', 'blur 1']);
});

test('a report from a handler comes after the reports that wait', () => {
  const { page, log, batch, drain, send } = open();
  page.on['blur 1'] = () => send(1, 'input');
  page.inCommit = () => {
    send(1, 'blur');
    send(2, 'focus');
  };
  batch([style(1)]);
  drain();
  expect(log).toEqual(['commit', 'blur 1', 'focus 2', 'input 1']);
});

test('a handler that throws does not stop the reports after it', () => {
  const { page, log, batch, drain, send } = open();
  page.on['blur 1'] = () => {
    throw new Error('app');
  };
  page.inCommit = () => {
    send(1, 'blur');
    send(2, 'focus');
  };
  batch([style(1)]);
  expect(drain).toThrow('app');
  drain();
  expect(log).toEqual(['commit', 'blur 1', 'focus 2']);
});

test('an event outside a commit first runs what waits, also when that throws', () => {
  for (const type of ['press', 'change']) {
    const { page, log, batch, drain, send } = open();
    page.on['input 1'] = () => {
      throw new Error('app');
    };
    page.inCommit = () => {
      send(1, 'input');
      send(1, 'blur');
    };
    batch([style(1)]);
    // No drain: a job of someone else threw, and the host sends its next event.
    expect(() => send(2, type)).toThrow('app');
    expect(log).toEqual(['commit', 'input 1', 'blur 1', type + ' 2']);
    drain();
    expect(log).toHaveLength(4);
  }
});

test('an event that runs what waits still gives the host its answer', () => {
  const later = createLater();
  vi.stubGlobal('queueMicrotask', () => {});
  const heard: string[] = [];
  const dispatch = deferReports(later, new Map(), (...args: unknown[]) => heard.push(args[4] as string));
  later.enter();
  expect(dispatch(null, null, null, 7, 'input', 0, '', null)).toBe(0);
  expect(dispatch(null, null, null, 7, 'keyup', 0, '', null)).toBe(1);
  later.leave();
  expect(dispatch(null, null, null, 7, 'keydown', 0, '', null)).toBe(3);
  expect(heard).toEqual(['keyup', 'input', 'keydown']);
});

test('a report for a node that the same commit or the next one removed is dropped', () => {
  for (const next of [false, true]) {
    const { page, log, batch, drain, key, sendKey } = open();
    const first = key(1);
    page.inCommit = () => sendKey(first, 'blur');
    if (next) batch([style(1)]);
    batch([
      { op: 'remove', id: 1, parent: null },
      { op: 'destroy', id: 1 },
    ]);
    drain();
    expect(log.filter((entry) => entry !== 'commit')).toEqual([]);
  }
});

test('the focus listener hears null, after the commit, when the focused field is removed', () => {
  const { session, page, log, batch, drain, key, send, sendKey } = open();
  session.setFocusChangeListener((id: number | null) => log.push('focused ' + id));
  send(1, 'focus');
  log.length = 0;
  const first = key(1);
  page.inCommit = () => sendKey(first, 'blur');
  batch([
    { op: 'remove', id: 1, parent: null },
    { op: 'destroy', id: 1 },
  ]);
  drain();
  expect(log).toEqual(['commit', 'focused null']);
  expect(session.activeElementId).toBe(null);
});

test('a field that takes the focus in the same commit is what the focus listener hears', () => {
  const { session, page, log, batch, drain, send } = open();
  session.setFocusChangeListener((id: number | null) => log.push('focused ' + id));
  send(1, 'focus');
  log.length = 0;
  page.inCommit = () => send(2, 'focus');
  batch([
    { op: 'remove', id: 1, parent: null },
    { op: 'destroy', id: 1 },
  ]);
  drain();
  expect(log.filter((entry) => entry.startsWith('focused')).at(-1)).toBe('focused 2');
});

test('a report does not reach a new node that has got the key of the removed one', () => {
  const later = createLater();
  const byKey = new Map([[7, { name: 'old' }]]);
  const heard: string[] = [];
  const dispatch = deferReports(later, byKey, (...args: unknown[]) => heard.push(byKey.get(args[3] as number)!.name));
  const microtasks: (() => void)[] = [];
  vi.stubGlobal('queueMicrotask', (work: () => void) => microtasks.push(work));
  later.enter();
  dispatch(null, null, null, 7, 'blur', 0, '', null);
  byKey.set(7, { name: 'new' });
  later.leave();
  for (const work of microtasks) work();
  expect(heard).toEqual([]);
  dispatch(null, null, null, 7, 'blur', 0, '', null);
  expect(heard).toEqual(['new']);
});

test('a commit without a batch holds its reports back too', () => {
  const { session, page, log, batch, drain, send } = open();
  const commits = {
    direct: () => session.commitDirect(),
    // An imperative write: the commit runs in a microtask.
    microtask: () => {
      session.scheduleDirectCommit();
      drain();
    },
  };
  for (const [name, commit] of Object.entries(commits)) {
    log.length = 0;
    page.inCommit = () => {
      send(1, 'blur');
      log.push('end of ' + name);
    };
    commit();
    drain();
    expect(log).toEqual(['end of ' + name, 'blur 1']);
  }
  // Each `enter` had its `leave`: a later batch still holds its reports back, and they arrive.
  log.length = 0;
  page.inCommit = () => send(2, 'focus');
  batch([style(1)]);
  drain();
  expect(log).toEqual(['commit', 'focus 2']);
});

test('a batch whose writes throw ends once, and later events arrive', () => {
  const { bn, page, log, batch, drain, send } = open();
  const { style: write } = bn;
  bn.style = () => {
    send(1, 'blur');
    throw new Error('host');
  };
  expect(() => batch([style(1)])).toThrow('host');
  expect(log).toEqual([]);
  drain();
  // Without a `leave` this one would wait for ever.
  expect(log).toEqual(['blur 1']);
  bn.style = write;
  send(1, 'focus');
  // With a second `leave` the next commit would not hold its report back.
  page.inCommit = () => send(2, 'focus');
  batch([style(1)]);
  drain();
  expect(log).toEqual(['blur 1', 'focus 1', 'commit', 'focus 2']);
});
