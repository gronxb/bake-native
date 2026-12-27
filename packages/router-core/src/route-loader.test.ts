// A route with a loader is in the history when its component is there, and never before.
import assert from 'node:assert/strict';
import { afterEach, expect, test, vi } from 'vitest';
import { route, setScreenGroup } from '@bake-native/core';
import { createFirstMount } from '../../core/src/first-mount.js';
import { createRouter, group, tab, tabs } from './history.js';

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
/** What the user does next is another event. */
const nextEvent = settled;

type Router = ReturnType<typeof createRouter>;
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

// Whether a file is loaded already must not change where the user ends up.
test.each([
  ['push, push', (router: Router) => (router.push('/one'), router.push('/two')), ['/', '/one', '/two']],
  ['push, replace', (router: Router) => (router.push('/one'), router.replace('/two')), ['/', '/two']],
  ['push, reset', (router: Router) => (router.push('/one'), router.reset('/two')), ['/two']],
  ['push, back', (router: Router) => (router.push('/one'), router.back()), ['/']],
  ['push, push, back', (router: Router) => (router.push('/one'), router.push('/two'), router.back()), ['/', '/one']],
  ['push, push, popToTop', (router: Router) => (router.push('/one'), router.push('/two'), router.popToTop()), ['/']],
])('%s in one turn ends the same with loaded and with slow loaders', async (_, navigate, expected) => {
  const [one, two] = [later('/one'), later('/two')];
  const slow = start([home, one.entry, two.entry]);
  navigate(slow.router);
  two.calls[0]?.resolve();
  await settled();
  one.calls[0].resolve();
  await settled();
  assert.deepEqual(slow.paths(), expected);
  assert.equal(slow.commits.length, 1);
  assert.equal(
    slow.router.read().every((screen: { entry: { component: unknown } }) => screen.entry.component),
    true,
  );

  const loaded = start([home, route('/one', { component }), route('/two', { component })]);
  navigate(loaded.router);
  assert.deepEqual(loaded.paths(), expected);
});

test('a navigation that only one slow screen holds back does not wait for a screen that it left', async () => {
  const one = later('/one');
  const { router, commits } = start([home, one.entry, route('/now', { component })]);
  router.push('/one');
  router.replace('/now');
  assert.deepEqual(commits, [['/', '/now']]);
  one.calls[0].resolve();
  await settled();
  assert.equal(commits.length, 1);
});

test('two taps on the same button open one screen', async () => {
  const about = later('/about');
  const { router, commits } = start([home, about.entry]);
  router.push('/about');
  await nextEvent();
  router.push('/about');
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/about']]);
  assert.equal(about.lazy.mock.calls.length, 1);
});

test('the navigation of the last event wins, whichever loader answers first', async () => {
  const [one, two] = [later('/one'), later('/two')];
  const { router, commits } = start([home, one.entry, two.entry]);
  router.push('/one');
  await nextEvent();
  router.push('/two');
  two.calls[0].resolve();
  await settled();
  one.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/two']]);
});

test('a later navigation to a route that is there drops the one that waits', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/about');
  await nextEvent();
  router.push('/now');
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/now']]);
});

test('going back drops the navigation that waits and goes back, and on the first screen it only drops it', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/now');
  router.push('/about');
  await nextEvent();
  router.back();
  await nextEvent();
  router.push('/about');
  assert.equal(router.canGoBack(), false);
  await nextEvent();
  router.back();
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/now'], ['/']]);
});

test('a screen that the user closes natively drops the navigation that waits', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  router.push('/now');
  router.push('/about');
  await nextEvent();
  router.dismiss(router.read()[1].key);
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/now'], ['/']]);
});

test('the late report of a screen that the app has closed does not drop it', async () => {
  const about = later('/about');
  const { router, paths } = start([home, route('/now', { component }), about.entry]);
  router.push('/now');
  const { key } = router.read()[1];
  router.back();
  router.push('/about');
  await nextEvent();
  router.dismiss(key);
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(paths(), ['/', '/about']);
});

test('a route of a group that is closed while it waits never appears', async () => {
  const [inbox, login] = [later('/inbox'), route('/login', { component })];
  const { router, commits } = start([group('guest', [login]), group('member', [home, inbox.entry])]);
  setScreenGroup('member');
  router.push('/inbox');
  await nextEvent();
  setScreenGroup('guest');
  inbox.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/'], ['/login']]);
});

test('the first screen is empty until its loader answers, and a navigation meanwhile keeps it below', async () => {
  const [first, about] = [later('/'), later('/about')];
  const { router, commits } = start([first.entry, about.entry]);
  const empty = router.read()[0];
  assert.equal(empty.entry.component, null);
  await nextEvent();
  router.push('/about');
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, []);
  first.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/about']]);
  assert.notEqual(router.read()[0], empty); // another object, or a page that keeps its last picture stays empty
  assert.equal(router.read()[0].key, empty.key);
});

test('going back while the first screen loads does not leave it empty', async () => {
  const first = later('/');
  const { router, commits } = start([first.entry]);
  await nextEvent();
  router.back();
  first.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/']]);
});

test('a first loader that throws at once throws at every read', () => {
  const router = createRouter([
    route('/', {
      lazy: () => {
        throw new Error('broken chunk');
      },
    }),
  ]);
  assert.throws(() => router.read(), /broken chunk/);
  assert.throws(() => router.read(), /broken chunk/);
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

/** The uncaught errors while `run` runs. */
async function uncaught(run: () => Promise<void>) {
  const failures: Error[] = [];
  const listen = (error: Error) => failures.push(error);
  const others = process.listeners('unhandledRejection');
  others.forEach((other) => process.off('unhandledRejection', other));
  process.on('unhandledRejection', listen);
  try {
    await run();
    await settled();
    await settled();
  } finally {
    process.off('unhandledRejection', listen);
    others.forEach((other) => process.on('unhandledRejection', other));
  }
  return failures;
}

test('a load that fails after another navigation is no error', async () => {
  const about = later('/about');
  const { router, commits } = start([home, route('/now', { component }), about.entry]);
  const failures = await uncaught(async () => {
    router.push('/about');
    await nextEvent();
    router.push('/now');
    about.calls[0].reject(new Error('offline'));
  });
  assert.deepEqual([failures, commits], [[], [['/', '/now']]]);
});

test('a loader that fails leaves the screen as it is, and the next navigation asks again', async () => {
  const about = later('/about');
  const { router, commits, paths } = start([home, about.entry]);
  const error = new Error('offline');
  const failures = await uncaught(async () => {
    router.push('/about');
    about.calls[0].reject(error);
  });
  assert.deepEqual([paths(), commits], [['/'], []]);
  assert.deepEqual(
    failures.map(({ message, cause }) => [message, cause]),
    [['The route "/about" did not load: offline', error]],
  );
  router.push('/about');
  expect(about.lazy).toHaveBeenCalledTimes(2);
  about.calls[1].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/about']]);
});

/** Signed in, with a second screen open, and signed out while the first screen of the guests still loads. */
async function signedOut(guestEntries: (login: unknown) => unknown[] = (login) => [login]) {
  const login = later('/login');
  const help = later('/help');
  const about = route('/about', { component });
  const { router, commits, paths } = start([
    group('member', [home, route('/inbox', { component })]),
    group('guest', guestEntries(login.entry)),
    about,
    help.entry,
  ]);
  // The group of the test before is still set.
  setScreenGroup('member');
  router.push('/inbox');
  await nextEvent();
  commits.length = 0;
  setScreenGroup('guest');
  await nextEvent();
  assert.deepEqual([paths(), commits], [['/', '/inbox'], []]);
  return { router, commits, paths, login, help };
}

// A signed-out user must not stay on, or come back to, a screen of the group that was closed.
test.each([
  ['push', (router: Router) => router.push('/about'), ['/login', '/about']],
  ['replace', (router: Router) => router.replace('/about'), ['/about']],
  ['reset', (router: Router) => router.reset('/about'), ['/about']],
  ['back', (router: Router) => router.back(), ['/login']],
  ['popToTop', (router: Router) => router.popToTop(), ['/login']],
  ['a screen closed natively', (router: Router) => router.dismiss(router.read()[1].key), ['/login']],
  ['a guard', (router: Router) => router.preventDismiss(router.read()[1].key, () => {}), ['/login']],
])('%s while a group change waits is applied to the new group', async (_, navigate, expected) => {
  const { router, commits, paths, login } = await signedOut();
  navigate(router);
  await nextEvent();
  login.calls[0].resolve();
  await settled();
  assert.deepEqual(paths(), expected);
  assert.deepEqual(commits.at(-1), expected);
  assert.throws(() => router.push('/inbox'), /Inactive screen group "member"/);
  assert.equal(
    router.read().every((screen: { entry: { component: unknown } }) => screen.entry.component),
    true,
  );
});

test('a screen that the user closes natively is gone at once while a group change waits', async () => {
  const { router, commits } = await signedOut();
  router.dismiss(router.read()[1].key);
  assert.deepEqual(commits, [['/']]);
});

test('a push to a route of the closed group is refused while the group change waits', async () => {
  const { router, paths, login } = await signedOut();
  assert.throws(() => router.push('/inbox'), /Inactive screen group "member"/);
  login.calls[0].resolve();
  await settled();
  assert.deepEqual(paths(), ['/login']);
});

test('a later navigation drops the one that waits on the new group, not the group change', async () => {
  const { router, commits, login, help } = await signedOut();
  router.push('/help');
  await nextEvent();
  router.push('/about');
  login.calls[0].resolve();
  help.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/login', '/about']]);
});

test('signing in again while the group change waits opens the first group anew', async () => {
  const { commits, login } = await signedOut();
  setScreenGroup('member');
  login.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/']]);
});

test('a tab of the closed group does nothing, and a tab of the new group opens, while the group change waits', async () => {
  const [login, plans] = [later('/login'), route('/plans', { component })];
  const bar = (id: string, entry: unknown) => tab(id, { title: id, icon: id, routes: [entry] });
  const { router, commits } = start([
    group('member', [tabs([bar('home', home), bar('mail', route('/mail', { component }))])]),
    group('guest', [tabs([bar('login', login.entry), bar('plans', plans)])]),
  ]);
  setScreenGroup('member');
  commits.length = 0;
  setScreenGroup('guest');
  await nextEvent();
  router.switchTab('mail');
  assert.deepEqual([router.layout().active, commits], ['home', []]);
  router.switchTab('plans');
  await nextEvent();
  login.calls[0].resolve();
  await settled();
  assert.equal(router.layout().active, 'plans');
  assert.deepEqual(commits, [['/plans']]);
});

const offline = new Error('offline');
const named = (path: string) => `The route "${path}" did not load: offline`;

test('a group change is committed also when its first route does not load', async () => {
  const { router, commits, paths, login } = await signedOut();
  const failures = await uncaught(async () => login.calls[0].reject(offline));
  assert.deepEqual(
    failures.map(({ message, cause }) => [message, cause]),
    [[named('/login'), offline]],
  );
  assert.deepEqual([paths(), commits], [['/login'], [['/login']]]);
  assert.equal(router.read()[0].entry.component, null);

  // The next navigation asks for it again, and does not depend on the answer.
  const again = await uncaught(async () => {
    router.push('/about');
    login.calls[1].reject(offline);
  });
  assert.deepEqual([paths(), again.map(({ message }) => message)], [['/login', '/about'], [named('/login')]]);
  router.back();
  login.calls[2].resolve();
  await settled();
  assert.deepEqual([paths(), router.read()[0].entry.component], [['/login'], login.Component]);
});

test('a group change is committed also when its first loader throws at once', async () => {
  const { commits } = start([
    group('member', [home]),
    group('guest', [
      route('/login', {
        lazy: () => {
          throw offline;
        },
      }),
    ]),
  ]);
  setScreenGroup('member');
  commits.length = 0;
  const failures = await uncaught(async () => setScreenGroup('guest'));
  assert.deepEqual(commits, [['/login']]);
  assert.deepEqual(
    failures.map(({ message }) => message),
    [named('/login')],
  );
});

test('a load that fails on the new group leaves the group change', async () => {
  const { router, commits, login, help } = await signedOut();
  const failures = await uncaught(async () => {
    router.push('/help');
    help.calls[0].reject(offline);
    await settled();
    assert.deepEqual(commits, []);
    login.calls[0].resolve();
  });
  assert.deepEqual(
    failures.map(({ message }) => message),
    [named('/help')],
  );
  assert.deepEqual(commits, [['/login']]);
});

test('a first route that does not load is an error, and a navigation to one that loads works', async () => {
  const first = later('/');
  const { router, commits, paths } = start([first.entry, route('/now', { component })]);
  const failures = await uncaught(async () => first.calls[0].reject(offline));
  assert.deepEqual([paths(), failures.map(({ message }) => message)], [['/'], [named('/')]]);
  commits.length = 0;
  const again = await uncaught(async () => {
    router.push('/now');
    first.calls[1].reject(offline);
  });
  assert.deepEqual([commits, again.length], [[['/', '/now']], 1]);
});

// What a native host asks before it mounts the app (first-mount.js in core).
function firstMount(router: unknown) {
  assert.ok(router);
  const mount = vi.fn();
  createFirstMount(mount).start();
  return mount;
}

test('a native app is mounted when the component of its first route is there', async () => {
  const first = later('/');
  const router = createRouter([first.entry]);
  const mount = firstMount(router);
  await settled();
  expect(mount).not.toHaveBeenCalled();
  first.calls[0].resolve();
  await settled();
  expect(mount).toHaveBeenCalledTimes(1);
  assert.equal(router.read()[0].entry.component, first.Component);
  assert.equal(first.lazy.mock.calls.length, 1);
});

test('a native app whose first route is there is mounted at once, and no other route is loaded', () => {
  const about = later('/about');
  expect(firstMount(createRouter([home, about.entry]))).toHaveBeenCalledTimes(1);
  expect(about.lazy).not.toHaveBeenCalled();
});

test('a group that is chosen before the mount is the one whose first route is waited for', async () => {
  const [inbox, login] = [later('/inbox'), later('/login')];
  const router = createRouter([group('member', [inbox.entry]), group('guest', [login.entry])]);
  setScreenGroup('member');
  const mount = firstMount(router);
  setScreenGroup('guest');
  inbox.calls[0].resolve();
  await settled();
  expect(mount).not.toHaveBeenCalled();
  login.calls[0].resolve();
  await settled();
  expect(mount).toHaveBeenCalledTimes(1);
  assert.equal(router.read()[0].route.path, '/login');
});

test('a push before the mount does not hold the mount back', async () => {
  const about = later('/about');
  const router = createRouter([home, about.entry]);
  router.push('/about');
  const mount = firstMount(router);
  expect(mount).toHaveBeenCalledTimes(1);
  about.calls[0].resolve();
  await settled();
  assert.equal(router.read().length, 2);
});

test('a first route that does not load is one error with its name, and the app is not mounted', async () => {
  for (const lazy of [
    () => Promise.reject(offline),
    () => {
      throw offline;
    },
  ]) {
    const router = createRouter([route('/start', { lazy })]);
    let mount;
    let thrown;
    const failures = await uncaught(async () => {
      try {
        mount = firstMount(router);
      } catch (error) {
        thrown = error;
      }
    });
    const errors = thrown ? [thrown as Error, ...failures] : failures;
    assert.deepEqual(
      errors.map(({ message, cause }) => [message, cause]),
      [[named('/start'), offline]],
    );
    if (mount) expect(mount).not.toHaveBeenCalled();
  }
});
