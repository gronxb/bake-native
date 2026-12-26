import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createElement as h } from 'react';
import { reactRenderer } from '../native-reconciler.js';
import { DirectHost } from '../host-target.js';
import { TabBar } from './navigation.js';

const events = { classify: (name) => (/^on[A-Z]/.test(name) ? { type: name, priority: 'discrete' } : null) };
const tabs = [
  { id: 'home', title: 'Home', icon: 'home' },
  { id: 'inbox', title: 'Inbox', label: 'Mail', icon: 'inbox', disabled: true },
];

// The Octane version: packages/octane/src/ui/tab-bar.native.test.ts.
test('a TabBar without labels gives the host each name, and which tab is disabled', () => {
  const root = reactRenderer.createRoot({ id: 'native', events });
  const bar = h(TabBar, { tabs, selected: 'inbox', labeled: false });
  const { commands } = root.prepare(() => h(DirectHost.Provider, { value: true }, bar), {}).batch;
  const [{ props }] = commands.filter((c) => c.type === 'bake-tabbar');
  assert.equal(props.labeled, false);
  assert.equal(props.selected, 'inbox');
  assert.deepEqual(
    props.items.map(({ title, disabled }) => [title, disabled]),
    [
      ['Home', false],
      ['Mail', true],
    ],
  );
  root.dispose();
});
