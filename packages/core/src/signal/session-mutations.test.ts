import { expect, test, vi } from 'vitest';
import { createDirectMutations } from './direct-mutations.js';
import { createElementCommands } from './element-commands.js';

test('direct text writes share the session node cache and dirty only changed text', () => {
  const node = { id: 4, handle: 12, textValue: 'a', destroyed: false };
  const text = vi.fn();
  const markDirty = vi.fn();
  const direct = createDirectMutations({
    bn: { text },
    nodes: new Map([[node.id, node]]),
    scheduler: { markDirty },
    subtrees: {},
    applySimpleStyleDirect: vi.fn(),
    isLeafTextContainer: vi.fn(),
    syncParentLeafText: vi.fn(),
  });
  const record = {};
  const { commitTextUpdate } = direct.api.hostMutations;
  expect(commitTextUpdate(4, 'b', record)).toBe(1);
  expect(commitTextUpdate(4, 'b', record)).toBe(2);
  node.destroyed = true;
  expect(commitTextUpdate(4, 'c', record)).toBe(0);
  expect(text.mock.calls).toEqual([[12, 'b']]);
  expect(markDirty).toHaveBeenCalledTimes(1);
});

test('imperative commands use live handles and keep keyed stylesheets per session', () => {
  const opacity = vi.fn();
  const stylesheet = vi.fn();
  const scheduleDirectCommit = vi.fn();
  const nodes = new Map([[1, { handle: 7 }]]);
  const session = () =>
    createElementCommands({
      bn: { opacity, stylesheet },
      nodes,
      byKey: new Map(),
      rootHandle: 3,
      scheduleDirectCommit,
    });
  const commands = session();
  expect(commands.setOpacityDirect(1, 0.5)).toBe(true);
  nodes.delete(1);
  expect(commands.setOpacityDirect(1, 1)).toBe(false);
  expect(opacity.mock.calls).toEqual([[7, 0.5]]);
  expect(scheduleDirectCommit).toHaveBeenCalledTimes(1);
  commands.addStylesheet('.a {}', 'theme');
  session().addStylesheet('', 'theme');
  commands.addStylesheet('', 'theme');
  expect(stylesheet.mock.calls).toEqual([
    ['.a {}', 'theme'],
    ['', 'theme'],
  ]);
});

test('a non-translation transform writes the full matrix and schedules a commit', () => {
  const transform = vi.fn();
  const scheduleDirectCommit = vi.fn();
  const commands = createElementCommands({
    bn: { transform },
    nodes: new Map([[2, { handle: 17 }]]),
    byKey: new Map(),
    scheduleDirectCommit,
  });
  expect(commands.setTransformDirect(2, [{ translateX: 4 }, { translateY: 7 }, { scaleX: 2 }, { scaleY: 3 }])).toBe(
    true,
  );
  expect(transform.mock.calls).toEqual([[17, 2, 0, 0, 3, 4, 7]]);
  expect(scheduleDirectCommit).toHaveBeenCalledTimes(1);
});

test('a scroll that waits in the core always gets a commit, and any other one gets none', () => {
  // `undefined` is the answer of a library that is older than the bundle.
  for (const [answer, commits] of [
    [true, 1],
    [false, 0],
    [undefined, 0],
  ]) {
    const scrollTo = vi.fn(() => answer);
    const scheduleDirectCommit = vi.fn();
    const commands = createElementCommands({
      bn: { scrollTo },
      nodes: new Map([[1, { handle: 7 }]]),
      byKey: new Map(),
      scheduleDirectCommit,
    });
    commands.scrollTo(1, 0, 40, true);
    expect(scrollTo.mock.calls).toEqual([[7, 0, 40, true]]);
    expect(scheduleDirectCommit, String(answer)).toHaveBeenCalledTimes(commits);
  }
});
