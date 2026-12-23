import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { HANDLER_POINTER, HANDLER_WHEEL } from './style-keys.js';

// The pointer boundary events as Chromium sends them (Pointer Events 3, UI Events 4.3.3): moving
// from one node to another sends pointerout to the node left, pointerleave to it and each ancestor
// up to the common one (target first), pointerover to the new node, then pointerenter from below
// the common ancestor down to it (ancestors first). pointerenter and pointerleave do not bubble.
//
// Tree:  root
//        └ outer(1)
//            ├ a(2)
//            │  └ a1(3)
//            └ b(4)
function setup(extraTypes: string[] = []) {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const names = new Map<number, string>();
  const listeners = new Map<number, { node: string; type: string }>();
  let nextLid = 1;
  const root = {
    dispatchEvent(lid: number, ev: any) {
      const l = listeners.get(lid)!;
      const target = names.get(ev.target?.id) ?? '?';
      const related = ev.relatedTarget ? names.get(ev.relatedTarget.id) : '-';
      log.push(`${l.type}@${l.node}(target=${target},related=${related})`);
    },
  };
  const elementFn = (id: number) => ({ id });
  const commands: any[] = [];
  const tree: Array<[number, string, number | null]> = [
    [1, 'outer', null],
    [2, 'a', 1],
    [3, 'a1', 2],
    [4, 'b', 1],
  ];
  const types = ['pointerenter', 'pointerleave', 'pointerover', 'pointerout', ...extraTypes];
  for (const [id, name, parent] of tree) {
    names.set(id, name);
    commands.push({ op: 'create', id, type: 'View', props: {} });
    commands.push({ op: 'insert', id, parent });
    for (const type of types) {
      const lid = nextLid++;
      listeners.set(lid, { node: name, type });
      commands.push({ op: 'event', id, type, listener: { id: lid } });
    }
  }
  session.applyBatch({ commands }, root, elementFn);
  const node = (id: number) => session.nodes.get(id).handle;
  const key = (id: number | null) => (id == null ? 0 : bn.key(node(id)));
  const send = (type: string, id: number | null, payload: Record<string, unknown> = {}) =>
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      key(id),
      type,
      0,
      JSON.stringify({ pointerId: 1, pointerType: 'mouse', clientX: 1, clientY: 2, ...payload }),
    );
  const take = () => log.splice(0, log.length);
  const only = (...wanted: string[]) => take().filter((line) => wanted.some((w) => line.startsWith(w + '@')));
  return { bn, session, node, send, take, only, root, elementFn };
}

test('a boundary listener gives its node pointer handlers, so a host reports the pointer over it', () => {
  const { node } = setup();
  for (const id of [1, 2, 3, 4]) assert.ok((node(id).handlers & HANDLER_POINTER) !== 0);
});

test('entering a nested node from outside: over on the target, enter from the outermost ancestor down', () => {
  const { send, take } = setup();
  assert.equal(send('pointerover', 3), 1);
  assert.deepEqual(take(), [
    'pointerover@a1(target=a1,related=-)',
    'pointerover@a(target=a1,related=-)',
    'pointerover@outer(target=a1,related=-)',
    'pointerenter@outer(target=outer,related=-)',
    'pointerenter@a(target=a,related=-)',
    'pointerenter@a1(target=a1,related=-)',
  ]);
});

test('moving to a sibling subtree: out, leave target first up to the common ancestor, over, enter', () => {
  const { send, take } = setup();
  send('pointerover', 3);
  take();
  send('pointerover', 4);
  assert.deepEqual(take(), [
    'pointerout@a1(target=a1,related=b)',
    'pointerout@a(target=a1,related=b)',
    'pointerout@outer(target=a1,related=b)',
    'pointerleave@a1(target=a1,related=b)',
    'pointerleave@a(target=a,related=b)',
    'pointerover@b(target=b,related=a1)',
    'pointerover@outer(target=b,related=a1)',
    'pointerenter@b(target=b,related=a1)',
  ]);
});

test('moving into a child does not leave the parent; moving back out does not re-enter it', () => {
  const { send, only } = setup();
  send('pointerover', 2);
  only();
  send('pointerover', 3);
  assert.deepEqual(only('pointerenter', 'pointerleave'), ['pointerenter@a1(target=a1,related=a)']);
  send('pointerover', 2);
  assert.deepEqual(only('pointerenter', 'pointerleave'), ['pointerleave@a1(target=a1,related=a)']);
});

test('nothing fires while the pointer moves within the same node', () => {
  const { send, take } = setup();
  send('pointerover', 3);
  send('pointermove', 3);
  take();
  assert.equal(send('pointerover', 3, { clientX: 5 }), 1);
  send('pointermove', 3, { clientX: 6 });
  send('pointermove', 3, { clientX: 7 });
  assert.deepEqual(take(), []);
});

test('leaving every node (key 0) sends leave up to the root', () => {
  const { send, only } = setup();
  send('pointerover', 3);
  only();
  send('pointerover', null);
  assert.deepEqual(only('pointerleave', 'pointerenter'), [
    'pointerleave@a1(target=a1,related=-)',
    'pointerleave@a(target=a,related=-)',
    'pointerleave@outer(target=outer,related=-)',
  ]);
});

test('a touch enters before its pointerdown and leaves after its pointerup, with no boundary on move', () => {
  const { session, send, take } = setup();
  // A pointerdown listener so the press itself shows in the order.
  const touch = { pointerType: 'touch', pointerId: 7 };
  send('pointerdown', 3, touch);
  const before = take();
  assert.deepEqual(before.slice(-1), ['pointerenter@a1(target=a1,related=-)']);
  assert.equal(before[0], 'pointerover@a1(target=a1,related=-)');
  // The touch hosts send a contact's moves to the node it pressed (implicit capture).
  send('pointermove', 3, touch);
  assert.deepEqual(take(), []);
  send('pointerup', 3, touch);
  assert.deepEqual(take(), [
    'pointerout@a1(target=a1,related=-)',
    'pointerout@a(target=a1,related=-)',
    'pointerout@outer(target=a1,related=-)',
    'pointerleave@a1(target=a1,related=-)',
    'pointerleave@a(target=a,related=-)',
    'pointerleave@outer(target=outer,related=-)',
  ]);
  void session;
});

test('the boundary events come before the press and after the lift', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log: string[] = [];
  const root = { dispatchEvent: (lid: number) => log.push(['enter', 'down', 'up', 'leave'][lid - 1]) };
  const elementFn = (id: number) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'pointerenter', listener: { id: 1 } },
        { op: 'event', id: 1, type: 'pointerdown', listener: { id: 2 } },
        { op: 'event', id: 1, type: 'pointerup', listener: { id: 3 } },
        { op: 'event', id: 1, type: 'pointerleave', listener: { id: 4 } },
      ],
    },
    root,
    elementFn,
  );
  const k = bn.key(session.nodes.get(1).handle);
  const json = JSON.stringify({ pointerId: 3, pointerType: 'touch' });
  session.dispatchFromNative(root, elementFn, null, k, 'pointerdown', 3, json);
  session.dispatchFromNative(root, elementFn, null, k, 'pointerup', 3, json);
  assert.deepEqual(log, ['enter', 'down', 'up', 'leave']);
});

test('a mouse keeps its hover after pointerup', () => {
  const { send, only } = setup();
  send('pointerover', 4);
  send('pointerdown', 4);
  send('pointerup', 4);
  only('pointerover', 'pointerenter');
  send('pointermove', 4);
  assert.deepEqual(only('pointerleave', 'pointerout'), []);
});

test('while a node captures the pointer, the boundary stays on it; on release it follows the pointer', () => {
  const { session, send, only } = setup();
  send('pointerover', 4);
  send('pointerdown', 4);
  only();
  session.capturedPointers.set(1, 4);
  send('pointerover', 3);
  send('pointermove', 3);
  assert.deepEqual(only('pointerleave', 'pointerenter', 'pointerout', 'pointerover'), []);
  send('pointerup', 3);
  assert.deepEqual(only('pointerleave', 'pointerenter'), [
    'pointerleave@b(target=b,related=a1)',
    'pointerenter@a(target=a,related=b)',
    'pointerenter@a1(target=a1,related=b)',
  ]);
});

test('a removed node under the pointer leaves from its remaining ancestors, never from itself', () => {
  const { session, send, only, root, elementFn } = setup();
  send('pointerover', 3);
  only();
  session.applyBatch({ commands: [{ op: 'remove', id: 2, parent: 1 }] }, root, elementFn);
  send('pointerover', 4);
  assert.deepEqual(only('pointerleave', 'pointerenter', 'pointerout'), ['pointerenter@b(target=b,related=-)']);
});

test('a removed node and its removed ancestors get no event; the ones still in the tree are left', () => {
  const { session, send, only, root, elementFn } = setup();
  send('pointerover', 3);
  only();
  session.applyBatch({ commands: [{ op: 'remove', id: 2, parent: 1 }] }, root, elementFn);
  send('pointerover', null);
  assert.deepEqual(only('pointerleave', 'pointerenter', 'pointerout'), ['pointerleave@outer(target=outer,related=-)']);
});

test('a wheel bubbles from the node the host sends it to, and preventDefault() reaches the host', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const heard: string[] = [];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      heard.push(`${lid}:${ev.deltaY}:${ev.cancelable}`);
      if (lid === 2) ev.preventDefault();
    },
  };
  const elementFn = (id: number) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'create', id: 2, type: 'View', props: {} },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'event', id: 2, type: 'wheel', listener: { id: 1 } },
        { op: 'event', id: 1, type: 'wheel', listener: { id: 2 } },
      ],
    },
    root,
    elementFn,
  );
  const inner = session.nodes.get(2).handle;
  assert.ok((inner.handlers & HANDLER_WHEEL) !== 0, 'a wheel listener gives its node the wheel handler');
  assert.equal(inner.handlers & HANDLER_POINTER, 0, 'and no pointer handler');
  const json = JSON.stringify({ deltaX: 0, deltaY: 40, deltaMode: 0, cancelable: true });
  assert.equal(session.dispatchFromNative(root, elementFn, null, bn.key(inner), 'wheel', 0, json), 3);
  assert.deepEqual(heard, ['1:40:true', '2:40:true']);
});

test('capture retargets move and up to the parent, then releases the pointer', () => {
  const { session, send, only } = setup(['pointermove', 'pointerup']);
  session.capturedPointers.set(5, 2);
  for (const type of ['pointermove', 'pointerup', 'pointermove']) send(type, 3, { pointerId: 5 });
  assert.deepEqual(
    only('pointermove', 'pointerup').filter((line) => line.includes('@a(')),
    ['pointermove@a(target=a,related=-)', 'pointerup@a(target=a,related=-)', 'pointermove@a(target=a1,related=-)'],
  );
});
