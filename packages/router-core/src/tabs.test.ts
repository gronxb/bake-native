import assert from 'node:assert/strict';
import { test } from 'vitest';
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
