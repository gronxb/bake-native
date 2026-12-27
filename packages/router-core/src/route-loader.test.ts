// A route with a loader is in the history when its component is there, and never before.
import assert from 'node:assert/strict';
import { afterEach, describe, expect, test, vi } from 'vitest';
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

test('the first screen is empty until its loader answers, and a navigation meanwhile does not wait for it', async () => {
  const [first, about] = [later('/'), later('/about')];
  const { router, commits } = start([first.entry, about.entry]);
  const empty = router.read()[0];
  assert.equal(empty.entry.component, null);
  await nextEvent();
  router.push('/about');
  about.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/', '/about']]);
  first.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [
    ['/', '/about'],
    ['/', '/about'],
  ]);
  assert.notEqual(router.read()[0], empty); // another object, or a page that keeps its last picture stays empty
  assert.equal(router.read()[0].key, empty.key);
});

test('a first screen that loads while a navigation waits is not empty below it', async () => {
  const [first, about] = [later('/'), later('/about')];
  const { router } = start([first.entry, about.entry]);
  const empty = router.read()[0];
  router.push('/about');
  first.calls[0].resolve();
  await settled();
  about.calls[0].resolve();
  await settled();
  assert.equal(router.read().length, 2);
  assert.notEqual(router.read()[0], empty);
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
async function signedOut() {
  const [login, help] = [later('/login'), later('/help')];
  const { router, commits, paths } = start([
    group('member', [home, route('/inbox', { component })]),
    group('guest', [login.entry]),
    route('/about', { component }),
    help.entry,
  ]);
  // The group of the test before is still set.
  setScreenGroup('member');
  router.push('/inbox');
  await nextEvent();
  commits.length = 0;
  const old = router.read()[1].key;
  setScreenGroup('guest');
  return { router, commits, paths, login, help, old };
}

// A request that never answers must not keep a screen of the closed group on the display.
test('a group change leaves the old screens in the same call, and its first screen is empty until it has loaded', async () => {
  const { router, commits, paths, login } = await signedOut();
  assert.deepEqual([paths(), commits], [['/login'], [['/login']]]);
  const empty = router.read()[0];
  assert.equal(empty.entry.component, null);
  login.calls[0].resolve();
  await settled();
  assert.deepEqual(commits, [['/login'], ['/login']]);
  assert.notEqual(router.read()[0], empty);
  assert.deepEqual([router.read()[0].key, router.read()[0].entry.component], [empty.key, login.Component]);
});

test('a group whose first component is there is committed once, with it', () => {
  const Login = () => null;
  const seen: unknown[] = [];
  const router = createRouter([
    group('member', [home]),
    group('guest', [route('/login', { lazy: () => ({ default: Login }) })]),
  ]);
  setScreenGroup('member');
  disconnects.push(
    router.connect((screens: { entry: { component: unknown } }[]) => seen.push(screens[0].entry.component)),
  );
  setScreenGroup('guest');
  assert.deepEqual(seen, [component, Login]);
});

test.each([
  ['push', (router: Router) => router.push('/about'), ['/login', '/about']],
  ['replace', (router: Router) => router.replace('/about'), ['/about']],
  ['reset', (router: Router) => router.reset('/about'), ['/about']],
  ['back', (router: Router) => router.back(), ['/login']],
  ['popToTop', (router: Router) => router.popToTop(), ['/login']],
  ['the late report of an old screen', (router: Router, old: string) => router.dismiss(old), ['/login']],
  ['a guard of an old screen', (router: Router, old: string) => router.preventDismiss(old, () => {}), ['/login']],
])('%s while the first screen of the new group loads starts from the new group', async (_, navigate, expected) => {
  const { router, paths, login, old } = await signedOut();
  navigate(router, old);
  assert.deepEqual(paths(), expected);
  assert.throws(() => router.push('/inbox'), /Inactive screen group "member"/);
  login.calls[0].resolve();
  await settled();
  assert.deepEqual(paths(), expected);
});

test('signing in again while the guest screen loads opens the first group anew', async () => {
  const { commits, paths, login } = await signedOut();
  setScreenGroup('member');
  login.calls[0].resolve();
  await settled();
  assert.deepEqual([commits, paths()], [[['/login'], ['/']], ['/']]);
});

test('a group change with tabs shows the new tabs in the same call', async () => {
  const login = later('/login');
  const bar = (id: string, entry: unknown) => tab(id, { title: id, icon: id, routes: [entry] });
  const { router, commits } = start([
    group('member', [tabs([bar('home', home), bar('mail', route('/mail', { component }))])]),
    group('guest', [tabs([bar('login', login.entry), bar('plans', route('/plans', { component }))])]),
  ]);
  setScreenGroup('member');
  commits.length = 0;
  setScreenGroup('guest');
  assert.deepEqual([router.layout().active, commits], ['login', [['/login']]]);
  router.switchTab('plans');
  assert.equal(router.layout().active, 'plans');
  // The screen of a tab behind is filled as well.
  const empty = router.layout().stacks[0].screens[0];
  login.calls[0].resolve();
  await settled();
  const [filled] = router.layout().stacks[0].screens;
  assert.deepEqual([filled !== empty, filled.key], [true, empty.key]);
  assert.equal(router.layout().active, 'plans');
});

const offline = new Error('offline');
const named = (path: string) => `The route "${path}" did not load: offline`;

const messages = (failures: Error[]) => failures.map(({ message }) => message);
const throwing = () => {
  throw offline;
};

test('the first screen of a group that does not load stays empty, and the next navigation asks again', async () => {
  const { router, commits, paths, login } = await signedOut();
  const failures = await uncaught(async () => login.calls[0].reject(offline));
  assert.deepEqual(
    failures.map(({ message, cause }) => [message, cause]),
    [[named('/login'), offline]],
  );
  assert.deepEqual([paths(), commits], [['/login'], [['/login']]]);
  assert.equal(router.read()[0].entry.component, null);

  const again = await uncaught(async () => {
    router.push('/about');
    login.calls[1].reject(offline);
  });
  assert.deepEqual([paths(), messages(again)], [['/login', '/about'], [named('/login')]]);
  router.back();
  login.calls[2].resolve();
  await settled();
  assert.deepEqual([paths(), router.read()[0].entry.component], [['/login'], login.Component]);
});

test('a group change never throws for a loader that throws at once', async () => {
  const { commits } = start([group('member', [home]), group('guest', [route('/login', { lazy: throwing })])]);
  setScreenGroup('member');
  commits.length = 0;
  const failures = await uncaught(async () => setScreenGroup('guest'));
  assert.deepEqual([commits, messages(failures)], [[['/login']], [named('/login')]]);
});

test('an empty screen that loads for itself and for a navigation gives one error', async () => {
  const { router, commits, login } = await signedOut();
  const failures = await uncaught(async () => {
    router.push('/login');
    login.calls[0].reject(offline);
  });
  assert.deepEqual([messages(failures), commits], [[named('/login')], [['/login']]]);
});

test('the first screen of a group that was left does not report its load', async () => {
  const { login } = await signedOut();
  setScreenGroup('member');
  assert.deepEqual(await uncaught(async () => login.calls[0].reject(offline)), []);
});

// A chunk of a native app is evaluated in the call of the loader.
test('a loader that throws at once is the same error as one that rejects: nothing is thrown at the caller', async () => {
  const { router, commits } = start([home, route('/about', { lazy: throwing })]);
  const failures = await uncaught(async () => {
    router.push('/about');
    await nextEvent();
    router.replace('/about');
  });
  assert.deepEqual([commits, messages(failures)], [[], [named('/about'), named('/about')]]);

  const first = createRouter([route('/', { lazy: throwing })]);
  assert.deepEqual(messages(await uncaught(async () => assert.equal(first.read().length, 1))), [named('/')]);
});

test('a file that threw and gives a module without a component the next time still names the first cause', async () => {
  let calls = 0;
  const lazy = () => (calls++ ? {} : throwing());
  const { router } = start([home, route('/about', { lazy: lazy as never })]);
  const failures = await uncaught(async () => {
    router.push('/about');
    await nextEvent();
    router.push('/about');
  });
  assert.equal(failures.length, 2);
  assert.match(failures[1].message, /did not export a component.*An earlier load failed: offline/);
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

test('a group that is left while the router is not connected does not come back', async () => {
  const inbox = later('/inbox');
  const router = createRouter([group('guest', [home]), group('member', [inbox.entry])]);
  const commits: string[][] = [];
  const show = (screens: { route: { path: string } }[]) => commits.push(screens.map((s) => s.route.path));
  setScreenGroup('guest');
  const disconnect = router.connect(show);
  setScreenGroup('member');
  disconnect();
  setScreenGroup('guest');
  commits.length = 0;
  disconnects.push(router.connect(show));
  inbox.calls[0].resolve();
  await settled();
  assert.deepEqual([commits.at(-1), commits.flat().includes('/inbox')], [['/'], false]);
});

test('a navigation that waits when the router is disconnected and the group is left changes and reports nothing', async () => {
  for (const answer of ['resolve', 'reject'] as const) {
    const help = later('/help');
    const router = createRouter([
      group('member', [home, help.entry]),
      group('guest', [route('/login', { component })]),
    ]);
    setScreenGroup('member');
    const disconnect = router.connect(() => {});
    router.push('/help');
    disconnect();
    setScreenGroup('guest');
    assert.deepEqual(await uncaught(async () => help.calls[0][answer](offline)), []);
    const commits: string[] = [];
    disconnects.push(router.connect((screens: { route: { path: string } }[]) => commits.push(screens[0].route.path)));
    assert.equal(commits.at(-1), '/login');
  }
});

// As an app does it when the session has ended.
test.each([
  ['a promise', () => Promise.resolve({ default: component })],
  ['its component', () => ({ default: component })],
  ['an error', () => throwing()],
  ['a rejected promise', () => Promise.reject(offline)],
])('a loader that signs out and then gives %s does not bring the old group back', async (_, answer) => {
  const expired = route('/expired', {
    lazy: () => {
      setScreenGroup('guest');
      return answer();
    },
  });
  const { router, commits, paths } = start([
    group('member', [home, expired]),
    group('guest', [route('/login', { component })]),
  ]);
  setScreenGroup('member');
  commits.length = 0;
  const failures = await uncaught(async () => router.push('/expired'));
  assert.deepEqual([paths(), commits, failures], [['/login'], [['/login']], []]);
});

test('a first screen whose loader navigates is on the display with what it opened', async () => {
  let router: Router;
  const { commits, ...started } = start([
    group('member', [home]),
    group('guest', [
      route('/login', {
        lazy: () => {
          router.push('/about');
          return { default: component };
        },
      }),
    ]),
    route('/about', { component }),
  ]);
  router = started.router;
  setScreenGroup('member');
  setScreenGroup('guest');
  await settled();
  assert.deepEqual(
    [started.paths(), commits.at(-1)],
    [
      ['/login', '/about'],
      ['/login', '/about'],
    ],
  );
  assert.equal(router.read()[0].entry.component, component);
});

test('the first screen is filled also when a navigation on it fails', async () => {
  const [first, help] = [later('/'), later('/help')];
  const { router, commits } = start([first.entry, help.entry]);
  await nextEvent();
  const failures = await uncaught(async () => {
    router.push('/help');
    help.calls[0].reject(offline);
    await settled();
    first.calls[0].resolve();
  });
  assert.deepEqual([messages(failures), commits], [[named('/help')], [['/']]]);
});

test('after a sign-out two loads that fail are two errors, and the guest screen stays', async () => {
  const { router, commits, paths, login, help } = await signedOut();
  const failures = await uncaught(async () => {
    router.push('/help');
    login.calls[0].reject(offline);
    await settled();
    help.calls[0].reject(offline);
  });
  assert.deepEqual([paths(), commits.flat().includes('/')], [['/login'], false]);
  assert.deepEqual(messages(failures), [named('/login'), named('/help')]);
});

test('a loader that throws at once ends the navigation that waits', async () => {
  const slow = later('/slow');
  const { router, commits } = start([home, slow.entry, route('/bad', { lazy: throwing })]);
  const failures = await uncaught(async () => {
    router.push('/slow');
    await nextEvent();
    try {
      router.push('/bad');
    } catch {}
    slow.calls[0].resolve();
  });
  assert.deepEqual([messages(failures), commits], [[named('/bad')], []]);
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

test('a group that is chosen before the mount does not wait for the first route of the other one', async () => {
  const [inbox, login] = [later('/inbox'), later('/login')];
  const router = createRouter([group('member', [inbox.entry]), group('guest', [login.entry])]);
  setScreenGroup('member');
  // Code that reads the history before the mount makes no difference.
  router.read();
  const mount = firstMount(router);
  setScreenGroup('guest');
  await settled();
  expect(login.lazy).toHaveBeenCalledTimes(1);
  expect(mount).not.toHaveBeenCalled();
  login.calls[0].resolve();
  await settled();
  expect(mount).toHaveBeenCalledTimes(1);
  const failures = await uncaught(async () => inbox.calls[0].reject(offline));
  assert.deepEqual(failures, []);
});

test('a first route that the app reads and that does not load is one error before the mount', async () => {
  const first = later('/start');
  const router = createRouter([first.entry]);
  router.read();
  const mount = firstMount(router);
  const failures = await uncaught(async () => first.calls[0].reject(offline));
  assert.deepEqual(messages(failures), [named('/start')]);
  expect(mount).not.toHaveBeenCalled();
});

test('signing out before the mount mounts the guests also when the old first route fails or signs out itself', async () => {
  for (const how of ['fails', 'signs out']) {
    const inbox = later('/inbox');
    const member =
      how === 'fails'
        ? inbox.entry
        : route('/inbox', { lazy: () => (setScreenGroup('guest'), Promise.reject(offline)) });
    const router = createRouter([group('member', [member]), group('guest', [route('/login', { component })])]);
    setScreenGroup('member');
    let mount = vi.fn();
    const failures = await uncaught(async () => {
      mount = firstMount(router);
      setScreenGroup('guest');
      inbox.calls[0]?.reject(offline);
    });
    expect(mount).toHaveBeenCalledTimes(1);
    assert.deepEqual([failures, router.read()[0].route.path], [[], '/login']);
  }
});

test('a first route that the app leaves before the mount does not hold the mount back', async () => {
  const first = later('/');
  const router = createRouter([first.entry, route('/now', { component })]);
  const mount = firstMount(router);
  router.reset('/now');
  await settled();
  expect(mount).toHaveBeenCalledTimes(1);
  assert.deepEqual(await uncaught(async () => first.calls[0].reject(offline)), []);
});

test('a guest route that throws at a sign-out before the mount is asked for once and is one error', async () => {
  const inbox = later('/inbox');
  const lazy = vi.fn(throwing);
  createRouter([group('member', [inbox.entry]), group('guest', [route('/login', { lazy })])]);
  setScreenGroup('member');
  const mount = vi.fn();
  createFirstMount(mount).start();
  const failures = await uncaught(async () => setScreenGroup('guest'));
  assert.deepEqual([messages(failures), lazy.mock.calls.length], [[named('/login')], 1]);
  expect(mount).not.toHaveBeenCalled();
});

test('a router whose waiting app has ended reports its loads itself', async () => {
  const first = later('/start');
  const router = createRouter([first.entry]);
  const mount = createFirstMount(() => {});
  mount.start();
  mount.cancel();
  disconnects.push(router.connect(() => {}));
  assert.deepEqual(messages(await uncaught(async () => first.calls[0].reject(offline))), [named('/start')]);
});

// Found by route-loads.oracle.test.ts.
test('a load that a failed navigation began still fills the empty screen of its route', async () => {
  const [first, about] = [later('/'), later('/about')];
  const router = createRouter([first.entry, about.entry]);
  const drawn: boolean[] = [];
  disconnects.push(
    router.connect((screens: { entry: { component?: unknown } }[]) => drawn.push(!!screens[0].entry.component)),
  );
  await uncaught(async () => first.calls[0].reject(offline));
  router.push('/about');
  router.push('/');
  await uncaught(async () => about.calls[0].reject(offline));
  first.calls[1].resolve();
  await settled();
  assert.deepEqual([drawn.at(-1), router.read().length], [true, 1]);
});

test('two loads that fail before the mount are one error each', async () => {
  const [first, about] = [later('/'), later('/about')];
  const router = createRouter([first.entry, about.entry]);
  const mount = firstMount(router);
  router.push('/about');
  const failures = await uncaught(async () => {
    about.calls[0].reject(offline);
    await settled();
    first.calls[0].reject(offline);
  });
  assert.deepEqual(messages(failures), [named('/about'), named('/')]);
  expect(mount).not.toHaveBeenCalled();
});

test('a mount that starts again reports its load once', async () => {
  const first = later('/');
  createRouter([first.entry]);
  const mount = createFirstMount(() => {});
  mount.start();
  mount.start();
  assert.deepEqual(messages(await uncaught(async () => first.calls[0].reject(offline))), [named('/')]);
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

// A loader is code of the app. What the router read before it called one is old afterwards.
type Drawn = { key: string; route: { path: string }; entry: { component?: unknown }; preventDismiss?: boolean };
/** Every array that the screens are given: the key and the path of each visit, and whether its component is there. */
function watch(router: Router) {
  const given: (readonly [string, string, boolean])[][] = [];
  disconnects.push(
    router.connect((screens: Drawn[]) =>
      given.push(screens.map((v) => [v.key, v.route.path, !!v.entry.component] as const)),
    ),
  );
  const pages = () => given.map((screens) => screens.map(([, path, there]) => (there ? path : `${path} (empty)`)));
  return { given, pages };
}

test.each(['at once', 'later'])('a loader that opens its own route and answers %s shows no empty page', async (how) => {
  let router: Router;
  const Own = () => null;
  const lazy = vi.fn(() => {
    if (lazy.mock.calls.length === 1) router.push('/own');
    return how === 'at once' ? { default: Own } : Promise.resolve({ default: Own });
  });
  router = createRouter([home, route('/own', { lazy })]);
  const { pages } = watch(router);
  router.push('/own');
  await settled();
  assert.deepEqual([pages(), lazy.mock.calls.length], [[['/'], ['/', '/own']], 1]);
});

test('a loader that opens its own route and fails leaves the screen before it', async () => {
  let router: Router;
  router = createRouter([
    home,
    route('/own', {
      lazy: () => {
        router.push('/own');
        throw offline;
      },
    }),
  ]);
  const { pages } = watch(router);
  const failures = await uncaught(async () => router.push('/own'));
  assert.deepEqual([pages(), messages(failures)], [[['/']], [named('/own')]]);
});

test.each(['answer', 'fail'])('two loaders that open each other and %s show no empty page', async (how) => {
  let router: Router;
  const opens = (path: string) =>
    vi.fn((): unknown => {
      router.push(path);
      if (how === 'fail') throw offline;
      return { default: component };
    });
  const [a, b] = [opens('/b'), opens('/a')];
  router = createRouter([home, route('/a', { lazy: a as never }), route('/b', { lazy: b as never })]);
  const { pages } = watch(router);
  const failures = await uncaught(async () => router.push('/a'));
  // The navigation that was made last is the one of the inner loader, to `/a`.
  assert.deepEqual(pages(), how === 'fail' ? [['/']] : [['/'], ['/', '/a']]);
  assert.deepEqual(messages(failures), how === 'fail' ? [named('/a')] : []);
  assert.deepEqual([a.mock.calls.length, b.mock.calls.length], [1, 1]);
});

test.each(['back', 'tab'])('an empty screen that is there at once when it is asked for again: %s', async (how) => {
  let broken = true;
  const lazy = vi.fn(() => {
    if (broken) throw offline;
    return { default: component };
  });
  const first = route('/', { lazy });
  const more = route('/more', { component });
  const bar = (id: string, routes: unknown[]) => tab(id, { title: id, icon: id, routes });
  const router = createRouter(how === 'tab' ? [tabs([bar('one', [first]), bar('two', [more])])] : [first, more]);
  const { given, pages } = watch(router);
  await uncaught(async () => {});
  broken = false;
  if (how === 'tab') router.switchTab('one');
  else router.back();
  await settled();
  assert.deepEqual([pages(), lazy.mock.calls.length], [[['/ (empty)'], ['/']], 2]);
  assert.equal(given[1][0][0], given[0][0][0]);
});

test('an empty screen is asked for again when the next navigation is called, also when that one never loads', async () => {
  const [first, about] = [later('/'), later('/about')];
  const router = createRouter([first.entry, about.entry]);
  const { pages } = watch(router);
  await uncaught(async () => first.calls[0].reject(offline));
  router.push('/about');
  assert.equal(first.lazy.mock.calls.length, 2);
  first.calls[1].resolve();
  await settled();
  assert.deepEqual([pages(), first.lazy.mock.calls.length], [[['/ (empty)'], ['/']], 2]);
});

test.each(['at once', 'later'])('a guard that a loader ends stays ended when it answers %s', async (how) => {
  let release = () => {};
  const lazy = () => {
    release();
    return how === 'at once' ? { default: component } : Promise.resolve({ default: component });
  };
  const { router, paths } = start([home, route('/next', { lazy })]);
  const [visit]: Drawn[] = router.read();
  release = router.preventDismiss(visit.key, () => {});
  router.push('/next');
  await settled();
  assert.deepEqual(paths(), ['/', '/next']);
  assert.deepEqual(
    router.read().map((screen: Drawn) => !!screen.preventDismiss),
    [false, false],
  );
});

test('a guard that is released twice draws its page once', () => {
  const { router, commits } = start([home]);
  const release = router.preventDismiss(router.read()[0].key, () => {});
  release();
  release();
  assert.equal(commits.length, 2);
});

test('a screen that a navigation waits on and that gets its component is one visit', async () => {
  const [first, about] = [later('/'), later('/about')];
  const router = createRouter([first.entry, about.entry]);
  const given: unknown[] = [];
  disconnects.push(router.connect((screens: unknown[]) => given.push(screens[0])));
  router.push('/about');
  first.calls[0].resolve();
  await settled();
  about.calls[0].resolve();
  await settled();
  assert.equal(given.length, 3);
  assert.equal(given[1], given[2]);
});

test.each(['push', 'replace', 'reset'] as const)(
  '%s with a getter that chooses another group is refused there',
  async (type) => {
    const { router, commits, paths } = start([
      group('member', [home, route('/inbox', { component })]),
      group('guest', [route('/login', { component })]),
    ]);
    setScreenGroup('member');
    commits.length = 0;
    const search = {
      get q() {
        setScreenGroup('guest');
        return 'x';
      },
    };
    assert.throws(() => router[type]('/inbox', { search }), /Inactive screen group "member"/);
    await settled();
    assert.deepEqual([paths(), commits], [['/login'], [['/login']]]);
  },
);

test('the wait of the mount is over when another group is chosen, and the next one has the name of its route', async () => {
  const report: { waitsFor?: string } = {};
  vi.stubGlobal('__bakeFirstMount', report);
  try {
    const [inbox, login] = [later('/inbox'), later('/login')];
    const router = createRouter([group('member', [inbox.entry]), group('guest', [login.entry])]);
    setScreenGroup('member');
    const mount = firstMount(router);
    assert.equal(report.waitsFor, 'The route "/inbox"');
    setScreenGroup('guest');
    await settled();
    assert.equal(report.waitsFor, 'The route "/login"');
    expect(mount).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

// Each loader does it every time that it is called, so only the router can end this.
describe.each(['on the display', 'before the mount'])(
  'two loaders that send each other back and forth, %s',
  (where) => {
    const answers = {
      'at once': () => ({ default: component }),
      later: () => Promise.resolve({ default: component }),
      throws: throwing,
    };
    test.each(Object.keys(answers) as (keyof typeof answers)[])('between two groups end: %s', async (how) => {
      const chooses = (name: string) =>
        vi.fn(() => {
          setScreenGroup(name);
          return answers[how]();
        });
      const [inbox, login] = [chooses('guest'), chooses('member')];
      const router = createRouter([
        group('member', [route('/inbox', { lazy: inbox as never })]),
        group('guest', [route('/login', { lazy: login as never })]),
      ]);
      setScreenGroup('member');
      const failures = await uncaught(async () => {
        if (where === 'before the mount') firstMount(router);
        else disconnects.push(router.connect(() => {}));
      });
      const screens = router.read().map((v: Drawn) => [v.route.path, !!v.entry.component]);
      assert.deepEqual(screens, [['/inbox', how !== 'throws']]);
      assert.deepEqual([inbox.mock.calls.length, login.mock.calls.length], [1, 1]);
      assert.deepEqual(messages(failures), how === 'throws' ? [named('/inbox')] : []);
    });

    test.each(Object.keys(answers) as (keyof typeof answers)[])('between two routes end: %s', async (how) => {
      let router: Router;
      const opens = (path: string) =>
        vi.fn(() => {
          router.push(path);
          return answers[how]();
        });
      const [a, b] = [opens('/b'), opens('/a')];
      router = createRouter([home, route('/a', { lazy: a as never }), route('/b', { lazy: b as never })]);
      if (where === 'on the display') disconnects.push(router.connect(() => {}));
      const failures = await uncaught(async () => router.push('/a'));
      assert.deepEqual([a.mock.calls.length, b.mock.calls.length], [1, 1]);
      assert.deepEqual(messages(failures), how === 'throws' ? [named('/a')] : []);
      assert.deepEqual(router.read().length, how === 'throws' ? 1 : 2);
    });
  },
);

test('a loader that navigates after an await makes a later call', async () => {
  let router: Router;
  const never = new Promise<never>(() => {});
  const lazy = async () => {
    await Promise.resolve();
    router.push('/b');
    return never;
  };
  router = createRouter([home, route('/a', { lazy }), route('/b', { component })]);
  const { pages } = watch(router);
  router.push('/a');
  await settled();
  assert.deepEqual(pages(), [['/'], ['/', '/b']]);
});

test('an empty screen whose loader navigates after an await makes a later call', async () => {
  let router: Router;
  let times = 0;
  const lazy = async () => {
    if (times++ === 0) throw offline;
    await Promise.resolve();
    router.push('/b');
    return { default: component };
  };
  const never = { lazy: () => new Promise<never>(() => {}) };
  router = createRouter([route('/', { lazy }), route('/a', never), route('/b', { component })]);
  const { pages } = watch(router);
  await uncaught(async () => {});
  router.push('/a');
  await settled();
  assert.deepEqual(pages().at(-1), ['/', '/b']);
});

test('a loader that is called by the first read and navigates after an await makes a later call', async () => {
  let router: Router;
  const lazy = async () => {
    await Promise.resolve();
    router.push('/b');
    return { default: component };
  };
  const never = { lazy: () => new Promise<never>(() => {}) };
  router = createRouter([route('/', { lazy }), route('/a', never), route('/b', { component })]);
  router.push('/a');
  await settled();
  assert.deepEqual(
    router.read().map((screen: Drawn) => screen.route.path),
    ['/', '/b'],
  );
});

test.each([
  ['a symbol', () => Symbol('offline'), 'Symbol(offline)'],
  ['an object without a text', () => Object.create(null), 'an error without a text'],
  [
    'an error whose message throws',
    () => ({
      get message() {
        throw offline;
      },
    }),
    'an error without a text',
  ],
])(
  'a load that fails with %s is one error with the name of the route, and is asked for again',
  async (_, make, text) => {
    for (const how of ['throws', 'rejects']) {
      const cause = make();
      let broken = true;
      const lazy = vi.fn((): unknown => {
        if (!broken) return { default: component };
        if (how === 'throws') throw cause;
        return Promise.reject(cause);
      });
      const { router, paths } = start([home, route('/page', { lazy: lazy as never })]);
      const failures = await uncaught(async () => router.push('/page'));
      assert.deepEqual(messages(failures), [`The route "/page" did not load: ${text}`]);
      assert.equal((failures[0] as Error).cause, cause);
      broken = false;
      router.push('/page');
      assert.deepEqual([paths(), lazy.mock.calls.length], [['/', '/page'], 2]);
    }
  },
);

test('a retry that navigates and then has its component draws the empty screen in that call', async () => {
  let router: Router;
  let calls = 0;
  const lazy = () => {
    if (!calls++) throw offline;
    router.push('/b');
    return { default: component };
  };
  router = createRouter([route('/', { lazy }), route('/a', { component }), route('/b', { component })]);
  const { pages } = watch(router);
  await uncaught(async () => {});
  router.push('/a');
  assert.deepEqual([pages().at(-1), calls], [['/', '/a', '/b'], 2]);
});

test('two loaders that go on after an await in one turn open their routes together', async () => {
  let router: Router;
  const opens = (path: '/c' | '/d') => async () => {
    await Promise.resolve();
    router.push(path);
    return new Promise<never>(() => {});
  };
  let load: (file: object) => void;
  router = createRouter([
    route('/', { lazy: opens('/c') }),
    route('/a', { lazy: opens('/d') }),
    route('/c', { lazy: () => new Promise<any>((resolve) => (load = resolve)) }),
    route('/d', { component }),
  ]);
  const paths = () => router.read().map((screen: Drawn) => screen.route.path);
  router.push('/a');
  await settled();
  assert.deepEqual(paths(), ['/']);
  load!({ default: component });
  await settled();
  assert.deepEqual(paths(), ['/', '/c', '/d']);
});

test.each([
  [1, 'joins what the loader opened in the turn of now, and waits with it', ['/'], ['/', '/slow', '/ready']],
  [2, 'is a later call, which takes the place at once', ['/', '/ready'], ['/', '/ready']],
])('a call after %i await while a loader goes on too %s', async (awaits, _, before, after) => {
  let router: Router;
  let load: (file: object) => void;
  const lazy = async () => {
    await Promise.resolve();
    router.push('/slow');
    return new Promise<never>(() => {});
  };
  const slow = { lazy: () => new Promise<any>((resolve) => (load = resolve)) };
  router = createRouter([home, route('/a', { lazy }), route('/slow', slow), route('/ready', { component })]);
  const paths = () => router.read().map((screen: Drawn) => screen.route.path);
  router.push('/a');
  for (let i = awaits; i; i--) await Promise.resolve();
  router.push('/ready');
  await settled();
  assert.deepEqual(paths(), before);
  load!({ default: component });
  await settled();
  assert.deepEqual(paths(), after);
});

test.each(['push', 'reset'] as const)(
  '%s to a route that is there is drawn at once, also when the next call of the turn waits',
  async (type) => {
    let load: (file: object) => void;
    const slow = { lazy: () => new Promise<any>((resolve) => (load = resolve)) };
    const { router } = start([home, route('/list', { component }), route('/about', slow)]);
    const { pages } = watch(router);
    const drawn = pages().length;
    router[type]('/list');
    router.push('/about');
    await settled();
    const first = type === 'push' ? ['/', '/list'] : ['/list'];
    assert.deepEqual(pages().slice(drawn), [first]);
    load!({ default: component });
    await settled();
    assert.deepEqual(pages().slice(drawn), [first, [...first, '/about']]);
  },
);
