import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const native = vi.hoisted(() => ({ stack: vi.fn() }));
vi.mock('@bake-native/core', () => ({
  host: { on: () => () => {} },
  NativeModuleRegistry: { get: () => native },
}));

const { createScreenHost } = await import('@bake-native/screens');

let frames: Map<number, () => void>;
let answer: false | undefined;

beforeEach(() => {
  let id = 0;
  frames = new Map();
  answer = false;
  native.stack.mockReset();
  native.stack.mockImplementation((_tab: string, action: string) => (action === 'activate' ? answer : undefined));
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    frames.set(++id, run);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
});
afterEach(() => vi.unstubAllGlobals());

function frame() {
  const due = [...frames.values()];
  frames.clear();
  for (const run of due) run();
}
const activations = () => native.stack.mock.calls.filter(([, action]) => action === 'activate').length;

/** A tab whose native side is busy, because the host is running a Fragment transaction. */
function busyTab() {
  const tab = createScreenHost([{ key: 'home' }] as never, 'home');
  const disconnect = tab.connect(() => {}) as () => void;
  tab.activate(true);
  frame();
  expect(activations()).toBe(2);
  return { tab, disconnect };
}

test('a tab asks again once per frame until the native side takes it', () => {
  busyTab();
  frame();
  expect(activations()).toBe(3);
  answer = undefined;
  frame();
  frame();
  expect(activations()).toBe(4);
  expect(frames.size).toBe(0);
});

test('a tab that is no longer selected stops asking', () => {
  const { tab } = busyTab();
  tab.activate(false);
  expect(frames.size).toBe(0);
  frame();
  expect(activations()).toBe(2);
});

test('a tab that is unmounted stops asking', () => {
  const { disconnect } = busyTab();
  disconnect();
  expect(frames.size).toBe(0);
  frame();
  expect(activations()).toBe(2);
});
