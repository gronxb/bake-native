import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { createRouter, group, route, setScreenGroup } from './history.js';

const home = route('/', { component: () => null });
const photo = route('/photo/$id', { component: () => null, defaultSearch: { tab: 'info' } });

test('snapshots expose immutable visits and focus follows keys across duplicate paths and native back', () => {
  const router = createRouter([home, photo]);
  const read = router.select();
  const first = read();
  assert.equal(first, read());
  assert.equal(first.current, first.routes[0]);
  assert.equal(first.index, 0);
  assert.equal(first.canGoBack, false);
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.routes) && Object.isFrozen(first.current));
  assert.ok(!('entry' in first.current));
  const args = { params: { id: '7' } };
  router.push('/photo/$id', args);
  const previous = read().current;
  const focused = router.select((s) => s.current.key === previous.key);
  assert.equal(focused(), true);
  router.push('/photo/$id', args);
  const top = read();
  assert.equal(focused(), false);
  assert.equal(top.index, 2);
  assert.equal(top.canGoBack, true);
  assert.equal(top.current.params.id, '7');
  assert.equal(top.current.search.tab, 'info');
  assert.equal(top.routes[1], previous);
  assert.notEqual(top.current.key, previous.key);
  assert.equal(first.routes.length, 1);
  router.dismiss(top.current.key);
  assert.equal(focused(), true);
  router.replace('/photo/$id', args);
  assert.equal(focused(), false);
  router.reset('/');
  assert.equal(read().canGoBack, false);
});

test('a selector caches its result per snapshot and subscriptions stop after cleanup', () => {
  const router = createRouter([home]);
  const select = vi.fn((s) => s.routes.map((r) => r.path));
  const read = router.select(select);
  const notify = vi.fn();
  const unsubscribe = router.subscribe(notify);
  assert.equal(read(), read());
  router.back();
  assert.deepEqual(read(), ['/']);
  assert.equal(select.mock.calls.length, 1);
  assert.equal(notify.mock.calls.length, 0);
  router.push('/');
  assert.deepEqual(read(), ['/', '/']);
  assert.equal(select.mock.calls.length, 2);
  unsubscribe();
  router.back();
  assert.equal(notify.mock.calls.length, 1);
});

test('the active group and the not-found screen have a focusable root', () => {
  vi.stubGlobal('__bnScreen', '/unknown');
  try {
    const NotFound = () => null;
    const router = createRouter([group('guest', [home]), group('member', [photo])], { notFound: NotFound });
    const [{ entry, route: found }] = router.read();
    assert.deepEqual([entry.component, found.group, found.params, found.search], [NotFound, 'guest', {}, {}]);
    assert.ok(Object.isFrozen(found.params) && Object.isFrozen(found.search));
    const read = router.select();
    const disconnect = router.connect(() => {});
    try {
      assert.equal(read().current.path, '__notFound');
      assert.equal(read().current.key, router.read()[0].key);
      setScreenGroup('member');
      assert.equal(read().current.group, 'member');
      assert.equal(read().routes.length, 1);
    } finally {
      disconnect();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a link that no route has is an empty screen in an app without a not-found page', () => {
  vi.stubGlobal('__bnScreen', '/unknown');
  try {
    const router = createRouter([home]);
    const given: string[][] = [];
    const paths = (screens: { route: { path: string } }[]) => screens.map((screen) => screen.route.path);
    const disconnect = router.connect((screens: { route: { path: string } }[]) => given.push(paths(screens)));
    assert.equal(router.read()[0].entry.component, null);
    router.reset('/');
    disconnect();
    assert.deepEqual(given, [['__notFound'], ['/']]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('new listeners during an update start at the next navigation and removed listeners stay silent', () => {
  const router = createRouter([home]);
  const early = vi.fn();
  const late = vi.fn();
  const removeFirst = router.subscribe(() => {
    removeFirst();
    removeEarly();
    router.subscribe(late);
  });
  const removeEarly = router.subscribe(early);
  router.push('/');
  assert.equal(early.mock.calls.length, 0);
  assert.equal(late.mock.calls.length, 0);
  router.back();
  assert.equal(late.mock.calls.length, 1);
});

test('a late native dismissal keeps the active selection stable, then back restores the surviving root', () => {
  const router = createRouter([home, photo]);
  const read = router.select();
  const root = read().current;
  const current = router.select((s) => s.current);
  const args = { params: { id: '7' } };
  router.push('/photo/$id', args);
  const outgoing = current();
  router.push('/photo/$id', args);
  const incoming = current();
  router.dismiss(outgoing.key);
  assert.equal(current(), incoming);
  assert.equal(read().index, 1);
  const after = read();
  router.dismiss(outgoing.key);
  assert.equal(read(), after);
  router.back();
  assert.equal(current(), root);
});
