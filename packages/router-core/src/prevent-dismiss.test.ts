import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { createRouter, route, tab, tabs } from './history.js';

const component = () => null;
const home = route('/', { component });
const note = route('/note', { component });
const inbox = route('/inbox', { component });
const flags = (list) => list.map((screen) => screen.preventDismiss === true);

afterEach(() => vi.restoreAllMocks());

test('only the visit that asks is held, and only until it lets go', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  router.push('/note');
  const [, first, second] = router.read();
  const free = router.preventDismiss(second.key, () => {});
  expect(flags(router.read())).toEqual([false, false, true]);
  router.preventDismiss(first.key, () => {});
  expect(flags(router.read())).toEqual([false, true, true]);
  free();
  expect(flags(router.read())).toEqual([false, true, false]);
});

test('a visit with two guards stays held until both let go, and each hears of a try', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  const { key } = router.read()[1];
  const heard: string[] = [];
  const freeText = router.preventDismiss(key, () => heard.push('text'));
  const freeUpload = router.preventDismiss(key, () => heard.push('upload'));
  router.dismissPrevented(key);
  expect(heard).toEqual(['text', 'upload']);
  freeText();
  expect(flags(router.read())).toEqual([false, true]);
  router.dismissPrevented(key);
  expect(heard).toEqual(['text', 'upload', 'upload']);
  freeUpload();
  expect(flags(router.read())).toEqual([false, false]);
  router.dismissPrevented(key);
  expect(heard).toHaveLength(3);
});

test('the app itself still removes a held visit, and a late call of it changes nothing', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  const { key } = router.read()[1];
  const heard = vi.fn();
  const free = router.preventDismiss(key, heard);
  router.back();
  const after = router.read();
  assert.equal(after.length, 1);
  const publish = vi.fn();
  const disconnect = router.connect(publish);
  publish.mockClear();
  free();
  router.dismissPrevented(key);
  assert.equal(router.read(), after);
  expect(publish).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  disconnect();
});

test('the provider hears of the change at once, and selected state stays the same', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  const route = router.select((state) => state.current)();
  const publish = vi.fn();
  const listener = vi.fn();
  const disconnect = router.connect(publish);
  router.subscribe(listener);
  publish.mockClear();
  router.preventDismiss(router.read()[1].key, () => {});
  expect(publish.mock.calls.map(([screens]) => flags(screens))).toEqual([[false, true]]);
  expect(listener).not.toHaveBeenCalled();
  assert.equal(router.select((state) => state.current)(), route);
  disconnect();
});

test('a visit in a tab that is not selected keeps its guard', () => {
  const router = createRouter([
    tabs([
      tab('home', { title: 'Home', icon: 'home', routes: [home, note] }),
      tab('inbox', { title: 'Inbox', icon: 'inbox', routes: [inbox] }),
    ]),
  ]);
  router.push('/note');
  const { key } = router.read()[1];
  router.switchTab('inbox');
  const heard = vi.fn();
  const free = router.preventDismiss(key, heard);
  const held = () => router.layout()!.stacks.map((stack) => flags(stack.screens));
  expect(held()).toEqual([[false, true], [false]]);
  router.dismissPrevented(key);
  expect(heard).toHaveBeenCalledTimes(1);
  router.switchTab('home');
  expect(flags(router.read())).toEqual([false, true]);
  free();
  expect(held()).toEqual([[false, false], [false]]);
});

test('a guard that lets go while the others are told is not told, and one that comes then waits for the next try', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  const { key } = router.read()[1];
  const heard: string[] = [];
  let freeSecond = () => {};
  const freeFirst = router.preventDismiss(key, () => {
    heard.push('first');
    freeFirst();
    freeSecond();
    router.preventDismiss(key, () => heard.push('new'));
  });
  freeSecond = router.preventDismiss(key, () => heard.push('second'));
  router.dismissPrevented(key);
  expect(heard).toEqual(['first']);
  router.dismissPrevented(key);
  expect(heard).toEqual(['first', 'new']);
});

test('a guard that goes back at once ends the try, and the other guards of the screen that left are not told', () => {
  const router = createRouter([home, note]);
  router.push('/note');
  const { key } = router.read()[1];
  const heard: string[] = [];
  router.preventDismiss(key, () => {
    heard.push('first');
    router.back();
  });
  router.preventDismiss(key, () => heard.push('second'));
  router.dismissPrevented(key);
  expect(heard).toEqual(['first']);
  expect(router.read()).toHaveLength(1);
});

test('what the router publishes about a held screen can be cloned and holds no guard', () => {
  const router = createRouter([home, note]);
  router.push('/note', { params: {}, search: { draft: '1' } });
  router.preventDismiss(router.read()[1].key, () => {});
  const state = router.select()();
  assert.deepEqual(structuredClone(state), state);
  expect(Object.keys(state.current).sort()).toEqual(['group', 'key', 'name', 'params', 'path', 'search']);
});
