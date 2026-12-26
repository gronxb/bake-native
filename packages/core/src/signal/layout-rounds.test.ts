// The rounds of the Resize Observer specification for `onLayout`: "gather active observations at depth" and
// "deliver resize loop error".
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { LAYOUT_LOOP } from './layout-events.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';

let frames: Array<() => void> = [];
let errors: unknown[][] = [];

beforeEach(() => {
  frames = [];
  errors = [];
  vi.stubGlobal('requestAnimationFrame', (work: () => void) => frames.push(work));
  vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A new task: every microtask of the one before has run. */
const task = () => new Promise((resolve) => setImmediate(resolve));
async function frame() {
  for (const work of frames.splice(0)) work();
  await task();
}

// Where a handler that never settles stops, so that a loop without a pause fails instead of hanging.
const END = 2000;

/**
 * Nested boxes 1 > 2 > 3 with a listener on each node in `observed`. `heights` is the layout. `counts`: a host that
 * says how many observed boxes have changed, as the core does.
 */
function page(observed: number[], onLayout: (id: number, height: number) => void = () => {}, counts = false) {
  const bn: any = createMockHost();
  const session: any = createSignalSession(bn);
  const heights: Record<number, number> = { 1: 30, 2: 20, 3: 10 };
  const calls: string[] = [];
  const tops: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  const told: string[] = [];
  let reads = 0;
  let changes = 0;
  const layOut = (next: Record<number, number>) => {
    changes += observed.filter((id) => next[id] !== undefined && next[id] !== heights[id]).length;
    Object.assign(heights, next);
  };
  if (counts) bn.layoutChanges = () => changes;
  bn.rect = (handle: unknown) => {
    reads += 1;
    const id = [1, 2, 3].find((n) => session.getHandle(n) === handle)!;
    return { x: 0, y: tops[id], width: 100, height: heights[id] };
  };
  const element = (id: number) => ({ id });
  const root = {
    dispatchEvent(id: number, event: any) {
      calls.push(`${id}:${event.height}`);
      told.push(`${id}:${event.y}`);
      onLayout(id, event.height);
    },
  };
  const apply = (commands: object[]) => session.applyBatch({ commands }, root, element);
  let text = 0;
  return {
    session,
    calls,
    mount: () =>
      apply([
        ...[1, 2, 3].flatMap((id) => [
          { op: 'create', id, type: 'View', props: {} },
          { op: 'insert', id, parent: id === 1 ? null : id - 1 },
        ]),
        ...observed.map((id) => ({ op: 'event', id, type: 'layout', listener: { id } })),
      ]),
    /** A commit of JavaScript after which the boxes have these heights. */
    commit(next: Record<number, number>) {
      layOut(next);
      apply([{ op: 'update', id: 1, props: { title: String(++text) } }]);
    },
    /** A commit of JavaScript that adds a listener and changes no box. */
    observe: (id: number) => apply([{ op: 'event', id, type: 'layout', listener: { id } }]),
    /** A commit of the host. `tell`: its `layout` event. */
    hostCommit: layOut,
    /** A direct transform or a scroll: the box moves, but no layout changes, so the host counts nothing. */
    move(id: number, y: number) {
      tops[id] = y;
    },
    /** Where the listeners were told each box is. */
    tops: () => told.splice(0),
    tell: () => session.dispatchFromNative(root, element, null, 0, 'layout'),
    taken: () => calls.splice(0),
    /** How many boxes were read since the last question. */
    reads: () => [reads, (reads = 0)][0],
  };
}

for (const id of [1, 3]) {
  test(`node ${id} grows its own box on every call: one call and one error per frame`, async () => {
    const p = page([1, 3], (told, height) => {
      if (told === id && height < END) p.commit({ [id]: height + 1 });
    });
    p.mount();
    await task();
    // Node 3 is deeper than node 1, which the first round told too. So one more round is allowed for it.
    assert.deepEqual(p.taken(), id === 1 ? ['1:30', '3:10'] : ['1:30', '3:10', '3:11']);
    assert.deepEqual(errors, [[LAYOUT_LOOP]]);
    for (let n = 1; n <= 3; n++) {
      await frame();
      assert.deepEqual(p.taken(), [`${id}:${(id === 1 ? 30 : 11) + n}`]);
      assert.equal(errors.length, n + 1);
    }
    p.session.dispose();
  });
}

test('the host makes the box grow on every call: one call and one error per frame', async () => {
  const p = page([1], (_, height) => p.hostCommit({ 1: height + 1 }));
  p.mount();
  await task();
  // iOS and Android send the event of a commit inside a call when that call has ended.
  p.tell();
  p.tell();
  await task();
  assert.deepEqual(p.taken(), ['1:30']);
  assert.equal(errors.length, 1);
  await frame();
  p.tell();
  assert.deepEqual(p.taken(), ['1:31']);
  assert.equal(errors.length, 2);
  p.session.dispose();
});

test('the host sends the event of a commit in a handler at the end of the call: the second reading stops the loop', async () => {
  // As the hosts do it: nothing reaches JavaScript during the call, and right after it the event comes, again and again
  // while there is a new commit. JavaScript itself commits nothing, so only reading the boxes shows the change.
  let waits = false;
  const p = page([1], (_, height) => {
    if (height >= END) return;
    p.hostCommit({ 1: height + 1 });
    waits = true;
  });
  const endOfCall = async () => {
    while (waits) {
      waits = false;
      p.tell();
      await task();
    }
  };
  p.mount();
  await task();
  await endOfCall();
  assert.deepEqual(p.taken(), ['1:30']);
  await frame();
  await endOfCall();
  assert.deepEqual(p.taken(), ['1:31']);
  assert.equal(errors.length, 2);
  p.session.dispose();
});

test('a handler that commits after an `await` runs once per frame and lets tasks run', async () => {
  const p = page([1], async (_, height) => {
    if (height >= END) return;
    await Promise.resolve();
    p.commit({ 1: height + 1 });
  });
  p.mount();
  await task();
  assert.deepEqual(p.taken(), ['1:30']);
  assert.equal(errors.length, 1);
  await frame();
  assert.deepEqual(p.taken(), ['1:31']);
  assert.equal(errors.length, 2);
  p.session.dispose();
});

test('a handler changes a deeper box: told in the same frame, without an error', async () => {
  const p = page([1, 2, 3], (id) => {
    if (id === 1) p.commit({ 2: 21 });
    if (id === 2) p.commit({ 3: 11 });
  });
  p.mount();
  await task();
  // The first round tells every box as it was read before the first handler.
  assert.deepEqual(p.taken(), ['1:30', '2:20', '3:10', '2:21', '3:11']);
  assert.deepEqual(errors, []);
  p.session.dispose();
});

test('a page at rest: the held-back call asks for its own frame and gets the newest box', async () => {
  let grow = false;
  const p = page([1, 3], (id) => {
    if (id === 3 && grow) p.commit({ 1: 31 });
  });
  p.mount();
  await task();
  await frame();
  p.taken();
  grow = true;
  p.hostCommit({ 3: 11 });
  p.tell();
  grow = false;
  await task();
  assert.deepEqual(p.taken(), ['3:11']);
  assert.equal(errors.length, 1);
  assert.equal(frames.length, 1, 'asked for a frame, nothing else will come');
  p.hostCommit({ 1: 44 });
  await frame();
  assert.deepEqual(p.taken(), ['1:44']);
  assert.equal(errors.length, 1);
  await frame();
  assert.equal(frames.length, 0, 'at rest again');
  p.session.dispose();
});

test('a held-back box that is back at the told size gives no call', async () => {
  const p = page([1, 3], (id) => {
    if (id === 3) p.commit({ 1: 99 });
  });
  p.mount();
  await task();
  p.taken();
  p.hostCommit({ 1: 30 });
  await frame();
  assert.deepEqual(p.taken(), []);
  p.session.dispose();
});

test('a root that closes before the frame gives no call and no error', async () => {
  const p = page([1], (_, height) => {
    if (height < END) p.commit({ 1: height + 1 });
  });
  p.mount();
  await task();
  p.taken();
  errors.length = 0;
  p.session.dispose();
  await frame();
  assert.deepEqual(p.taken(), []);
  assert.deepEqual(errors, []);
  assert.equal(frames.length, 0);
});

test('two commits from separate tasks in one frame, deep first: no error, and the parent gets its last size', async () => {
  const p = page([1, 3]);
  p.mount();
  await task();
  await frame();
  p.taken();
  p.commit({ 3: 11 });
  await task();
  assert.deepEqual(p.taken(), ['3:11']);
  p.commit({ 1: 31 });
  await task();
  p.commit({ 1: 32 });
  await task();
  assert.deepEqual(p.taken(), []);
  await frame();
  assert.deepEqual(p.taken(), ['1:32']);
  assert.deepEqual(errors, []);
  p.session.dispose();
});

test('a separate task changes a deeper box and its parent: only the parent waits, without an error', async () => {
  const p = page([1, 2, 3]);
  p.mount();
  await task();
  await frame();
  p.taken();
  p.commit({ 2: 21 });
  await task();
  p.commit({ 1: 31, 3: 11 });
  await task();
  assert.deepEqual(p.taken(), ['2:21', '3:11']);
  await frame();
  assert.deepEqual(p.taken(), ['1:31']);
  assert.deepEqual(errors, []);
  p.session.dispose();
});

for (const first of ['tick', 'frame callback']) {
  for (const commits of [false, true]) {
    test(`a transition, ${first} first, handler ${commits ? 'commits' : 'commits nothing'}: one call per frame, no error`, async () => {
      // The page's own frame callback runs in every frame, as in an animation of the app.
      const p = page([1, 3], (id) => {
        if (id === 3 && commits) p.commit({});
      });
      p.mount();
      await task();
      await frame();
      await frame();
      p.taken();
      for (let n = 1; n <= 5; n++) {
        const tick = async () => {
          p.hostCommit({ 3: 10 + n });
          p.tell();
          await task();
        };
        if (first === 'tick') await tick();
        await frame();
        if (first !== 'tick') await tick();
        assert.deepEqual(p.taken(), [`3:${10 + n}`]);
        assert.equal(frames.length, 0, 'no frame callback of our own');
      }
      assert.deepEqual(errors, []);
      p.session.dispose();
    });
  }
}

test('no listener, or no changed box: no frame callback', async () => {
  for (const observed of [[], [1]]) {
    const p = page(observed);
    p.mount();
    await task();
    await frame();
    assert.equal(frames.length, 0);
    p.commit({ 2: 25 });
    await task();
    assert.equal(frames.length, 0);
    p.session.dispose();
  }
});

test('a listener that throws is not a loop: it is tried again after the next commit', async () => {
  let fails = true;
  const p = page([1], () => {
    if (fails) throw new Error('listener');
  });
  p.mount();
  await task();
  assert.deepEqual(p.taken(), ['1:30']);
  assert.deepEqual(errors, []);
  await frame();
  fails = false;
  p.commit({});
  await task();
  assert.deepEqual(p.taken(), ['1:30']);
  p.session.dispose();
});

// A host that counts the changes of observed boxes. After a round the boxes are read again only when there is a reason.

test('counting host: the boxes of a round are read once', async () => {
  const p = page([1, 2, 3], () => {}, true);
  p.mount();
  await task();
  assert.equal(p.taken().length, 3);
  assert.equal(p.reads(), 3);
  p.hostCommit({ 1: 31, 2: 21, 3: 11 });
  p.tell();
  assert.deepEqual(p.taken(), ['1:31', '2:21', '3:11']);
  assert.equal(p.reads(), 3);
  p.session.dispose();
});

test('counting host: a handler that makes the host commit again and again runs once per frame', async () => {
  const p = page([1], (_, height) => height < END && p.hostCommit({ 1: height + 1 }), true);
  p.mount();
  await task();
  for (let n = 0; n < 3; n++) {
    // The event at the end of the call.
    p.tell();
    await task();
    assert.deepEqual(p.taken(), [`1:${30 + n}`]);
    assert.equal(errors.length, n + 1);
    await frame();
  }
  p.session.dispose();
});

test('counting host: a handler that commits runs once per frame, a deeper box is told in the same frame', async () => {
  const p = page([1, 3], (id, height) => id === 1 && height < END && p.commit({ 1: height + 1, 3: height }), true);
  p.mount();
  await task();
  assert.deepEqual(p.taken(), ['1:30', '3:10', '3:30']);
  assert.deepEqual(errors, [[LAYOUT_LOOP]]);
  await frame();
  assert.deepEqual(p.taken(), ['1:31', '3:31']);
  assert.equal(errors.length, 2);
  p.session.dispose();
});

test('counting host: a handler makes the host commit and then throws: the boxes are still read again', async () => {
  const p = page(
    [1, 3],
    (id) => {
      if (id !== 1) return;
      p.hostCommit({ 3: 11 });
      throw new Error('listener');
    },
    true,
  );
  p.mount();
  await task();
  assert.deepEqual(p.taken(), ['1:30', '3:10', '3:11']);
  p.session.dispose();
});

test('counting host: a change from before the round is no reason to read again', async () => {
  const p = page([1, 3], () => {}, true);
  p.mount();
  await task();
  await frame();
  p.taken();
  p.reads();
  p.hostCommit({ 1: 31 });
  // JavaScript hears of it from its own commit, before the event of the host.
  p.commit({});
  await task();
  p.tell();
  assert.deepEqual(p.taken(), ['1:31']);
  assert.equal(p.reads(), 4, 'one reading for the commit, one for the event');
  p.session.dispose();
});

for (const observed of [
  [1, 3],
  [3, 1],
]) {
  test(`counting host: a handler only moves another box, listeners added as ${observed}: no call for it in this round`, async () => {
    let moves = false;
    const p = page(observed, (id) => id === 1 && moves && p.move(3, 5), true);
    p.mount();
    await task();
    await frame();
    p.tops();
    moves = true;
    p.hostCommit({ 1: 31 });
    p.tell();
    await task();
    assert.deepEqual(p.tops(), ['1:0']);
    // The next round tells the place it has by then.
    await frame();
    p.commit({});
    await task();
    assert.deepEqual(p.tops(), ['3:5']);
    p.session.dispose();
  });
}

test('counting host: a listener that a handler adds is told in the same frame', async () => {
  let add = true;
  const p = page([1], () => add && ((add = false), p.observe(3)), true);
  p.mount();
  await task();
  assert.deepEqual(p.taken(), ['1:30', '3:10']);
  assert.deepEqual(errors, []);
  p.session.dispose();
});
