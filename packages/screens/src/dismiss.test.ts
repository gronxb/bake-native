import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const bus = vi.hoisted(() => ({ on: new Map<string, (id: string) => void>() }));
const native = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  pop: vi.fn(),
  reset: vi.fn(),
  preventDismiss: vi.fn(),
  stack: vi.fn(),
}));
vi.mock('@bake-native/core', () => ({
  host: { on: (name: string, fn: (id: string) => void) => (bus.on.set(name, fn), () => bus.on.delete(name)) },
  NativeModuleRegistry: { get: () => native },
}));
const { createScreenHost } = await import('@bake-native/screens');

type Entry = { key: string; preventDismiss?: boolean };
const send = (event: string, id: string) => bus.on.get(`BakeNativeScreen.${event}`)?.(id);
const list = { key: 'list' };
const editor = { key: 'editor', preventDismiss: true };
const free = { key: 'editor' };
let told: string[];
let warn: ReturnType<typeof vi.spyOn>;

/** A stack that shows `screens`, and the native id of the last page it pushed. */
function open(screens: Entry[], heard = true) {
  const stack = createScreenHost(screens.slice(0, 1));
  stack.connect(() => {});
  const update = (next: Entry[]) =>
    stack.update(
      next,
      (key) => told.push(`dismiss ${key}`),
      heard ? (key) => told.push(`prevented ${key}`) : undefined,
    );
  update(screens);
  return { update, id: native.push.mock.calls.at(-1)?.[0] as string };
}

beforeEach(() => {
  told = [];
  for (const call of Object.values(native)) call.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a page without the field is gone when the app hears of the back', () => {
  const { id } = open([list, free]);
  send('entered', id);
  send('popped', id);
  expect(told).toEqual(['dismiss editor']);
});

test('the host knows of a protected page with its push, before a gesture can begin', () => {
  const { id } = open([list, editor]);
  expect(native.preventDismiss.mock.calls).toEqual([[id, true]]);
});

test('the host hears of the protection when it changes, and at no other update', () => {
  const { id, update } = open([list, free]);
  send('entered', id);
  update([list, editor]);
  update([list, { ...editor }]);
  update([list, { key: 'editor', preventDismiss: false }]);
  update([list, free]);
  expect(native.preventDismiss.mock.calls).toEqual([
    [id, true],
    [id, false],
  ]);
});

test('without the field the host gets no additional call', () => {
  const { id, update } = open([list, free]);
  send('entered', id);
  update([list, { ...free }]);
  expect(native.preventDismiss).not.toHaveBeenCalled();
});

test('each try is told once, and the page stays', () => {
  const { id } = open([list, editor]);
  send('entered', id);
  send('prevented', id);
  expect(told).toEqual(['prevented editor']);
  send('prevented', id);
  expect(told).toEqual(['prevented editor', 'prevented editor']);
  expect(native.pop).not.toHaveBeenCalled();
});

test('the app removes a protected page itself, and hears nothing of a late try', () => {
  const { id, update } = open([list, editor]);
  send('entered', id);
  update([list]);
  send('prevented', id);
  send('popped', id);
  send('prevented', id);
  expect(native.pop).toHaveBeenCalledTimes(1);
  expect(told).toEqual([]);
});

test('a late try on a page that is free again is not told', () => {
  const { id, update } = open([list, editor]);
  send('entered', id);
  update([list, free]);
  send('prevented', id);
  expect(told).toEqual([]);
});

test('a page under another one keeps its protection, and only its own try is told', () => {
  const { id, update } = open([list, editor]);
  send('entered', id);
  update([list, editor, { key: 'photo' }]);
  const photo = native.push.mock.calls.at(-1)?.[0] as string;
  send('entered', photo);
  send('prevented', photo);
  expect(told).toEqual([]);
  send('popped', photo);
  send('prevented', id);
  expect(told).toEqual(['dismiss photo', 'prevented editor']);
  expect(native.preventDismiss.mock.calls).toEqual([[id, true]]);
});

test('a page that comes by a replace is protected too, also when the flag changes meanwhile', () => {
  const { id, update } = open([list, { key: 'draft' }]);
  send('entered', id);
  update([list, editor]);
  const next = native.replace.mock.calls[0][0] as string;
  expect(native.preventDismiss.mock.calls).toEqual([[next, true]]);
  update([list, free]);
  expect(native.preventDismiss.mock.calls.at(-1)).toEqual([next, false]);
});

test('the first page belongs to the host, which hears nothing of it', () => {
  open([{ key: 'list', preventDismiss: true }]);
  expect(native.preventDismiss).not.toHaveBeenCalled();
});

test('a tab protects its own page through its own stack', () => {
  const stack = createScreenHost([list], 'home');
  stack.connect(() => {});
  stack.activate(true);
  stack.update([list, editor], () => {});
  const id = native.stack.mock.calls.find(([, action]) => action === 'push')?.[2].key as string;
  expect(native.stack.mock.calls.at(-1)).toEqual(['home', 'preventDismiss', { key: id, template: '', on: true }]);
});

test('development warns once for a protected page when the app does not listen', () => {
  const { update } = open([list, editor], false);
  update([list, free]);
  update([list, editor]);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][0]).toContain('"editor"');
  open([list, editor]);
  expect(warn).toHaveBeenCalledTimes(1);
});
