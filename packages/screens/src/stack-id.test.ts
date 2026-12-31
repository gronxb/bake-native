import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const registry = vi.hoisted(() => ({
  native: { stack: () => undefined, reset: () => undefined } as object | undefined,
}));
vi.mock('@bake-native/core', () => ({
  host: { on: () => () => {} },
  NativeModuleRegistry: { get: () => registry.native },
}));
const { createScreenHost } = await import('@bake-native/screens');

const native = registry.native;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('cancelAnimationFrame', () => {});
  registry.native = native;
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
const unmounts: (() => void)[] = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Mounts a stack as a renderer does, and gives what it calls at the unmount. */
function mount(stackId?: string, stack = createScreenHost([{ key: 'home' }], stackId)) {
  const unmount = stack.connect(() => {}) ?? (() => {});
  unmounts.push(unmount);
  return () => {
    unmounts.splice(unmounts.indexOf(unmount), 1);
    unmount();
  };
}
const settle = () => vi.advanceTimersByTime(5000);

test('two mounted stacks with one stackId are an error that names the id and the way out', () => {
  mount('main');
  mount('main');
  settle();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0][0]).toContain('"main"');
  expect(error.mock.calls[0][0]).toContain('Give each stack a stackId of its own');
});

test('a third stack with the same stackId is told too', () => {
  mount('main');
  mount('main');
  settle();
  mount('main');
  settle();
  expect(error).toHaveBeenCalledTimes(2);
});

test('two mounted stacks without a stackId are an error, as a ScreenStack inside a RouterProvider is', () => {
  mount();
  mount();
  settle();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0][0]).toContain('have no stackId');
  expect(error.mock.calls[0][0]).toContain('RouterProvider');
});

test('one stack without a stackId says nothing, also after a remount', () => {
  mount()();
  mount();
  settle();
  expect(error).not.toHaveBeenCalled();
});

test('stacks with different ids say nothing', () => {
  mount('home');
  mount('search');
  settle();
  expect(error).not.toHaveBeenCalled();
});

test('a remount says nothing, whichever stack goes first', () => {
  const first = mount('main');
  first();
  const second = mount('main');
  settle();
  // A hot reload can mount the new stack before it removes the old one.
  const third = mount('main');
  second();
  settle();
  // Two reloads in a row: the third stack never met the fifth.
  const fourth = mount('main');
  vi.advanceTimersByTime(600);
  third();
  mount('main');
  vi.advanceTimersByTime(600);
  fourth();
  settle();
  expect(error).not.toHaveBeenCalled();
});

test('strict mode connects one stack twice and says nothing', () => {
  const stack = createScreenHost([{ key: 'home' }], 'main');
  mount('main', stack)();
  mount('main', stack);
  settle();
  expect(error).not.toHaveBeenCalled();
});

test('a stack that was unmounted before the check says nothing', () => {
  mount('main');
  mount('main')();
  settle();
  expect(error).not.toHaveBeenCalled();
});

test('without native screens an id can be used twice, as in two roots of one web page', () => {
  registry.native = undefined;
  mount('main');
  mount('main');
  settle();
  expect(error).not.toHaveBeenCalled();
});

/** The host's part: which stacks are active, and which of them it finds beside another one. */
function activeStacks(answers: Record<string, string | false>) {
  const active = new Set<string>();
  registry.native = {
    stack: (id: string, action: string) => {
      if (action === 'activate') active.add(id);
      if (action === 'deactivate' || action === 'reset') active.delete(id);
      if (action !== 'beside') return undefined;
      const other = answers[id];
      return active.has(id) && other && active.has(other) ? other : false;
    },
  };
  return (id: string) => {
    const stack = createScreenHost([{ key: 'home' }], id);
    mount(id, stack);
    return stack;
  };
}
const endOfCommit = () => Promise.resolve();

test('two active stacks beside each other are one error at the end of the commit, with the way out', async () => {
  const add = activeStacks({ list: 'detail', detail: 'list' });
  add('list').activate(true);
  add('detail').activate(true);
  expect(error).not.toHaveBeenCalled();
  await endOfCommit();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error.mock.calls[0][0]).toContain('"list" and "detail"');
  expect(error.mock.calls[0][0]).toContain('active={false}');
  expect(error.mock.calls[0][0]).toContain('use one stack');
});

test('a tab that turns active before the last one is inactive says nothing', async () => {
  const add = activeStacks({ first: 'second', second: 'first' });
  const first = add('first');
  first.activate(true);
  await endOfCommit();
  add('second').activate(true);
  first.activate(false);
  await endOfCommit();
  expect(error).not.toHaveBeenCalled();
});

test('a stack in a page of another one says nothing', async () => {
  const add = activeStacks({ outer: false, inner: false });
  add('outer').activate(true);
  add('inner').activate(true);
  await endOfCommit();
  expect(error).not.toHaveBeenCalled();
});
