// A route with a loader is in the history when its component is there, and never before.
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { group, route, setScreenGroup } from '@bake-native/core';
import { createRouter, tab, tabs } from './history.js';

const component = () => null;
const home = route('/', { component });

/** A route whose loader answers when the test says so. */
function later(path: `/${string}`) {
  const calls: { resolve(): void; reject(error: Error): void }[] = [];
  const Component = () => null;
  const lazy = vi.fn(
    () =>
      new Promise<{ default: typeof Component }>((resolve, reject) => {
        calls.push({ resolve: () => resolve({ default: Component }), reject });
      }),
  );
  return { entry: route(path, { lazy }), Component, lazy, calls };
}
const settled = () => new Promise((done) => setTimeout(done));

const disconnects: (() => void)[] = [];
afterEach(() => disconnects.splice(0).forEach((disconnect) => disconnect()));
function start(entries: unknown[]) {
  const router = createRouter(entries);
  const commits: string[][] = [];
  disconnects.push(
    router.connect((screens: { route: { path: string } }[]) => commits.push(screens.map((s) => s.route.path))),
  );
  commits.length = 0;
  const paths = () => router.read().map((screen: { route: { path: string } }) => screen.route.path);
  return { router, commits, paths };
}

test('a component that is there at once is committed in the same call', () => {
  const Now = () => null;
  const { router, commits } = start([home, route('/now', { lazy: () => ({ default: Now }) })]);
  router.push('/now');
  assert.deepEqual(commits, [['/', '/now']]);
  router.replace('/now');
  router.reset('/now');
  assert.equal(commits.length, 3);
});

test.each(['push', 'replace', 'reset'] as const)('%s waits for the loader and commits once', async (type) => {
  const about = later('/about');
  const { router, commits, paths } = start([home, about.entry]);
  router[type]('/about');
  assert.deepEqual([paths(), commits], [['/'], []]);
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [type === 'push' ? ['/', '/about'] : ['/about']]);
  assert.equal(router.read().at(-1).entry.component, about.Component);
  router.reset('/');
  router.push('/about');
  assert.equal(paths().at(-1), '/about');
  assert.equal(about.lazy.mock.calls.length, 1);
});

test('the last navigation wins, whichever loader answers first', async () => {
  const [one, two] = [later('/one'), later('/two')];
  const { router, commits } = start([home, one.entry, two.entry]);
  router.push('/one');
  router.push('/two');
  two.calls[0].resolve();
  await settled();
  one.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/two']]);
});

test('a navigation to a route that is there drops the one that waits', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/about');
  router.push('/now');
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/now']]);
});

test('going back drops the navigation that waits, also on the first screen', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/now');
  router.push('/about');
  router.back();
  router.push('/about');
  router.back();
  about.calls.forEach((call) => call.resolve());
  await settled();
  assert.deepEqual(commits, [['/', '/now'], ['/']]);
});

test('a screen that the user closes natively drops the navigation that waits', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/now');
  router.push('/about');
  router.dismiss(router.read()[1].key);
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/now'], ['/']]);
});

test('a guard that comes while a navigation waits does not drop it', async () => {
  const about = later('/about');
  const { router, paths } = start([home, about.entry]);
  router.push('/about');
  router.preventDismiss(router.read()[0].key, () => {});
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(paths(), ['/', '/about']);
  assert.equal(router.read()[0].preventDismiss, true);
});

test('a tab opens when its first route is there', async () => {
  const mail = later('/mail');
  const { router, commits } = start([
    tabs([
      tab('home', { title: 'Home', icon: 'home', routes: [home] }),
      tab('mail', { title: 'Mail', icon: 'mail', routes: [mail.entry] }),
    ]),
  ]);
  router.switchTab('mail');
  assert.equal(router.layout().active, 'home');
  mail.calls[0].resolve();
  await settled();
  assert.equal(router.layout().active, 'mail');
  assert.deepEqual(commits, [['/mail']]);
});

test('a group shows its first route when it is there', async () => {
  const inbox = later('/inbox');
  const { commits, paths } = start([group('guest', [home]), group('member', [inbox.entry])]);
  setScreenGroup('member');
  assert.deepEqual(paths(), ['/']);
  inbox.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/inbox']]);
});

test('a loader that fails leaves the screen as it is, and the next navigation asks again', async () => {
  const about = later('/about');
  const { router, commits, paths } = start([home, about.entry]);
  const failures: unknown[] = [];
  const listen = (error: unknown) => failures.push(error);
  process.on('unhandledRejection', listen);
  const others = process.listeners('unhandledRejection').filter((other) => other !== listen);
  others.forEach((other) => process.off('unhandledRejection', other));
  try {
    router.push('/about');
    const error = new Error('offline');
    about.calls[0].reject(error);
    await settled();
    await settled();
    assert.deepEqual([paths(), commits, failures], [['/'], [], [error]]);
  } finally {
    process.off('unhandledRejection', listen);
    others.forEach((other) => process.on('unhandledRejection', other));
  }
  router.push('/about');
  expect(about.lazy).toHaveBeenCalledTimes(2);
  about.calls[1].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/about']]);
});
