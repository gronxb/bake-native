import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { registerWebModule } from '@bake-native/core';
import { createScreenHost, postponeEnterTransition } from '@bake-native/screens';
import { createRouter, group, route, setScreenGroup, tab, tabs } from './history.js';

const component = () => null;
const home = route('/', { component });
const detail = route('/detail/$id', { component });
const inbox = route('/inbox', { component });
const mail = route('/mail', { component });
const items = () =>
  tabs([
    tab('home', { title: 'Home', icon: 'home', routes: [home, detail] }),
    tab('inbox', { title: 'Inbox', icon: 'inbox', routes: [inbox, mail] }),
  ]);

test('tabs mount lazily, preserve visits and reselect only pops the active stack', () => {
  const router = createRouter([items()]);
  const state = router.select();
  assert.equal(state().activeTab, 'home');
  assert.equal(router.layout().stacks.length, 1);
  router.push('/detail/$id', { params: { id: '42' } });
  const first = state().current;
  router.switchTab('inbox');
  assert.equal(state().canGoBack, false);
  router.push('/mail');
  const second = state().current;
  router.switchTab('home');
  assert.equal(state().current, first);
  router.switchTab('home');
  assert.equal(state().current.path, '/');
  router.switchTab('inbox');
  assert.equal(state().current, second);
  router.dismiss(first.key);
  assert.equal(state().current, second);
  router.back();
  assert.equal(state().current.path, '/inbox');
  assert.throws(() => router.switchTab('missing'), RangeError);
});

test('inactive dismissals never pop the selected tab and a group change drops all stacks', () => {
  const router = createRouter([group('member', [items()]), group('guest', [route('/login', { component })])]);
  const disconnect = router.connect(() => {});
  try {
    router.push('/detail/$id', { params: { id: '1' } });
    const key = router.select()().current.key;
    router.switchTab('inbox');
    router.push('/mail');
    router.dismiss(key);
    assert.equal(router.select()().current.path, '/mail');
    router.switchTab('home');
    assert.equal(router.canGoBack(), false);
    setScreenGroup('guest');
    assert.equal(router.select()().activeTab, null);
    assert.equal(router.layout(), null);
    setScreenGroup('member');
    assert.equal(router.layout().stacks.length, 1);
    assert.equal(router.read().length, 1);
  } finally {
    disconnect();
  }
});

test('reject unknown destinations, duplicate tab ids and empty tabs', () => {
  assert.throws(() => tabs([]));
  const item = tab('home', { title: 'Home', icon: 'home', routes: [home] });
  assert.throws(() => tabs([item, item]));
  const router = createRouter([items()]);
  assert.throws(() => router.push('/mail'), /switchTab/);
  assert.equal(router.select()().current.path, '/');
});

test('chained group options preserve tabs and recovery from notFound initializes the selected tab', () => {
  const member = group('member', [items()]).default().bake(false);
  assert.equal(createRouter([member]).select()().activeTab, 'home');
  const descriptor = items();
  const previous = Object.getOwnPropertyDescriptor(globalThis, '__bnScreen');
  try {
    Object.defineProperty(globalThis, '__bnScreen', { configurable: true, value: '/missing' });
    const router = createRouter([descriptor], { notFound: component });
    assert.equal(router.select()().activeTab, null);
    router.reset('/inbox');
    assert.equal(router.select()().activeTab, 'inbox');
    router.switchTab('home');
    assert.equal(router.select()().current.path, '/');
  } finally {
    if (previous) Object.defineProperty(globalThis, '__bnScreen', previous);
    else Reflect.deleteProperty(globalThis, '__bnScreen');
  }
});

test('switching between groups with matching tab names creates new native hosts', () => {
  const guest = tabs([tab('home', { title: 'Guest', icon: 'home', routes: [route('/login', { component })] })]);
  const router = createRouter([group('member', [items()]), group('guest', [guest])]);
  const disconnect = router.connect(() => {});
  try {
    const original = router.layout().stacks[0].stackId;
    router.push('/detail/$id', { params: { id: 'secret' } });
    assert.equal(router.layout().stacks[0].stackId, original);
    setScreenGroup('guest');
    assert.notEqual(router.layout().stacks[0].stackId, original);
    setScreenGroup('member');
    assert.notEqual(router.layout().stacks[0].stackId, original);
  } finally {
    disconnect();
  }
});

test('a delayed image releases the original tab even when a different tab pushed', () => {
  const stack = vi.fn(() => true);
  registerWebModule('BakeNativeScreen', { stack });
  const router = createRouter([items()]);
  const a = createScreenHost(router.read(), 'home');
  const stopA = a.connect(() => {});
  a.activate(true);
  router.push('/detail/$id', { params: { id: '1' } });
  a.update(router.read(), router.dismiss);
  const release = postponeEnterTransition();
  a.activate(false);
  router.switchTab('inbox');
  const b = createScreenHost(router.read(), 'inbox');
  const stopB = b.connect(() => {});
  try {
    b.activate(true);
    router.push('/mail');
    b.update(router.read(), router.dismiss);
    release();
    assert.deepEqual(stack.mock.calls.at(-1)?.slice(0, 2), ['home', 'startPostponedEnterTransition']);
  } finally {
    stopA?.();
    stopB?.();
  }
});

test('a transient refusal of a native push or pop retries while the stack is active', () => {
  const frames = new Map<number, () => void>();
  let serial = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    frames.set(++serial, fn);
    return serial;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const calls: string[] = [];
  registerWebModule('BakeNativeScreen', {
    stack(_id: string, action: string) {
      calls.push(action);
      return action === 'activate' || calls.filter((item) => item === action).length > 1;
    },
  });
  const router = createRouter([items()]);
  const host = createScreenHost(router.read(), 'home');
  let pages = host.initial;
  const stop = host.connect((next) => {
    pages = next;
  });
  try {
    host.activate(true);
    router.push('/detail/$id', { params: { id: '1' } });
    host.update(router.read(), router.dismiss);
    frames.get(serial)!();
    for (const listener of globalThis.__bakeHostListeners.get('BakeNativeScreen.entered')) listener(pages[1].id);
    router.back();
    host.update(router.read(), router.dismiss);
    frames.get(serial)!();
    assert.deepEqual(calls, ['activate', 'push', 'push', 'pop', 'pop']);
  } finally {
    stop?.();
    vi.unstubAllGlobals();
  }
});

test('hideTabBarOn marks pushed screens and keeps stackHidden false while the root shows the tab bar', () => {
  const pushed: Array<{ context?: Record<string, unknown> }> = [];
  registerWebModule('BakeNativeScreen', {
    stack(_id: string, action: string, payload: { context?: Record<string, unknown> }) {
      if (action === 'push') pushed.push(payload);
      return true;
    },
  });
  const router = createRouter([
    tabs([
      tab('home', { title: 'Home', icon: 'home', hideTabBarOn: ['/detail/$id'], routes: [home, detail] }),
      tab('inbox', { title: 'Inbox', icon: 'inbox', routes: [inbox, mail] }),
    ]),
  ]);
  const initial = router.read();
  assert.equal(router.layout().hidden, false);
  assert.equal(router.layout().stackHidden, false);
  const host = createScreenHost(initial, 'home');
  const stop = host.connect(() => {});
  try {
    host.activate(true);
    router.push('/detail/$id', { params: { id: '42' } });
    assert.equal(router.layout().hidden, true);
    assert.equal(router.layout().stackHidden, false);
    assert.equal(router.read()[1].hideTabBar, true);
    host.update(router.read(), router.dismiss);
    assert.deepEqual(pushed[0]?.context, { hideTabBar: true });
    // Deep link or reset directly to a hidden route sets stackHidden true.
    router.reset('/detail/$id', { params: { id: '99' } });
    assert.equal(router.layout().hidden, true);
    assert.equal(router.layout().stackHidden, true);
    router.replace('/');
    assert.equal(router.layout().hidden, false);
    assert.equal(router.layout().stackHidden, false);
  } finally {
    stop?.();
  }
});
